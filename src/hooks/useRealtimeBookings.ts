import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { supabase } from '../utils/supabaseClient'
import { Booking } from '../types/booking'
import { PaymentRow, withPayments } from '../utils/payments'
import { BookingSource, BookingStatus } from '../types/booking'

/** Map a raw Supabase row to the app's Booking shape.
 *
 *  EVERY column the app writes must be mapped here (the same list
 *  `toBookingRecord` in `utils/db.ts` sends). A missing field is not a cosmetic
 *  problem: this mapping replaces the cached booking, and the cache is what the
 *  quick view saves back — so anything left out is silently wiped from the
 *  database on the next save. That is exactly how the receptionist's
 *  "Prepared by" name (bug B2), the check-in/check-out times, the recorded
 *  payments, the staff discount, the block reason and the early/late hours were
 *  disappearing. Keep this list in step with `Booking` and `toBookingRecord`. */
function rowToBooking(b: Record<string, unknown>): Booking {
  return {
    id: b.id as string,
    room_id: (b.room_id as string) || undefined,
    venue_id: (b.venue_id as string) || undefined,
    guest_name: b.guest_name as string,
    guest_email: b.guest_email as string,
    guest_phone: b.guest_phone as string,
    guest_gender: (b.guest_gender as string) || undefined,
    guest_nationality: (b.guest_nationality as string) || undefined,
    guest_address: (b.guest_address as string) || undefined,
    birthdate: (b.birthdate as string) || undefined,
    check_in: b.check_in as string,
    check_out: b.check_out as string,
    source: b.source as BookingSource,
    channel_ref: (b.channel_ref as string) || undefined,
    status: b.status as BookingStatus,
    payment_status: (b.payment_status as Booking['payment_status']) || undefined,
    promo_applied: (b.promo_applied as boolean) || undefined,
    payment_method: (b.payment_method as string) || undefined,
    payment_reference: (b.payment_reference as string) || undefined,
    payment_plan: (b.payment_plan as Booking['payment_plan']) || undefined,
    downpayment_paid: Number(b.downpayment_paid || 0),
    balance_due: Number(b.balance_due || 0),
    security_deposit: Number(b.security_deposit || 0),
    breakfast_orders: (b.breakfast_orders as Booking['breakfast_orders']) || undefined,
    equipment_rentals: (b.equipment_rentals as Booking['equipment_rentals']) || undefined,
    event_addons: (b.event_addons as Booking['event_addons']) || undefined,
    companions: (b.companions as Booking['companions']) || undefined,
    venue_excess_hours: b.venue_excess_hours ? Number(b.venue_excess_hours) : undefined,
    created_at: b.created_at as string,
    expires_at: (b.expires_at as string) || null,
    partner_deal_id: (b.partner_deal_id as string) || undefined,
    company_name: (b.company_name as string) || undefined,
    institution: (b.institution as string) || undefined,
    vehicle_plate: (b.vehicle_plate as string) || undefined,
    invoice_number: (b.invoice_number as string) || undefined,
    invoice_type: (b.invoice_type as Booking['invoice_type']) || undefined,
    breakfast_included: !!b.breakfast_included,
    contract_rate_override: b.contract_rate_override ? Number(b.contract_rate_override) : undefined,
    breakfast_records: (b.breakfast_records as Booking['breakfast_records']) || undefined,
    breakfast_choices: (b.breakfast_choices as Booking['breakfast_choices']) || undefined,
    reference_number: (b.reference_number as string) || undefined,
    registered_on: (b.registered_on as string) || undefined,
    // ── was missing, and each one was being wiped on the next save ──
    applied_discount: (b.applied_discount as Booking['applied_discount']) || undefined,
    early_check_in_hours: b.early_check_in_hours != null ? Number(b.early_check_in_hours) : undefined,
    late_check_out_hours: b.late_check_out_hours != null ? Number(b.late_check_out_hours) : undefined,
    actual_check_in: (b.actual_check_in as string) || undefined,
    actual_check_out: (b.actual_check_out as string) || undefined,
    cancelled_at: (b.cancelled_at as string) || undefined,
    cancel_note: (b.cancel_note as string) || undefined,
    moved_from: (b.moved_from as Booking['moved_from']) || undefined,
    group_id: (b.group_id as string) || undefined,
    notes: (b.notes as string) || undefined,
    prepared_by: (b.prepared_by as string) || undefined,
    payment_records: (b.payment_records as Booking['payment_records']) || undefined,
    venue_day_blocks: b.venue_day_blocks != null ? Number(b.venue_day_blocks) : undefined,
    breakfast_days: (b.breakfast_days as string[]) || undefined,
    // Short stay (the hours the room was taken for). Missing here would wipe it on
    // the next save, exactly like the fields the comment above warns about.
    stay_hours: b.stay_hours != null ? Number(b.stay_hours) : undefined,
    stay_half: b.stay_half != null ? (Number(b.stay_half) as 0 | 1) : undefined,
    stay_start: b.stay_start ? String(b.stay_start).slice(0, 5) : undefined,
    agreed_deposit: b.agreed_deposit != null ? Number(b.agreed_deposit) : undefined,
  }
}

/**
 * Subscribes to Supabase Realtime for the `bookings` table.
 * On any INSERT / UPDATE / DELETE event, patches the TanStack Query cache
 * in-place — zero network round-trips.
 *
 * No-ops when Supabase is not configured (localStorage mode).
 */
export function useRealtimeBookings() {
  const queryClient = useQueryClient()

  useEffect(() => {
    const channel = supabase
      .channel('bookings-realtime')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'bookings' },
        (payload) => {
          const { eventType, new: newRow, old: oldRow } = payload

          // A row from the database holds no payments: they are laid on again (`utils/payments.ts`).
          const pays = queryClient.getQueryData<PaymentRow[]>(['payments'])
          const attach = (list: Booking[]) => (pays ? withPayments(list, pays) : list)
          queryClient.setQueryData<Booking[]>(['bookings'], (prev = []) => attach((() => {
            // Remove optimistic placeholders so the real row replaces them cleanly
            const withoutOptimistic = prev.filter(b => !b.id.startsWith('__optimistic__'))

            if (eventType === 'INSERT') {
              const inserted = rowToBooking(newRow as Record<string, unknown>)
              // Guard: don't duplicate if already in cache (e.g. from onSuccess)
              if (withoutOptimistic.some(b => b.id === inserted.id)) return withoutOptimistic
              return [...withoutOptimistic, inserted]
            }

            if (eventType === 'UPDATE') {
              const updated = rowToBooking(newRow as Record<string, unknown>)
              return withoutOptimistic.map(b => b.id === updated.id ? updated : b)
            }

            if (eventType === 'DELETE') {
              const deletedId = (oldRow as Record<string, unknown>).id as string
              return withoutOptimistic.filter(b => b.id !== deletedId)
            }

            return withoutOptimistic
          })()))
        }
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [queryClient])
}
