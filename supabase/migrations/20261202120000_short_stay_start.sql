-- A short stay's check-in time (Sebastian, 2026-12-02, option C of the "Short stay start time"
-- mock: "choose type, then the staff enters what time the guest will check in in the billing").
-- Live's short stays showed guests come whenever they like (rooms 12:15 PM – 8:55 PM, the Gazebo
-- 1:45 – 6:37 PM), and an evening stay runs past midnight, but only its half was held, so the
-- next morning could be sold under them.
--
--   * `bookings.stay_start` is the time of day the guest is expected, on the check-in day. It is
--     written only by `set_booking_stay_start` (the hours have their own writer the same way), so
--     the whole-row `update_booking` never touches it and a stale copy cannot wipe it.
--   * Once it is set, the stay holds every half from that time to the time it should leave:
--     8:55 PM for 6 hours holds that afternoon and the next morning. Without it the old rule
--     stands (the half it was booked for). A noted check-in still stretches it, as before.

ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS stay_start time;

-- The halves a booking holds, now with its check-in time. Mirrored by `bookingHalves` in
-- src/utils/halfDays.ts — change both together. The 7-argument form stays as it was, for
-- spans asked about before a booking exists (they have no time).
CREATE OR REPLACE FUNCTION public.booking_halves(p_check_in date, p_check_out date, p_hours numeric, p_half smallint, p_in timestamptz, p_late integer, p_out timestamptz, p_start time)
RETURNS int4range LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN COALESCE(p_hours, 0) = 0 OR p_start IS NULL
    THEN public.booking_halves(p_check_in, p_check_out, p_hours, p_half, p_in, p_late, p_out)
    ELSE int4range(s, greatest(s + 1, f, COALESCE(e, 0)))
  END
  FROM (
    SELECT (p_check_in - date '2000-01-01') * 2 + (p_start >= time '12:00')::int AS s,
           -- The half the leave time falls in, plus one; a second off so 12 PM ends in the morning.
           (SELECT (l::date - date '2000-01-01') * 2 + (extract(hour FROM l) >= 12)::int + 1
              FROM (SELECT (p_check_in + p_start)
                           + make_interval(secs => ((p_hours + COALESCE(p_late, 0)) * 3600 - 1)::double precision) AS l) x) AS f,
           (SELECT (l::date - date '2000-01-01') * 2 + (extract(hour FROM l) >= 12)::int + 1
              FROM (SELECT (p_in AT TIME ZONE 'Asia/Manila')
                           + make_interval(secs => ((p_hours + COALESCE(p_late, 0)) * 3600 - 1)::double precision) AS l) x
             WHERE p_in IS NOT NULL) AS e
  ) t
$$;

ALTER TABLE public.bookings DROP CONSTRAINT IF EXISTS no_overlap_room;
ALTER TABLE public.bookings ADD CONSTRAINT no_overlap_room EXCLUDE USING gist (
  room_id WITH =,
  public.booking_halves(check_in, check_out, stay_hours, stay_half, actual_check_in, late_check_out_hours, actual_check_out, stay_start) WITH &&
) WHERE (room_id IS NOT NULL AND status <> 'cancelled'::booking_status);

ALTER TABLE public.bookings DROP CONSTRAINT IF EXISTS no_overlap_venue;
ALTER TABLE public.bookings ADD CONSTRAINT no_overlap_venue EXCLUDE USING gist (
  venue_key WITH =,
  public.booking_halves(check_in, check_out, stay_hours, stay_half, actual_check_in, late_check_out_hours, actual_check_out, stay_start) WITH &&
) WHERE (venue_key IS NOT NULL AND status <> 'cancelled'::booking_status);

-- Every function that asks which halves a saved booking holds passes its time too. Done on the
-- definitions the database holds (they have drifted from the files), not rebuilt from a file.
DO $$
DECLARE f record; d text;
BEGIN
  FOR f IN SELECT p.oid FROM pg_proc p
            WHERE p.pronamespace = 'public'::regnamespace
              AND p.proname IN ('add_channel_stay', 'channel_export', 'free_units', 'request_booking',
                                'book_booking', 'update_booking', 'refuse_under_exclusive')
  LOOP
    d := pg_get_functiondef(f.oid);
    IF d !~ 'stay_start' THEN
      d := regexp_replace(d, '\m(b|e|NEW|OLD)\.actual_check_out\)', '\1.actual_check_out, \1.stay_start)', 'g');
      EXECUTE d;
    END IF;
  END LOOP;
END $$;

-- The writer. Taking the hours off (`set_booking_stay_hours` with 0) takes the time off too.
CREATE OR REPLACE FUNCTION public.set_booking_stay_start(p_booking_id text, p_start time)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path TO 'public' AS $$
  UPDATE public.bookings
     SET stay_start = p_start,
         stay_half = CASE WHEN p_start IS NULL OR stay_hours IS NULL THEN stay_half
                          ELSE (p_start >= time '12:00')::int::smallint END
   WHERE id = p_booking_id;
$$;
REVOKE ALL ON FUNCTION public.set_booking_stay_start(text, time) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.set_booking_stay_start(text, time) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_booking_stay_hours(p_booking_id text, p_hours numeric)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path TO 'public' AS $$
    UPDATE public.bookings
       SET stay_hours = NULLIF(p_hours, 0),
           stay_half = CASE WHEN NULLIF(p_hours, 0) IS NULL THEN NULL ELSE COALESCE(stay_half, 1) END,
           stay_start = CASE WHEN NULLIF(p_hours, 0) IS NULL THEN NULL ELSE stay_start END
     WHERE id = p_booking_id;
$$;
