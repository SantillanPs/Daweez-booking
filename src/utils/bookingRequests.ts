import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from './supabaseClient'
import { Booking, PaymentRecord } from '../types/booking'
import { groupOf } from './bookingGroup'
import { onLead } from './bookingBalance'

// **A booking request** (2026-11-12): a guest asking on Messenger or WhatsApp (our bot) or on the website. It is
// never a booking: the desk turns it into one on a bill, or turns it down (the owner: "the system
// shouldn't do anything on its own"). Only `request_booking` can add one.

export interface BookingRequest {
  id: string
  source: 'whatsapp' | 'messenger' | 'website' | 'airbnb'
  /** An Airbnb guest (2026-12-02, read from Airbnb's email by `airbnb-mail`): the conversation to reply in, and
   *  whether they only asked or asked to book. The desk answers on Airbnb; nothing is booked from here. */
  channel_thread?: string | null
  channel_kind?: 'inquiry' | 'request' | null
  /** A room's or a venue's id. */
  room_id: string
  check_in: string
  check_out: string
  guests: number | null
  /** Everyone staying besides the guest; the bot asks for them when more than one is coming. */
  companions: string[]
  guest_name: string
  phone: string
  note: string | null
  /** What the guest was told the stay costs. */
  quoted_total: number | null
  language: string | null
  created_at: string
  /** What a website guest paid before sending (2026-11-17): the desk finds it in the app, then books it. */
  pay_amount?: number | null
  pay_method?: 'GCash' | 'Bank transfer' | null
  /** Which of the hotel's accounts it went to. */
  pay_account?: 'gcash' | 'bank' | 'bank2' | null
  pay_reference?: string | null
  /** The screenshot's path in the private `payment-shots` bucket. */
  pay_shot?: string | null
  /** What `read-payment-shot` read off it. */
  pay_read?: { reference?: string | null; amount?: number | null; sent_to_name?: string | null; sent_to_number?: string | null; when?: string | null; app?: string | null } | null
  /** The website's reserve flow (2026-11-26): the other rooms of the same request, */
  more_rooms?: string[]
  /** roughly when the guest arrives ("5 PM", "Evening"), */
  arrival?: string | null
  /** and, for a guest paying at the hotel, the day they said they would come to pay the half. */
  pay_on?: string | null
  /** "Confirm only" (2026-11-27): the desk found the money; the guest is told, nothing is booked yet. */
  pay_confirmed_at?: string | null
  /** Short stay & venue online booking: hours, planned start time (HH:MM), package kind, and optional extras. */
  stay_hours?: number | null
  stay_start?: string | null
  venue_type?: string | null
  extras?: {
    extraFoamCount?: number
    extraPillowCount?: number
    extraBlanketCount?: number
    extraTowelCount?: number
    bigTableCount?: number
    smallTableCount?: number
    chairCount?: number
    tentCount?: number
    mineralWaterCount?: number
    fullBandAndLights?: boolean
    stage?: boolean
    ledWall?: boolean
  } | null
}

/** Every room (or the venue) a request asks for, the first one first. */
export const unitsOf = (r: BookingRequest) => [r.room_id, ...(r.more_rooms || [])]

/** Website and Messenger bookings must be attended to right away rather than waiting in the bell. */
export const isImmediateRequest = (r: BookingRequest) =>
  (r.source === 'website' || r.source === 'messenger') && !r.pay_confirmed_at

/** A request where the guest chose to come pay cash at the front desk on a promised day. */
export const isCashInPerson = (r: BookingRequest) => !r.pay_amount && !!r.pay_on

/**
 * Which auto-popup stage a request is currently in, or `null` if it does not auto-pop:
 * - Cash-in-person requests pop up twice: once when booked (`'booked'`), and again on/after
 *   the day they will pay (`'payday'`).
 * - Other Website/Messenger requests pop up once (`'immediate'`).
 */
export function requestPopupStage(r: BookingRequest, todayIso: string): 'booked' | 'payday' | 'immediate' | null {
  if (!isImmediateRequest(r)) return null
  if (isCashInPerson(r)) return todayIso >= r.pay_on! ? 'payday' : 'booked'
  return 'immediate'
}

const digitsOf = (v?: string | null) => (v || '').replace(/\D/g, '')
const firstName = (v: string) => v.trim().toLowerCase().split(/\s+/)[0] || ''

/** **The booking the desk already made for this request** (Sebastian, 2026-11-27): the first website guest called,
 *  the staff booked her by hand and never saw the request. One of the request's rooms on overlapping dates, under the
 *  same first name or holding the same payment reference. `moneyOn` is the receipt that already holds the guest's
 *  reference, when the desk typed it in too. */
export function bookedAlready(r: BookingRequest, bookings: Booking[]): { booking: Booking; sameName: boolean; sameDates: boolean; moneyOn: PaymentRecord | null } | null {
  const ref = digitsOf(r.pay_reference)
  const units = unitsOf(r)
  for (const b of bookings) {
    if (b.status === 'blocked' || !units.includes(b.room_id || b.venue_id || '')) continue
    if (!(b.check_in < r.check_out && r.check_in < b.check_out)) continue
    const bill = groupOf(b, bookings)
    const moneyOn = ref.length >= 4 ? bill.flatMap(x => x.payment_records || []).find(p => digitsOf(p.reference) === ref) || null : null
    const sameName = !!firstName(r.guest_name) && firstName(b.guest_name) === firstName(r.guest_name)
    if (!sameName && !moneyOn) continue
    return { booking: onLead(bill)[0] || b, sameName, sameDates: b.check_in === r.check_in && b.check_out === r.check_out, moneyOn }
  }
  return null
}

export async function confirmRequestPayment(id: string): Promise<void> {
  const { error } = await supabase.rpc('confirm_request_payment', { p_id: id })
  if (error) throw error
}

/** A short-lived link to a payment screenshot; only the desk may look. */
export async function paymentShotUrl(path: string): Promise<string | null> {
  const { data } = await supabase.storage.from('payment-shots').createSignedUrl(path, 600)
  return data?.signedUrl ?? null
}

/** Who used this reference before ("Ana Cruz, 3 Nov"), or null. */
export async function referenceSeen(reference: string, except: string): Promise<string | null> {
  const { data, error } = await supabase.rpc('payment_reference_seen', { p_reference: reference, p_except: except })
  if (error) throw error
  return (data as string | null) ?? null
}

export async function readBookingRequests(): Promise<BookingRequest[]> {
  const { data, error } = await supabase.from('booking_requests').select('*').eq('status', 'open').order('created_at')
  // A database without the table yet (live, until it is promoted) simply has nothing waiting.
  if (error) return []
  return (data || []) as BookingRequest[]
}

export async function closeBookingRequest(id: string, status: 'booked' | 'declined', bookingId?: string, note?: string): Promise<void> {
  const { error } = await supabase.rpc('close_booking_request', { p_id: id, p_status: status, p_booking_id: bookingId ?? null, p_note: note ?? null })
  if (error) throw error
}

export async function reopenBookingRequest(id: string): Promise<void> {
  const { error } = await supabase.rpc('reopen_booking_request', { p_id: id })
  if (error) throw error
}

/** The open requests, following the database live. `answered` takes one off the screen at once, and
 *  `refresh` reads again (a failed answer puts it back). */
export function useBookingRequests() {
  const [requests, setRequests] = useState<BookingRequest[]>([])
  const [loaded, setLoaded] = useState(false)
  const activeRef = useRef(true)

  const refresh = useCallback(() => {
    void readBookingRequests().then(data => {
      if (!activeRef.current) return
      setRequests(data)
      setLoaded(true)
    })
  }, [])
  const answered = useCallback((id: string) => setRequests(list => list.filter(r => r.id !== id)), [])

  useEffect(() => {
    activeRef.current = true
    refresh()
    const channel = supabase
      .channel('booking-requests-' + Math.random().toString(36).slice(2))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'booking_requests' }, refresh)
      .subscribe()
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh()
    }
    const onOnline = () => refresh()
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', onOnline)
    const fallback = window.setInterval(() => {
      if (document.visibilityState === 'visible') refresh()
    }, 60_000)
    return () => {
      activeRef.current = false
      supabase.removeChannel(channel)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', onOnline)
      window.clearInterval(fallback)
    }
  }, [refresh])

  return { requests, loaded, answered, refresh }
}
