import { supabase } from './supabaseClient'

// THE FRONT DESK'S STEPS (Sebastian, 2026-11-21: "merge the bills and receipts with the history so that
// everything that happens in the calendar gets recorded"). What a booking never kept by itself, written by
// the database as it happens (`booking_events`, `20261121120000_booking_steps.sql`): dates, room, the bill's
// charges and discounts (the whole bill's list before and after), a deletion, a request turned down.
// Everything else History shows is read from the bookings, payments and slips as before.

export interface BookingEvent {
  id: string
  /** `group_id`, the booking's id, or `request-<id>`. */
  bill: string
  booking_id: string | null
  kind: 'dates' | 'room' | 'charges' | 'discounts' | 'deleted' | 'declined' | 'reopened'
  was: Record<string, unknown> | unknown[] | null
  now: Record<string, unknown> | unknown[] | null
  at: string
}

export async function getBookingEvents(): Promise<BookingEvent[]> {
  const { data, error } = await supabase.from('booking_events').select('*').order('at')
  // A database without the table yet (live, until it is promoted) has no steps to add.
  if (error) return []
  return (data || []) as BookingEvent[]
}
