-- ONE BILL NUMBER PER GROUP BOOKING.
--
-- Previously `bookings.invoice_number` had a per-row UNIQUE constraint, so a 3-room group
-- booking consumed 3 bill numbers and could change its displayed bill number if the lead
-- room was cancelled or removed.
--
-- Now:
--   1. All rows sharing a `group_id` share one `invoice_number`.
--   2. Distinct bills (`COALESCE(group_id, id)`) cannot share an `invoice_number`, enforced
--      by the GiST exclusion constraint `bookings_invoice_number_per_bill`.
--   3. `book_booking` writes `group_id` on insert so the constraint sees the group immediately.
--   4. `next_bill_number()` counts distinct bills (grouped by `invoice_number`), not rooms.

ALTER TABLE public.bookings DROP CONSTRAINT IF EXISTS bookings_invoice_number_key;

WITH lead AS (
  SELECT DISTINCT ON (group_id)
    group_id,
    invoice_number
  FROM public.bookings
  WHERE group_id IS NOT NULL
    AND invoice_number IS NOT NULL
  ORDER BY group_id, (status = 'cancelled'), created_at, invoice_number, id
)
UPDATE public.bookings b
SET invoice_number = lead.invoice_number
FROM lead
WHERE b.group_id = lead.group_id
  AND b.invoice_number IS DISTINCT FROM lead.invoice_number;

ALTER TABLE public.bookings DROP CONSTRAINT IF EXISTS bookings_invoice_number_per_bill;
ALTER TABLE public.bookings
  ADD CONSTRAINT bookings_invoice_number_per_bill
  EXCLUDE USING gist (
    (invoice_number::text) WITH =,
    COALESCE(group_id, id) WITH <>
  ) WHERE (invoice_number IS NOT NULL);

-- Accept `group_id` on insert so a group's second room can carry the shared `invoice_number`
-- immediately without violating `bookings_invoice_number_per_bill`.
CREATE OR REPLACE FUNCTION public.book_booking(p_booking jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_id text := NULLIF(p_booking->>'id', '');
  v_room_id text := NULLIF(p_booking->>'room_id', '');
  v_venue_id text := NULLIF(p_booking->>'venue_id', '');
  v_group_id text := NULLIF(btrim(COALESCE(p_booking->>'group_id', '')), '');
  v_check_in date := (p_booking->>'check_in')::date;
  v_check_out date := (p_booking->>'check_out')::date;
  v_hours numeric := NULLIF((p_booking->>'stay_hours')::numeric, 0);
  v_half smallint := CASE WHEN NULLIF((p_booking->>'stay_hours')::numeric, 0) IS NULL THEN NULL ELSE COALESCE((p_booking->>'stay_half')::smallint, 1) END;
  v_span int4range;
  v_row jsonb;
BEGIN
  IF v_check_in IS NULL OR v_check_out IS NULL OR v_check_in >= v_check_out THEN
    RAISE EXCEPTION 'Check-in must be earlier than check-out.';
  END IF;
  v_span := public.booking_halves(v_check_in, v_check_out, v_hours, v_half, (p_booking->>'actual_check_in')::timestamptz, (p_booking->>'late_check_out_hours')::integer, (p_booking->>'actual_check_out')::timestamptz);
  IF v_room_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.bookings b WHERE b.room_id = v_room_id AND b.status <> 'cancelled' AND public.booking_halves(b.check_in, b.check_out, b.stay_hours, b.stay_half, b.actual_check_in, b.late_check_out_hours, b.actual_check_out, b.stay_start) && v_span) THEN RAISE EXCEPTION 'ROOM_UNAVAILABLE'; END IF;
  IF v_venue_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.bookings b WHERE public.booking_venue_key(b.venue_id) = public.booking_venue_key(v_venue_id) AND b.status <> 'cancelled' AND public.booking_halves(b.check_in, b.check_out, b.stay_hours, b.stay_half, b.actual_check_in, b.late_check_out_hours, b.actual_check_out, b.stay_start) && v_span) THEN RAISE EXCEPTION 'VENUE_UNAVAILABLE'; END IF;
  IF v_id IS NULL OR v_id = '' THEN v_id := gen_random_uuid()::text; END IF;
  INSERT INTO public.bookings (id, room_id, venue_id, group_id, guest_name, guest_email, guest_phone, guest_gender, guest_nationality, guest_address, birthdate, check_in, check_out, source, status, payment_status, payment_method, payment_reference, payment_plan, downpayment_paid, balance_due, security_deposit, breakfast_orders, equipment_rentals, event_addons, companions, venue_excess_hours, expires_at, partner_deal_id, company_name, institution, vehicle_plate, invoice_number, invoice_type, breakfast_included, contract_rate_override, promo_applied, applied_discount, early_check_in_hours, late_check_out_hours, actual_check_in, actual_check_out, notes, prepared_by, payment_records, venue_day_blocks, breakfast_days, breakfast_records, reference_number, registered_on, stay_hours, stay_half)
  VALUES (v_id, v_room_id, v_venue_id, v_group_id, p_booking->>'guest_name', p_booking->>'guest_email', p_booking->>'guest_phone', p_booking->>'guest_gender', p_booking->>'guest_nationality', p_booking->>'guest_address', NULLIF(p_booking->>'birthdate', '')::date, v_check_in, v_check_out, COALESCE((p_booking->>'source')::public.booking_source, 'website'), COALESCE((p_booking->>'status')::public.booking_status, 'pending'), NULLIF(p_booking->>'payment_status', '')::public.payment_status, p_booking->>'payment_method', p_booking->>'payment_reference', p_booking->>'payment_plan', COALESCE((p_booking->>'downpayment_paid')::numeric, 0), COALESCE((p_booking->>'balance_due')::numeric, 0), COALESCE((p_booking->>'security_deposit')::numeric, 0), (p_booking->'breakfast_orders')::jsonb, (p_booking->'equipment_rentals')::jsonb, (p_booking->'event_addons')::jsonb, (p_booking->'companions')::jsonb, COALESCE((p_booking->>'venue_excess_hours')::integer, 0), (p_booking->>'expires_at')::timestamptz, NULLIF(p_booking->>'partner_deal_id', ''), p_booking->>'company_name', NULLIF(p_booking->>'institution', ''), p_booking->>'vehicle_plate', p_booking->>'invoice_number', p_booking->>'invoice_type', COALESCE((p_booking->>'breakfast_included')::boolean, false), (p_booking->>'contract_rate_override')::numeric, (p_booking->>'promo_applied')::boolean, (p_booking->'applied_discount')::jsonb, COALESCE((p_booking->>'early_check_in_hours')::integer, NULL), COALESCE((p_booking->>'late_check_out_hours')::integer, NULL), (p_booking->>'actual_check_in')::timestamptz, (p_booking->>'actual_check_out')::timestamptz, p_booking->>'notes', p_booking->>'prepared_by', (p_booking->'payment_records')::jsonb, COALESCE((p_booking->>'venue_day_blocks')::integer, NULL), (p_booking->'breakfast_days')::jsonb, (p_booking->'breakfast_records')::jsonb, p_booking->>'reference_number', (p_booking->>'registered_on')::date, v_hours, v_half)
  RETURNING to_jsonb(bookings.*) INTO v_row; RETURN v_row;
END; $function$;

-- Count distinct bills (one per `invoice_number`, using its earliest `created_at`), not rooms.
CREATE OR REPLACE FUNCTION public.next_bill_number()
RETURNS text
LANGUAGE sql
STABLE
SET search_path TO 'public'
AS $$
  with t as (select (now() at time zone 'Asia/Manila')::date as d),
  n as (
    select min(b.created_at) as created_at,
           regexp_match(b.invoice_number, '^(\d{4})(\d{2})-(\d+)-(\d+)$') as m
      from bookings b
     where b.invoice_number is not null
     group by b.invoice_number
  ),
  c as (
    select
      greatest(
        count(*) filter (where (n.created_at at time zone 'Asia/Manila')::date >= date_trunc('year', t.d)::date),
        coalesce(max((n.m[3])::int) filter (where n.m[1] = to_char(t.d, 'YYYY')), 0)
      ) as y,
      greatest(
        count(*) filter (where (n.created_at at time zone 'Asia/Manila')::date >= date_trunc('month', t.d)::date),
        coalesce(max((n.m[4])::int) filter (where n.m[1] || n.m[2] = to_char(t.d, 'YYYYMM')), 0)
      ) as m
    from n, t
  )
  select to_char(t.d, 'YYYYMM') || '-' || (c.y + 1) || '-' || (c.m + 1) from t, c;
$$;

-- Retry on bill number clash from `bookings_invoice_number_per_bill` without swallowing
-- room/venue overlap `exclusion_violation` errors (which `add_channel_stay` handles as clashes).
CREATE OR REPLACE FUNCTION public.insert_channel_stay(p_channel text, p_ref text, p_room_id text, p_check_in date, p_check_out date)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
declare
  v_id text;
  v_venue boolean := p_room_id like 'venue-%';
  v_constraint text;
begin
  for attempt in 1..5 loop
    begin
      insert into bookings (room_id, venue_id, guest_name, guest_email, guest_phone, check_in, check_out, source, status,
                            payment_status, payment_plan, balance_due, invoice_number, channel_ref)
      values (case when v_venue then null else p_room_id end, case when v_venue then p_room_id end,
              case when p_channel = 'airbnb' then 'Airbnb guest' else 'Booking.com guest' end, '', '',
              p_check_in, p_check_out, p_channel::booking_source, 'confirmed',
              'unpaid', 'reservation', 0, next_bill_number(), p_ref)
      returning id into v_id;
      return v_id;
    exception
      when unique_violation then
        if exists (select 1 from bookings where channel_ref = p_ref and status <> 'cancelled') then
          return null;
        end if;
      when exclusion_violation then
        get stacked diagnostics v_constraint = CONSTRAINT_NAME;
        if v_constraint <> 'bookings_invoice_number_per_bill' then
          raise;
        end if;
    end;
  end loop;
  raise exception 'NO_BILL_NUMBER';
end;
$$;
revoke all on function public.insert_channel_stay(text, text, text, date, date) from public, anon, authenticated;
