-- Venue online reservations (100% strictly additive — zero DROP/DELETE):
-- 1. Add venue_type column to booking_requests (if not exists).
-- 2. Add request_venue_booking(...) while leaving request_booking(...) and request_short_stay(...) untouched.
-- 3. Update request_status(p_id) with additive venue_type JSON key.

alter table public.booking_requests
  add column if not exists venue_type text;

create or replace function public.request_venue_booking(
  p_venue_id text,
  p_check_in date,
  p_check_out date,
  p_venue_type text default null,
  p_stay_hours numeric default null,
  p_stay_start time without time zone default null,
  p_guest_name text default null,
  p_phone text default null,
  p_note text default null,
  p_extras jsonb default '{}'::jsonb,
  p_quoted_total numeric default null,
  p_pay_amount numeric default null,
  p_pay_method text default null,
  p_pay_account text default null,
  p_pay_reference text default null,
  p_pay_shot text default null,
  p_pay_read jsonb default null,
  p_pay_on date default null,
  p_arrival text default null
)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_now timestamp := now() at time zone 'Asia/Manila';
  v_today date := v_now::date;
  v_check_out date;
  v_span int4range;
  v_paid boolean := coalesce(p_pay_amount, 0) > 0;
  v_extras jsonb := '{}'::jsonb;
  v_big_table integer;
  v_small_table integer;
  v_chair integer;
  v_tent integer;
  v_water integer;
  v_band boolean;
  v_stage boolean;
  v_led boolean;
  v_id uuid;
begin
  if not exists (select 1 from venues where id = p_venue_id) then
    raise exception 'NO_SUCH_ROOM';
  end if;

  if p_stay_hours is not null then
    if p_check_in is null or p_check_in < v_today or p_check_in > v_today + 365 then
      raise exception 'BAD_DATES';
    end if;
    if not (
      (p_venue_id = 'venue-gazebo' and p_stay_hours in (4, 6))
      or (p_venue_id = 'venue-garden' and p_stay_hours = 6)
    )
    or p_stay_start is null
    or p_stay_start < time '06:00'
    or p_stay_start > time '22:00'
    or (p_check_in + p_stay_start) < v_now + interval '2 hours' then
      raise exception 'BAD_SHORT_STAY';
    end if;
    v_check_out := p_check_in + 1;
    v_span := public.booking_halves(p_check_in, v_check_out, p_stay_hours, null, null, null, null, p_stay_start);
  else
    if p_check_in is null or p_check_out is null
       or p_check_in < v_today or p_check_out <= p_check_in or p_check_out > p_check_in + 60 then
      raise exception 'BAD_DATES';
    end if;
    v_check_out := p_check_out;
    v_span := public.booking_halves(p_check_in, v_check_out, null, null, null, null, null, null);
  end if;

  if length(trim(coalesce(p_guest_name, ''))) = 0 or length(p_guest_name) > 120
     or length(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g')) < 7 or length(p_phone) > 40
     or length(coalesce(p_note, '')) > 1000
     or length(coalesce(p_arrival, '')) > 30 then
    raise exception 'BAD_DETAILS';
  end if;

  if v_paid then
    if p_pay_method not in ('GCash', 'Bank transfer')
       or p_pay_account not in ('gcash', 'bank', 'bank2')
       or coalesce(p_pay_shot, '') !~ '^[0-9a-f-]{36}\.[a-z]{3,4}$'
       or length(regexp_replace(coalesce(p_pay_reference, ''), '\D', '', 'g')) < 6
       or length(p_pay_reference) > 60 then
      raise exception 'NEED_PAYMENT';
    end if;
  else
    if p_pay_on is null or p_pay_on < v_today or p_pay_on > least(v_today + 30, p_check_in - 1) then
      raise exception 'NEED_PAYMENT';
    end if;
  end if;

  if exists (
    select 1 from bookings b
    where b.status <> 'cancelled'
      and (
        b.venue_id = p_venue_id
        or (
          b.venue_id = 'venue-exclusive'
          and (p_venue_id = 'venue-gazebo' or coalesce(b.event_addons->>'venue_type', '') = 'grounds')
        )
      )
      and public.booking_halves(b.check_in, b.check_out, b.stay_hours, b.stay_half,
            b.actual_check_in, b.late_check_out_hours, b.actual_check_out, b.stay_start) && v_span
  ) then
    raise exception 'ROOM_UNAVAILABLE';
  end if;

  if (select count(*) from booking_requests where status = 'open' and phone = p_phone) >= 3
     or (select count(*) from booking_requests where status = 'open') >= 100 then
    raise exception 'TOO_MANY_REQUESTS';
  end if;

  if p_extras is not null and jsonb_typeof(p_extras) = 'object' and length(p_extras::text) < 2000 then
    v_big_table := least(200, greatest(0, coalesce(nullif(regexp_replace(coalesce(p_extras->>'bigTableCount', ''), '\D', '', 'g'), '')::integer, 0)));
    v_small_table := least(200, greatest(0, coalesce(nullif(regexp_replace(coalesce(p_extras->>'smallTableCount', ''), '\D', '', 'g'), '')::integer, 0)));
    v_chair := least(200, greatest(0, coalesce(nullif(regexp_replace(coalesce(p_extras->>'chairCount', ''), '\D', '', 'g'), '')::integer, 0)));
    v_tent := least(200, greatest(0, coalesce(nullif(regexp_replace(coalesce(p_extras->>'tentCount', ''), '\D', '', 'g'), '')::integer, 0)));
    v_water := least(200, greatest(0, coalesce(nullif(regexp_replace(coalesce(p_extras->>'mineralWaterCount', ''), '\D', '', 'g'), '')::integer, 0)));
    v_band := lower(coalesce(p_extras->>'fullBandAndLights', '')) = 'true';
    v_stage := lower(coalesce(p_extras->>'stage', '')) = 'true';
    v_led := lower(coalesce(p_extras->>'ledWall', '')) = 'true';

    v_extras := jsonb_strip_nulls(jsonb_build_object(
      'bigTableCount', case when v_big_table > 0 then v_big_table end,
      'smallTableCount', case when v_small_table > 0 then v_small_table end,
      'chairCount', case when v_chair > 0 then v_chair end,
      'tentCount', case when v_tent > 0 then v_tent end,
      'mineralWaterCount', case when v_water > 0 then v_water end,
      'fullBandAndLights', case when v_band then true end,
      'stage', case when v_stage then true end,
      'ledWall', case when v_led then true end
    ));
  end if;

  insert into booking_requests (
    source, room_id, check_in, check_out, guests, guest_name, phone, note, quoted_total, language,
    companions, pay_amount, pay_method, pay_account, pay_reference, pay_shot, pay_read,
    more_rooms, arrival, pay_on, stay_hours, stay_start, extras, venue_type
  )
  values (
    'website', p_venue_id, p_check_in, v_check_out, null, trim(p_guest_name), trim(p_phone),
    nullif(trim(coalesce(p_note, '')), ''), p_quoted_total, 'en', '{}'::text[],
    case when v_paid then p_pay_amount end,
    case when v_paid then p_pay_method end,
    case when v_paid then p_pay_account end,
    case when v_paid then nullif(trim(p_pay_reference), '') end,
    case when v_paid then p_pay_shot end,
    case when v_paid and jsonb_typeof(p_pay_read) = 'object' and length(p_pay_read::text) < 2000 then p_pay_read end,
    '{}'::text[], nullif(trim(coalesce(p_arrival, '')), ''),
    case when not v_paid then p_pay_on end,
    p_stay_hours, p_stay_start, v_extras,
    nullif(trim(coalesce(p_venue_type, '')), '')
  )
  returning id into v_id;

  return v_id;
end;
$function$;

revoke all on function public.request_venue_booking(
  text, date, date, text, numeric, time without time zone, text, text, text, jsonb,
  numeric, numeric, text, text, text, text, jsonb, date, text
) from public;
grant execute on function public.request_venue_booking(
  text, date, date, text, numeric, time without time zone, text, text, text, jsonb,
  numeric, numeric, text, text, text, text, jsonb, date, text
) to anon, authenticated, service_role;

create or replace function public.request_status(p_id uuid)
returns json
language sql
stable
security definer
set search_path = public
as $$
  select json_build_object(
    'status', r.status,
    'pay_confirmed', r.pay_confirmed_at is not null,
    'place', coalesce(
      (select case when count(*) > 1 then 'Rooms ' || string_agg(m.room_number::text, ', ' order by m.room_number)
                   else coalesce('Room ' || min(m.room_number::text), min(v2.name)) end
         from bookings g left join rooms m on m.id = g.room_id left join venues v2 on v2.id = g.venue_id
        where b.id is not null and g.status <> 'cancelled'
          and (g.id = b.id or (b.group_id is not null and g.group_id = b.group_id))
       having count(*) > 0),
      case when cardinality(r.more_rooms) > 0
        then 'Rooms ' || (select string_agg(m.room_number::text, ', ' order by m.room_number) from rooms m where m.id = any(array_prepend(r.room_id, r.more_rooms)))
      end,
      'Room ' || rm.room_number, v.name, r.room_id),
    'check_in', coalesce(b.check_in, r.check_in),
    'check_out', coalesce(b.check_out, r.check_out),
    'stay_hours', coalesce(b.stay_hours, r.stay_hours),
    'stay_start', to_char(coalesce(b.stay_start, r.stay_start), 'HH24:MI'),
    'extras', coalesce(r.extras, '{}'::jsonb),
    'venue_type', r.venue_type,
    'pay_amount', r.pay_amount,
    'pay_method', r.pay_method,
    'pay_reference', r.pay_reference,
    'pay_on', r.pay_on,
    'quoted_total', r.quoted_total,
    'created_at', r.created_at)
  from booking_requests r
  left join bookings b on b.id = r.booking_id and r.status = 'booked'
  left join rooms rm on rm.id = r.room_id
  left join venues v on v.id = r.room_id
  where r.id = p_id;
$$;

revoke all on function public.request_status(uuid) from public;
grant execute on function public.request_status(uuid) to anon, authenticated;
