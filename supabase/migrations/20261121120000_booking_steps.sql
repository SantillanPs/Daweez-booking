-- THE FRONT DESK'S STEPS (Sebastian, 2026-11-21: "merge the bills and receipts with the history so that
-- everything that happens in the calendar gets recorded"; chosen from the mock as "A · One line a bill").
--
-- History reads most of a bill's story from what is already kept: when it was booked (`created_at`), its
-- payments with their fixes and removals, check-ins and outs, breakfasts, cancelling (`cancelled_at`).
-- What was never kept is written here, by the database as it happens, so no app path has to remember to:
--   dates      a room's check-in or check-out day changed (moved, longer, shorter)
--   room       a stay moved to another room or venue
--   charges    the bill's charges (and catering) changed — the whole bill's list before and after
--   discounts  the bill's discounts changed — the whole bill's list before and after
--   deleted    a booking or a block was deleted; `was` keeps what it was, since the row is gone
--   declined / reopened   a guest's request was turned down, or taken back
-- Steps of one kind on the same room (or bill) within 5 minutes are one step, as the order slip's are
-- (`log_tab_event`), and a step that ends where it began is dropped: a typo fixed is not history.
-- A room's dates or room changed in its first 5 minutes is the bill still being written, not a change
-- (the same rule `moved_from` keeps).

CREATE TABLE IF NOT EXISTS public.booking_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- The bill: `group_id`, or the booking's id; `request-<id>` for a guest's request. No foreign key: a
  -- deleted booking keeps its steps.
  bill text NOT NULL,
  booking_id text,
  kind text NOT NULL CHECK (kind IN ('dates', 'room', 'charges', 'discounts', 'deleted', 'declined', 'reopened')),
  was jsonb,
  now jsonb,
  at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS booking_events_at_idx ON public.booking_events (at);
CREATE INDEX IF NOT EXISTS booking_events_bill_idx ON public.booking_events (bill, at);

ALTER TABLE public.booking_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "staff read booking_events" ON public.booking_events;
CREATE POLICY "staff read booking_events" ON public.booking_events FOR SELECT TO authenticated USING (true);
REVOKE ALL ON public.booking_events FROM anon;
GRANT SELECT ON public.booking_events TO authenticated;

-- Writes a step, or carries on the last one of its kind on the same room (dates, room) or bill (charges,
-- discounts) when it is close by: the step keeps where it began and takes where it is now.
CREATE OR REPLACE FUNCTION public.log_booking_event(p_bill text, p_booking text, p_kind text, p_was jsonb, p_now jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_last booking_events;
BEGIN
  SELECT * INTO v_last FROM booking_events
   WHERE bill = p_bill AND kind = p_kind
     AND (p_kind IN ('charges', 'discounts') OR booking_id IS NOT DISTINCT FROM p_booking)
     AND at >= clock_timestamp() - interval '5 minutes'
   ORDER BY at DESC LIMIT 1;
  IF FOUND THEN
    IF v_last.was IS NOT DISTINCT FROM p_now THEN
      DELETE FROM booking_events WHERE id = v_last.id;
    ELSE
      UPDATE booking_events SET now = p_now, at = clock_timestamp() WHERE id = v_last.id;
    END IF;
    RETURN;
  END IF;
  IF p_was IS DISTINCT FROM p_now THEN
    INSERT INTO booking_events (bill, booking_id, kind, was, now) VALUES (p_bill, p_booking, p_kind, p_was, p_now);
  END IF;
END;
$function$;
REVOKE ALL ON FUNCTION public.log_booking_event(text, text, text, jsonb, jsonb) FROM PUBLIC, anon, authenticated;

-- A bill's whole list of charges or discounts, one room's swapped for another version of it. A bill of
-- several rooms keeps them on its first room, and moves them when that room goes (`settleWithout`):
-- comparing the whole bill means a move is no change. Sorted, so the order rooms are read in does not count.
CREATE OR REPLACE FUNCTION public.bill_list(p_bill text, p_except text, p_add jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE(jsonb_agg(e ORDER BY e::text), '[]'::jsonb) FROM (
    SELECT e FROM bookings b,
      LATERAL (SELECT CASE WHEN p_add ? 'charges' THEN b.event_addons->'charges' ELSE b.applied_discount END AS v) x,
      LATERAL jsonb_array_elements(CASE jsonb_typeof(x.v) WHEN 'array' THEN x.v WHEN 'object' THEN jsonb_build_array(x.v) ELSE '[]'::jsonb END) e
     WHERE COALESCE(b.group_id, b.id) = p_bill AND b.id <> p_except
    UNION ALL
    SELECT e FROM jsonb_array_elements(
      CASE jsonb_typeof(p_add->'list') WHEN 'array' THEN p_add->'list' WHEN 'object' THEN jsonb_build_array(p_add->'list') ELSE '[]'::jsonb END) e
  ) s;
$function$;

CREATE OR REPLACE FUNCTION public.bookings_log_step()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_bill text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM log_booking_event(COALESCE(OLD.group_id, OLD.id), OLD.id, 'deleted',
      jsonb_build_object('guest_name', OLD.guest_name, 'company_name', OLD.company_name, 'invoice_number', OLD.invoice_number,
        'room_id', OLD.room_id, 'venue_id', OLD.venue_id, 'check_in', OLD.check_in, 'check_out', OLD.check_out,
        'stay_hours', OLD.stay_hours, 'status', OLD.status, 'created_at', OLD.created_at), NULL);
    RETURN OLD;
  END IF;

  v_bill := COALESCE(NEW.group_id, NEW.id);
  IF NEW.created_at IS NULL OR NEW.created_at < clock_timestamp() - interval '5 minutes' THEN
    IF (OLD.check_in, OLD.check_out) IS DISTINCT FROM (NEW.check_in, NEW.check_out) THEN
      PERFORM log_booking_event(v_bill, NEW.id, 'dates',
        jsonb_build_object('check_in', OLD.check_in, 'check_out', OLD.check_out),
        jsonb_build_object('check_in', NEW.check_in, 'check_out', NEW.check_out));
    END IF;
    IF (OLD.room_id, OLD.venue_id) IS DISTINCT FROM (NEW.room_id, NEW.venue_id) THEN
      PERFORM log_booking_event(v_bill, NEW.id, 'room',
        jsonb_build_object('room_id', OLD.room_id, 'venue_id', OLD.venue_id),
        jsonb_build_object('room_id', NEW.room_id, 'venue_id', NEW.venue_id));
    END IF;
  END IF;
  IF OLD.event_addons->'charges' IS DISTINCT FROM NEW.event_addons->'charges' THEN
    PERFORM log_booking_event(v_bill, NEW.id, 'charges',
      bill_list(v_bill, NEW.id, jsonb_build_object('charges', true, 'list', OLD.event_addons->'charges')),
      bill_list(v_bill, NEW.id, jsonb_build_object('charges', true, 'list', NEW.event_addons->'charges')));
  END IF;
  IF OLD.applied_discount IS DISTINCT FROM NEW.applied_discount THEN
    PERFORM log_booking_event(v_bill, NEW.id, 'discounts',
      bill_list(v_bill, NEW.id, jsonb_build_object('list', OLD.applied_discount)),
      bill_list(v_bill, NEW.id, jsonb_build_object('list', NEW.applied_discount)));
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS bookings_log_step ON public.bookings;
CREATE TRIGGER bookings_log_step AFTER UPDATE OF check_in, check_out, room_id, venue_id, event_addons, applied_discount OR DELETE ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.bookings_log_step();

-- A request turned down (or taken back) keeps who asked for what, so History can show it on its own line.
CREATE OR REPLACE FUNCTION public.booking_requests_log_step()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_was jsonb := jsonb_build_object('guest_name', NEW.guest_name, 'room_id', NEW.room_id, 'check_in', NEW.check_in,
    'check_out', NEW.check_out, 'source', NEW.source, 'created_at', NEW.created_at);
BEGIN
  IF NEW.status = 'declined' AND OLD.status IS DISTINCT FROM 'declined' THEN
    INSERT INTO booking_events (bill, kind, was, now) VALUES ('request-' || NEW.id, 'declined', v_was, jsonb_build_object('note', NEW.decline_note));
  ELSIF OLD.status = 'declined' AND NEW.status = 'open' THEN
    INSERT INTO booking_events (bill, kind, was, now) VALUES ('request-' || NEW.id, 'reopened', v_was, NULL);
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS booking_requests_log_step ON public.booking_requests;
CREATE TRIGGER booking_requests_log_step AFTER UPDATE OF status ON public.booking_requests
  FOR EACH ROW EXECUTE FUNCTION public.booking_requests_log_step();
