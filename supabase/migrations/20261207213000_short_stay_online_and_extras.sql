-- Short stay online booking & room extras (100% strictly additive — zero DROP/DELETE/UPDATE):
-- 1. Add stay_hours, stay_start, extras to booking_requests (if not exists).
-- 2. Add taken_stays_v2() including stay_start (non-PII) while leaving taken_stays() untouched.
-- 3. Add request_short_stay(...) while leaving request_booking(...) untouched.
-- 4. Update request_status(p_id) with additive stay_hours, stay_start, extras JSON keys.

alter table public.booking_requests
  add column if not exists stay_hours numeric,
  add column if not exists stay_start time without time zone,
  add column if not exists extras jsonb not null default '{}'::jsonb;

create or replace function public.taken_stays_v2()
returns table(
  id text,
  room_id text,
  venue_id text,
  status text,
  check_in date,
  check_out date,
  stay_hours numeric,
  stay_half smallint,
  stay_start time without time zone,
  actual_check_in timestamp with time zone,
  actual_check_out timestamp with time zone,
  late_check_out_hours numeric,
  venue_type text
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    b.id,
    b.room_id,
    b.venue_id,
    b.status,
    b.check_in,
    b.check_out,
    b.stay_hours,
    b.stay_half,
    b.stay_start,
    b.actual_check_in,
    b.actual_check_out,
    b.late_check_out_hours,
    b.event_addons->>'venue_type'
  from public.bookings b
  where b.status <> 'cancelled'
    and (b.status <> 'pending' or b.expires_at is null or b.expires_at > now())
    and b.check_out >= current_date - 1;
$$;

revoke all on function public.taken_stays_v2() from public;
grant execute on function public.taken_stays_v2() to anon, authenticated;

create or replace function public.request_short_stay(
  p_room_id text,
  p_check_in date,
  p_stay_hours numeric,
  p_stay_start time without time zone,
  p_guest_name text,
  p_phone text,
  p_guests integer default 1,
  p_companions text[] default '{}'::text[],
  p_extras jsonb default '{}'::jsonb,
  p_quoted_total numeric default null,
  p_pay_amount numeric default null,
  p_pay_method text default null,
  p_pay_account text default null,
  p_pay_reference text default null,
  p_pay_shot text default null,
  p_pay_read jsonb default null,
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
  v_check_out date := p_check_in + 1;
  v_span int4range := public.booking_halves(p_check_in, v_check_out, p_stay_hours, null, null, null, null, p_stay_start);
  v_names text[] := array(select trim(n) from unnest(coalesce(p_companions, '{}')) n where length(trim(n)) > 0);
  v_extras jsonb := '{}'::jsonb;
  v_foam integer;
  v_pillow integer;
  v_blanket integer;
  v_towel integer;
  v_id uuid;
begin
  if p_check_in is null or p_check_in < v_today or p_check_in > v_today + 60 then
    raise exception 'BAD_DATES';
  end if;

  if p_stay_hours not in (3, 6, 12)
     or p_stay_start is null
     or p_stay_start < time '06:00'
     or p_stay_start > time '22:00'
     or (p_check_in + p_stay_start) < v_now + interval '2 hours'
     or not exists (
       select 1 from rooms r
       where r.id = p_room_id
         and case p_stay_hours
               when 3 then r.hour3_price
               when 6 then r.hour6_price
               else r.hour12_price
             end > 0
     ) then
    raise exception 'BAD_SHORT_STAY';
  end if;

  if length(trim(coalesce(p_guest_name, ''))) = 0 or length(p_guest_name) > 120
     or length(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g')) < 7 or length(p_phone) > 40
     or length(coalesce(p_arrival, '')) > 30
     or coalesce(array_length(v_names, 1), 0) > 30 or exists (select 1 from unnest(v_names) n where length(n) > 120) then
    raise exception 'BAD_DETAILS';
  end if;

  if coalesce(p_pay_amount, 0) <= 0
     or p_pay_method not in ('GCash', 'Bank transfer')
     or p_pay_account not in ('gcash', 'bank', 'bank2')
     or coalesce(p_pay_shot, '') !~ '^[0-9a-f-]{36}\.[a-z]{3,4}$'
     or length(regexp_replace(coalesce(p_pay_reference, ''), '\D', '', 'g')) < 6
     or length(p_pay_reference) > 60 then
    raise exception 'NEED_PAYMENT';
  end if;

  if exists (
    select 1 from bookings b
    where (b.room_id = p_room_id or b.venue_id = 'venue-exclusive')
      and b.status <> 'cancelled'
      and public.booking_halves(b.check_in, b.check_out, b.stay_hours, b.stay_half,
            b.actual_check_in, b.late_check_out_hours, b.actual_check_out, b.stay_start) && v_span
  ) then
    raise exception 'ROOM_UNAVAILABLE';
  end if;

  if (select count(*) from booking_requests where status = 'open' and phone = p_phone) >= 3
     or (select count(*) from booking_requests where status = 'open') >= 100 then
    raise exception 'TOO_MANY_REQUESTS';
  end if;

  if p_extras is not null and jsonb_typeof(p_extras) = 'object' and length(p_extras::text) < 1000 then
    v_foam := least(10, greatest(0, coalesce(nullif(regexp_replace(coalesce(p_extras->>'extraFoamCount', ''), '\D', '', 'g'), '')::integer, 0)));
    v_pillow := least(10, greatest(0, coalesce(nullif(regexp_replace(coalesce(p_extras->>'extraPillowCount', ''), '\D', '', 'g'), '')::integer, 0)));
    v_blanket := least(10, greatest(0, coalesce(nullif(regexp_replace(coalesce(p_extras->>'extraBlanketCount', ''), '\D', '', 'g'), '')::integer, 0)));
    v_towel := least(10, greatest(0, coalesce(nullif(regexp_replace(coalesce(p_extras->>'extraTowelCount', ''), '\D', '', 'g'), '')::integer, 0)));
    v_extras := jsonb_strip_nulls(jsonb_build_object(
      'extraFoamCount', case when v_foam > 0 then v_foam end,
      'extraPillowCount', case when v_pillow > 0 then v_pillow end,
      'extraBlanketCount', case when v_blanket > 0 then v_blanket end,
      'extraTowelCount', case when v_towel > 0 then v_towel end
    ));
  end if;

  insert into booking_requests (
    source, room_id, check_in, check_out, guests, guest_name, phone, quoted_total, language, companions,
    pay_amount, pay_method, pay_account, pay_reference, pay_shot, pay_read, more_rooms, arrival,
    stay_hours, stay_start, extras
  )
  values (
    'website', p_room_id, p_check_in, v_check_out, greatest(1, coalesce(p_guests, 1)), trim(p_guest_name), trim(p_phone),
    p_quoted_total, 'en', v_names,
    p_pay_amount, p_pay_method, p_pay_account, nullif(trim(p_pay_reference), ''), p_pay_shot,
    case when jsonb_typeof(p_pay_read) = 'object' and length(p_pay_read::text) < 2000 then p_pay_read end,
    '{}'::text[], nullif(trim(coalesce(p_arrival, '')), ''),
    p_stay_hours, p_stay_start, v_extras
  )
  returning id into v_id;

  return v_id;
end;
$function$;

revoke all on function public.request_short_stay(
  text, date, numeric, time without time zone, text, text, integer, text[], jsonb,
  numeric, numeric, text, text, text, text, jsonb, text
) from public;
grant execute on function public.request_short_stay(
  text, date, numeric, time without time zone, text, text, integer, text[], jsonb,
  numeric, numeric, text, text, text, text, jsonb, text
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
