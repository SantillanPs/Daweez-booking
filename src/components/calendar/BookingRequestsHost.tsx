import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import { Booking } from '../../types/booking'
import { useDashboardData } from '../DashboardContext'
import {
  BookingRequest,
  closeBookingRequest,
  confirmRequestPayment,
  isCashInPerson,
  isImmediateRequest,
  reopenBookingRequest,
  requestPopupStage,
  unitsOf,
  useBookingRequests,
} from '../../utils/bookingRequests'
import { RequestPanel } from './RequestPanel'
import { groupOf } from '../../utils/bookingGroup'
import { freshReceiptNumber } from '../../utils/receiptNumber'
import { payOnBill } from '../../utils/billPayment'
import { focusBookingAfterCreate, takeFocusedBooking } from '../../utils/bookingFocus'
import { dateToString, pesoWhole } from '../../utils/helpers'
import { venueEquipmentFromExtras, venueEventAddonsFromExtras } from '../../utils/venueAvailability'
import { showToast } from '../../utils/toast'
import { chime, wakeChime } from '../../utils/chime'
import { BookingRequestsContext, BookingRequestsContextValue } from './bookingRequestsContext'

const NewBookingBill = React.lazy(() => import('./NewBookingBill').then(m => ({ default: m.NewBookingBill })))

const DISMISSED_KEY = 'daweez_dismissed_requests'
const CASH_SEEN_KEY = 'daweez_cash_request_popups'
const CASH_SEEN_TTL_MS = 60 * 86400_000

function readDismissed(): Set<string> {
  try {
    const raw = JSON.parse(sessionStorage.getItem(DISMISSED_KEY) || '[]')
    return new Set(Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string') : [])
  } catch {
    return new Set()
  }
}

function saveDismissed(ids: Set<string>): void {
  try {
    sessionStorage.setItem(DISMISSED_KEY, JSON.stringify([...ids]))
  } catch { /* private window: kept in memory only */ }
}

function pruneCashSeen(raw: Record<string, number>): Record<string, number> {
  const cutoff = Date.now() - CASH_SEEN_TTL_MS
  return Object.fromEntries(Object.entries(raw).filter(([, ts]) => typeof ts === 'number' && ts >= cutoff))
}

function readCashSeen(): Record<string, number> {
  try {
    const raw = JSON.parse(localStorage.getItem(CASH_SEEN_KEY) || '{}')
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
    return pruneCashSeen(raw as Record<string, number>)
  } catch {
    return {}
  }
}

function saveCashSeen(map: Record<string, number>): void {
  try {
    localStorage.setItem(CASH_SEEN_KEY, JSON.stringify(pruneCashSeen(map)))
  } catch { /* private window: kept in memory only */ }
}

function isPopupDismissed(
  r: BookingRequest,
  todayIso: string,
  dismissedSet: Set<string>,
  cashSeenMap: Record<string, number>,
): boolean {
  const stage = requestPopupStage(r, todayIso)
  if (!stage) return true
  if (stage === 'immediate') return dismissedSet.has(r.id)
  return Boolean(cashSeenMap[r.id + ':' + stage])
}

/**
 * **Website and Messenger bookings pop up immediately across the app.**
 *
 * Mounted in `DashboardLayout` so a reservation arriving from the website or Messenger surfaces
 * right away on any front-desk screen (except the hands-free Kitchen screen) instead of sitting
 * silently in the notification bell. Closing an urgent popup defers it to the bell for this
 * browser session; confirming, declining, or marking "Confirm only" resolves it.
 */
export function BookingRequestsProvider({ children }: { children: React.ReactNode }) {
  const { rooms, venues, bookings, allBookings, isLoading, createManualBooking, updateBooking, cancelBooking, deleteBooking } = useDashboardData()
  const location = useLocation()
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  const isKitchen = location.pathname.replace(/\/+$/, '') === '/restaurant/kitchen'
  const asks = useBookingRequests()

  // Unlock Web Audio on the first interaction so incoming requests can chime.
  useEffect(() => {
    const wake = () => wakeChime()
    window.addEventListener('pointerdown', wake, { once: true })
    window.addEventListener('keydown', wake, { once: true })
    return () => {
      window.removeEventListener('pointerdown', wake)
      window.removeEventListener('keydown', wake)
    }
  }, [])

  const [manualOpenId, setManualOpenId] = useState<string | null>(null)
  const [today, setToday] = useState(() => dateToString(new Date()))
  const [dismissed, setDismissed] = useState<Set<string>>(readDismissed)
  const dismissedRef = useRef(dismissed)
  useEffect(() => { dismissedRef.current = dismissed }, [dismissed])
  const [cashSeen, setCashSeen] = useState<Record<string, number>>(readCashSeen)
  const cashSeenRef = useRef(cashSeen)
  useEffect(() => { cashSeenRef.current = cashSeen }, [cashSeen])

  // Keep `today` current so a tablet left open overnight pops cash-in-person requests on their pay day.
  useEffect(() => {
    const syncDay = () => {
      const next = dateToString(new Date())
      setToday(prev => (prev === next ? prev : next))
    }
    const onVisible = () => { if (document.visibilityState === 'visible') syncDay() }
    const timer = window.setInterval(syncDay, 60_000)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])

  const [bookingAsk, setBookingAsk] = useState<BookingRequest | null>(null)
  const [bookNow, setBookNow] = useState(false)
  const onBookedRef = useRef<((booking: Booking, openBill: boolean) => void) | null>(null)

  const urgent = useMemo(
    () => asks.requests.filter(r => !isPopupDismissed(r, today, dismissed, cashSeen)),
    [asks.requests, today, dismissed, cashSeen],
  )

  const canAutoPop = !isKitchen && !isLoading && (rooms.length > 0 || venues.length > 0) && !bookingAsk
  const manualAsk = manualOpenId ? asks.requests.find(r => r.id === manualOpenId) || null : null
  const autoAsk = canAutoPop && !manualAsk ? urgent[0] || null : null
  const askOpen = manualAsk || autoAsk
  const isAutoPopped = !manualAsk && !!autoAsk
  const waitingCount = askOpen ? urgent.filter(r => r.id !== askOpen.id).length : 0

  // Chime once when an urgent request is already waiting on load, whenever a new request lands,
  // or when `today` rolls over to a cash-in-person request's pay day.
  const seenKeysRef = useRef<Set<string> | null>(null)
  useEffect(() => {
    if (!asks.loaded || isKitchen) return
    const keyOf = (r: BookingRequest) => {
      const stage = requestPopupStage(r, today)
      return stage ? r.id + ':' + stage : r.id
    }
    if (seenKeysRef.current === null) {
      seenKeysRef.current = new Set(asks.requests.map(keyOf))
      if (asks.requests.some(r => !isPopupDismissed(r, today, dismissedRef.current, cashSeenRef.current))) chime()
      return
    }
    let hasFresh = false
    for (const r of asks.requests) {
      const key = keyOf(r)
      if (!seenKeysRef.current.has(key)) {
        seenKeysRef.current.add(key)
        if (!isImmediateRequest(r) || !isPopupDismissed(r, today, dismissedRef.current, cashSeenRef.current)) {
          hasFresh = true
        }
      }
    }
    if (hasFresh) chime()
  }, [asks.loaded, asks.requests, isKitchen, today])

  const dismiss = useCallback((id: string) => {
    setDismissed(prev => {
      if (prev.has(id)) return prev
      const next = new Set(prev).add(id)
      saveDismissed(next)
      return next
    })
  }, [])

  const dismissRequest = useCallback((r: BookingRequest) => {
    if (isCashInPerson(r)) {
      const stage = requestPopupStage(r, today) || 'booked'
      const key = r.id + ':' + stage
      setCashSeen(prev => {
        if (prev[key]) return prev
        const next = { ...prev, [key]: Date.now() }
        saveCashSeen(next)
        return next
      })
      return
    }
    dismiss(r.id)
  }, [today, dismiss])

  const undismissRequest = useCallback((r: BookingRequest) => {
    setDismissed(prev => {
      if (!prev.has(r.id)) return prev
      const next = new Set(prev)
      next.delete(r.id)
      saveDismissed(next)
      return next
    })
    setCashSeen(prev => {
      if (!prev[r.id + ':booked'] && !prev[r.id + ':payday']) return prev
      const next = { ...prev }
      delete next[r.id + ':booked']
      delete next[r.id + ':payday']
      saveCashSeen(next)
      return next
    })
  }, [])

  const openRequest = useCallback((r: BookingRequest) => {
    setManualOpenId(r.id)
  }, [])

  const closeAsk = useCallback(() => {
    if (askOpen) dismissRequest(askOpen)
    setManualOpenId(null)
  }, [askOpen, dismissRequest])

  const bookRequest = useCallback((r: BookingRequest, now = false) => {
    setManualOpenId(null)
    setBookingAsk(r)
    setBookNow(now)
  }, [])

  // **Confirmed onto the booking the desk already made** (Sebastian, 2026-11-27): the first website guest called and was
  // booked by hand, so the request becomes that booking (the guest's page turns to "You're booked") and its payment goes
  // on that bill, unless the desk had typed it in already. Nothing new is booked.
  const confirmOnto = useCallback((r: BookingRequest, booking: Booking, addMoney: boolean) => {
    setManualOpenId(null)
    asks.answered(r.id)
    void (async () => {
      try {
        await closeBookingRequest(r.id, 'booked', booking.id)
        void queryClient.invalidateQueries({ queryKey: ['request-sources'] })
      } catch {
        asks.refresh()
        showToast('Could not save that. Please try again.', 'error')
        return
      }
      if (!addMoney || !r.pay_amount) {
        showToast('Confirmed · ' + r.guest_name, 'success')
        return
      }
      try {
        const rows = groupOf(booking, bookings)
        const number = await freshReceiptNumber(rows[0], allBookings)
        const paid = payOnBill(rows, {
          amount: r.pay_amount,
          method: r.pay_method || 'GCash',
          reference: r.pay_reference || '',
          paidAt: r.created_at,
          number,
          purpose: r.quoted_total && r.pay_amount >= r.quoted_total ? 'Full payment' : 'Deposit',
        })
        for (const b of paid) await updateBooking(b)
        showToast('Confirmed · ' + pesoWhole(r.pay_amount) + ' on the bill', 'success')
      } catch {
        showToast('Confirmed, but the payment is not on the bill yet. Write it on the bill.', 'error')
      }
    })()
  }, [asks, queryClient, bookings, allBookings, updateBooking])

  // "Confirm only": the money was found, the guest is told; the request stays in the bell until it is booked.
  const confirmOnly = useCallback((r: BookingRequest) => {
    dismiss(r.id)
    setManualOpenId(null)
    confirmRequestPayment(r.id).then(
      () => { asks.refresh(); showToast('Payment confirmed · ' + r.guest_name, 'success') },
      () => showToast('Could not save that. Please try again.', 'error'),
    )
  }, [dismiss, asks])

  const declineRequest = useCallback((r: BookingRequest, note: string) => {
    setManualOpenId(null)
    asks.answered(r.id)
    closeBookingRequest(r.id, 'declined', undefined, note).then(
      () => showToast((r.source === 'airbnb' ? 'Done · ' : 'Turned down · ') + r.guest_name, 'success', {
        label: 'Undo',
        run: () => {
          undismissRequest(r)
          reopenBookingRequest(r.id).then(asks.refresh, () => showToast('Could not undo that. Please try again.', 'error'))
        },
      }),
      () => { asks.refresh(); showToast('Could not save that. Please try again.', 'error') },
    )
  }, [asks, undismissRequest])

  const ctx = useMemo<BookingRequestsContextValue>(() => ({
    requests: asks.requests,
    openRequest,
    onBookedRef,
  }), [asks.requests, openRequest])

  return (
    <BookingRequestsContext.Provider value={ctx}>
      {children}

      {askOpen && (
        <RequestPanel
          key={askOpen.id}
          request={askOpen}
          rooms={rooms}
          venues={venues}
          bookings={bookings}
          urgent={isAutoPopped}
          waiting={waitingCount}
          today={today}
          onClose={closeAsk}
          onBook={r => bookRequest(r)}
          onBookNow={r => bookRequest(r, true)}
          onConfirmOnto={confirmOnto}
          onConfirmOnly={confirmOnly}
          onDecline={declineRequest}
        />
      )}

      {bookingAsk && (
        <React.Suspense fallback={null}>
          <NewBookingBill
            key={'req-' + bookingAsk.id + (bookNow ? '-now' : '')}
            rooms={rooms}
            venues={venues}
            bookings={bookings}
            allBookings={allBookings}
            createManualBooking={createManualBooking}
            updateBooking={updateBooking}
            cancelBooking={cancelBooking}
            deleteBooking={deleteBooking}
            initialSelections={Object.fromEntries(unitsOf(bookingAsk).map(u => [
              u,
              { checkIn: bookingAsk.check_in, checkOut: bookingAsk.check_out, type: rooms.some(x => x.id === u) ? 'room' : 'venue' },
            ]))}
            initialStayHours={bookingAsk.stay_hours ? Number(bookingAsk.stay_hours) : undefined}
            initialStayHalf={bookingAsk.stay_start && bookingAsk.stay_start >= '12:00' ? 1 : 0}
            initialStayStart={bookingAsk.stay_start ? bookingAsk.stay_start.slice(0, 5) : undefined}
            initialExtras={bookingAsk.extras || undefined}
            initialVenueTypes={bookingAsk.venue_type ? { [bookingAsk.room_id]: bookingAsk.venue_type } : undefined}
            initialVenueExtras={venueEquipmentFromExtras(bookingAsk.extras)}
            initialEventAddons={venueEventAddonsFromExtras(bookingAsk.extras)}
            initialGuest={{ name: bookingAsk.guest_name, phone: bookingAsk.phone, companions: bookingAsk.companions }}
            autoBook={bookNow}
            onBooked={rows => {
              const ask = bookingAsk
              const now = bookNow
              setBookingAsk(null)
              setBookNow(false)
              // Consume NewBookingBill's focus handoff so booking from another tab doesn't leave a stale jump.
              takeFocusedBooking()
              asks.answered(ask.id)
              closeBookingRequest(ask.id, 'booked', rows[0].id).then(
                () => { void queryClient.invalidateQueries({ queryKey: ['request-sources'] }) },
                asks.refresh,
              )
              if (now || !onBookedRef.current) {
                showToast('Booked · ' + (ask.guest_name || rows[0].guest_name), 'success')
              }
              const open = (list: Booking[]) => {
                const first = list.find(b => b.id === rows[0].id) || rows[0]
                onBookedRef.current?.(first, !now)
              }
              if (!ask.pay_amount) { open(rows); return }
              const amount = ask.pay_amount
              void (async () => {
                try {
                  const number = await freshReceiptNumber(rows[0], allBookings)
                  const paid = payOnBill(rows, {
                    amount,
                    method: ask.pay_method || 'GCash',
                    reference: ask.pay_reference || '',
                    paidAt: ask.created_at,
                    number,
                    purpose: ask.quoted_total && amount >= ask.quoted_total ? 'Full payment' : 'Deposit',
                  })
                  for (const b of paid) await updateBooking(b)
                  open(paid)
                } catch {
                  showToast('Booked, but the payment is not on the bill yet. Write it on the bill.', 'error')
                  open(rows)
                  if (!onBookedRef.current) {
                    focusBookingAfterCreate(rows[0].id)
                    void navigate({ to: '/calendar' })
                  }
                }
              })()
            }}
            onClose={() => { setBookingAsk(null); setBookNow(false) }}
          />
        </React.Suspense>
      )}
    </BookingRequestsContext.Provider>
  )
}
