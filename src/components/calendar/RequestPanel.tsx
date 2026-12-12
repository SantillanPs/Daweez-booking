import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X, BedDouble, CalendarDays, Moon, Users, Clock, Coffee, Phone, Wallet, Copy, Link2, Check, Receipt, CircleCheck, Bell } from 'lucide-react'
import { Booking, Room, Venue } from '../../types/booking'
import { isRoomAvailable, isVenueRangeAvailable } from '../../utils/availability'
import { BookingRequest, bookedAlready, paymentShotUrl, referenceSeen, unitsOf } from '../../utils/bookingRequests'
import { getPaymentAccounts } from '../../utils/paymentAccounts'
import { dateToString, parseDay, pesoWhole, shortDay } from '../../utils/helpers'
import { extrasSummary, fmtMin, hhmmToMin } from '../../utils/shortStayAvailability'
import { venueExtrasSummary } from '../../utils/venueAvailability'
import { venueTypeOf, venueTypeTitle } from '../../utils/venueTypes'
import { RequestMark } from './RequestBell'
import { NewTag } from '../NewMark'
import { markSeen } from '../../utils/newMarks'

const SOURCE = { whatsapp: 'WhatsApp', messenger: 'Messenger', website: 'Website', airbnb: 'Airbnb' }
// Where the desk answers an Airbnb guest when the email gave no link to the conversation.
const AIRBNB_INBOX = 'https://www.airbnb.com/hosting/inbox'
const digits = (v?: string | null) => (v || '').replace(/\D/g, '')

/** Who the screenshot says the money went to, and whether that is the hotel's account. The apps hide the middle of
 *  a number (0917 ... 1234) and of a name (NA***A D.), so the ends are what can match. Null when it could not be read. */
function sentTo(r: BookingRequest): { to: string; ours: boolean } | null {
  const read = r.pay_read
  const name = (read?.sent_to_name || '').trim()
  const num = (read?.sent_to_number || '').trim()
  if (!name && !num) return null
  const pay = getPaymentAccounts()
  const acct = r.pay_account === 'gcash' ? { name: pay.gcashName, number: pay.gcashNumber }
    : r.pay_account === 'bank2' ? { name: pay.bank2AccountName, number: pay.bank2AccountNumber }
    : { name: pay.bankAccountName, number: pay.bankAccountNumber }
  const tail = digits(num).slice(-3)
  const first = (v: string) => v.toLowerCase().replace(/[^a-z]/g, '').slice(0, 2)
  const ours = tail.length === 3 ? digits(acct.number).endsWith(tail) : !!first(name) && first(name) === first(acct.name)
  return { to: [name, num].filter(Boolean).join(' · '), ours }
}

const ago = (iso: string) => {
  const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000))
  if (min < 1) return 'just now'
  if (min < 60) return min + ' min ago'
  const h = Math.round(min / 60)
  return h < 24 ? h + (h === 1 ? ' hour ago' : ' hours ago') : shortDay(iso.slice(0, 10))
}

/**
 * **A guest asking for a room.** Kept to the one job (Sebastian, 2026-11-19: "let's redesign this to keep it simpler"):
 * who it is, the stay, the money to find in the app, and Confirm or Remove. The stay is a ticket — in, nights, out, the
 * room — with an icon on each fact (Sebastian, 2026-11-27: "I need to immediately know the room and dates"); a taken
 * room turns its tile red instead of adding a line. The screenshot is read only for the reference and the account it went to;
 * a check that passed says nothing, only a problem gets a line. Confirm opens the new bill already filled in (on other
 * dates if the room was taken since: the request is kept "in case that guest wants to reschedule", 2026-11-15).
 */
export function RequestPanel({ request: r, rooms, venues, bookings, urgent, waiting, today = dateToString(new Date()), onClose, onBook, onBookNow, onConfirmOnto, onConfirmOnly, onDecline }: {
  request: BookingRequest
  rooms: Room[]
  venues: Venue[]
  bookings: Booking[]
  /** Auto-popped immediately on arrival for Website/Messenger requests: blocks accidental backdrop dismiss. */
  urgent?: boolean
  /** How many other unattended urgent requests are queued behind this one. */
  waiting?: number
  /** Current local ISO date (`YYYY-MM-DD`) for cash-in-person pay-day status. */
  today?: string
  onClose: () => void
  /** Opens the new bill filled in: only when the room was taken, so it can go on other dates. */
  onBook: (r: BookingRequest) => void
  /** Books it at once from the request, no bill opening (Sebastian, 2026-11-27: "the information of the guest is all there"). */
  onBookNow: (r: BookingRequest) => void
  /** The booking the desk already made: the request becomes it, and the payment goes on it unless it is there already. */
  onConfirmOnto: (r: BookingRequest, booking: Booking, addMoney: boolean) => void
  /** The money was found; the guest is told, nothing is booked yet. */
  onConfirmOnly: (r: BookingRequest) => void
  onDecline: (r: BookingRequest, note: string) => void
}) {
  const nameOf = (id: string) => {
    const room = rooms.find(x => x.id === id)
    return room ? 'Room ' + room.room_number : venues.find(x => x.id === id)?.name || 'Room'
  }
  // An Airbnb guest is answered on Airbnb, and a stay booked there arrives by the calendar link: nothing books here.
  const airbnb = r.source === 'airbnb'
  // Booked by hand already (the guest called): that booking is not "taken", it is this request.
  const found = airbnb ? null : bookedAlready(r, bookings)
  // A website request can ask for several rooms (2026-11-26), or a short stay (2026-12-07); each one is checked.
  const shortHours = Number(r.stay_hours || 0)
  const shortStart = r.stay_start ? r.stay_start.slice(0, 5) : undefined
  const shortFacts = shortHours
    ? { stay_hours: shortHours, stay_half: (shortStart && shortStart >= '12:00' ? 1 : 0) as 0 | 1, stay_start: shortStart }
    : undefined
  const taken = found ? [] : unitsOf(r).filter(u => !(rooms.some(x => x.id === u)
    ? isRoomAvailable(u, r.check_in, r.check_out, bookings, undefined, shortFacts)
    : isVenueRangeAvailable(u, r.check_in, r.check_out, bookings, undefined, shortFacts)))
  const [removing, setRemoving] = useState(false)
  const [copied, setCopied] = useState(false)
  const paid = !!r.pay_amount
  const way = r.pay_method === 'GCash' ? 'GCash' : r.pay_account === 'bank2' ? 'Landbank' : r.pay_account === 'bank' ? 'BPI' : 'the bank'
  const [shot, setShot] = useState<string | null>(null)
  const [zoom, setZoom] = useState(false)
  const [seen, setSeen] = useState<string | null>(null)
  useEffect(() => { if (r.pay_shot) void paymentShotUrl(r.pay_shot).then(setShot) }, [r.pay_shot])
  useEffect(() => { if (r.pay_reference) referenceSeen(r.pay_reference, r.id).then(setSeen, () => setSeen(null)) }, [r.pay_reference, r.id])
  const to = paid ? sentTo(r) : null
  const units = unitsOf(r)
  const isRoom = (id: string) => rooms.some(x => x.id === id)
  // The tile says which rooms; with one, a red tile is the whole message. With several it cannot say which, so a line does.
  const problems = ([
    taken.length > 0 && units.length > 1 && { icon: BedDouble, text: taken.map(nameOf).join(' + ') + (taken.length > 1 ? ' were' : ' was') + ' taken on these dates' },
    to && !to.ours && { icon: Wallet, text: 'Sent to ' + to.to + ', not the hotel' },
    seen && !found?.moneyOn && { icon: Copy, text: 'Same reference as ' + seen },
  ].filter(Boolean)) as { icon: typeof X; text: string }[]
  const nights = Math.round((parseDay(r.check_out).getTime() - parseDay(r.check_in).getTime()) / 86400000)
  const allRooms = units.every(isRoom)
  const tile = allRooms ? units.map(u => rooms.find(x => x.id === u)!.room_number).join(' · ') : units.map(nameOf).join(' + ')
  const cashInPerson = !paid && !!r.pay_on && !!r.quoted_total
  const daysUntilPay = r.pay_on ? Math.round((parseDay(r.pay_on).getTime() - parseDay(today).getTime()) / 86400000) : 0
  const payDueToday = cashInPerson && daysUntilPay === 0
  const payOverdue = cashInPerson && daysUntilPay < 0
  const payUpcoming = cashInPerson && daysUntilPay > 0
  const deposit = r.quoted_total ? Math.round(r.quoted_total / 2) : 0
  // The website writes breakfast as the note; it reads better as one of the stay's facts.
  const breakfast = r.note === 'Wants breakfast'
  const extrasLabel = [extrasSummary(r.extras), venueExtrasSummary(r.extras)].filter(Boolean).join(', ')
  const reqVenue = !allRooms ? venues.find(x => x.id === r.room_id) : undefined
  const reqVenueType = reqVenue && r.venue_type ? venueTypeOf(reqVenue, r.venue_type) : undefined
  const venueKindLabel = reqVenue && reqVenueType
    ? venueTypeTitle(reqVenue, reqVenueType)
    : r.room_id === 'venue-gazebo' && shortHours === 4
      ? '4h AC'
      : ''
  const shortStartMin = shortStart ? hhmmToMin(shortStart) : null
  const shortEndMin = shortHours && shortStartMin !== null ? shortStartMin + shortHours * 60 : null
  const end = (day: string, label: string) => {
    const d = parseDay(day)
    return (
      <div className="grid gap-px px-2 py-2.5 text-center">
        <span className="flex items-center justify-center gap-1 text-[11px] font-bold uppercase tracking-wide text-muted"><CalendarDays className="w-3.5 h-3.5 text-gold-600" />{label}</span>
        <b className="font-display text-[28px] leading-none font-bold tabular-nums text-main">{d.getDate()}</b>
        <span className="text-[12px] font-semibold text-muted">{d.toLocaleDateString('en-US', { weekday: 'short' })} · {d.toLocaleDateString('en-US', { month: 'short' })}</span>
      </div>
    )
  }

  // **The money is found before anything is confirmed** (Option D, 2026-12-08): the desk holds
  // the button for ~0.75s once they see the payment in GCash/bank, stamping RECEIVED and unlocking Book.
  const [stamped, setStamped] = useState(false)
  const [holding, setHolding] = useState(false)
  const holdTimer = useRef<number | null>(null)
  const checked = !paid || !!found?.moneyOn || !!r.pay_confirmed_at || stamped
  useEffect(() => () => { if (holdTimer.current) window.clearTimeout(holdTimer.current) }, [])
  const startHold = () => {
    if (checked || holding) return
    setHolding(true)
    holdTimer.current = window.setTimeout(() => {
      holdTimer.current = null
      setHolding(false)
      setStamped(true)
    }, 760)
  }
  const cancelHold = () => {
    if (holdTimer.current) {
      window.clearTimeout(holdTimer.current)
      holdTimer.current = null
    }
    setHolding(false)
  }

  const copy = () => {
    navigator.clipboard?.writeText(r.phone).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1400) }, () => {})
  }
  const saw = () => { if (urgent) markSeen('request-auto-popup') }
  const close = () => { saw(); onClose() }

  return createPortal(
    <div className="fixed inset-0 z-[65] flex items-center justify-center p-4">
      <div aria-hidden="true" onClick={urgent ? undefined : close} className="absolute inset-0 bg-slate-900/50 animate-in fade-in duration-200 motion-reduce:animate-none" />
      <div role="dialog" aria-modal="true" aria-label={'Request from ' + r.guest_name} className={'bw-arrive relative w-full max-w-[24rem] max-h-[88vh] overflow-y-auto overflow-x-hidden rounded-xl bg-card p-5 grid gap-4 shadow-softLg' + (urgent ? ' ring-2 ring-gold-400' : '')}>
        {urgent && <NewTag id="request-auto-popup" at="top-2 right-12" />}
        <NewTag id="request-pay-day" />
        <div className="grid gap-0.5">
          <div className="-mt-2 -mr-2 flex items-center gap-1.5 text-[12px] font-semibold text-muted">
            <RequestMark source={r.source} />
            <span className="flex-1">{SOURCE[r.source]} · {ago(r.created_at)}</span>
            {waiting ? <span className="rounded-full bg-gold-100 px-2 py-0.5 text-[11px] font-bold text-gold-800 tabular-nums">+{waiting} more</span> : null}
            <button type="button" onClick={close} aria-label="Close" title="Close" className="w-10 h-10 shrink-0 flex items-center justify-center rounded-lg text-muted hover:text-main hover:bg-softbg transition-colors cursor-pointer">
              <X className="w-5 h-5" />
            </button>
          </div>
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <h3 className="min-w-0 font-display font-bold text-[22px] leading-tight text-main break-words">{r.guest_name}</h3>
            {/* Airbnb hides the guest's number until they book. */}
            {r.phone && <button type="button" onClick={copy} title="Copy the number" className="inline-grid text-[15px] font-semibold tabular-nums text-gold-800 active:scale-95 transition-transform cursor-pointer">
              <span className={'[grid-area:1/1] inline-flex items-center gap-1.5 border-b-[1.5px] border-dashed border-gold-200 transition-[opacity,transform] duration-200 ' + (copied ? 'opacity-0 -translate-y-1.5' : '')}><Phone className="w-4 h-4" />{r.phone}</span>
              <span aria-live="polite" className={'[grid-area:1/1] text-emerald-700 transition-[opacity,transform] duration-200 ' + (copied ? '' : 'opacity-0 translate-y-1.5')}>Copied</span>
            </button>}
          </div>
        </div>

        <div className="grid gap-2.5">
          <div className="bw-arrive relative grid grid-cols-[1fr_auto_1fr_auto] rounded-xl bg-softbg">
            <NewTag id="request-ticket" />
            {end(r.check_in, shortHours ? 'Day' : 'In')}
            {shortHours ? (
              <span className="grid place-items-center content-center gap-0.5 px-0.5 text-[11px] font-bold text-gold-800" title={shortHours + ' hours'}>
                <Clock className="w-[18px] h-[18px] text-gold-600" />{shortHours}h
              </span>
            ) : (
              <span className="grid place-items-center content-center gap-0.5 px-0.5 text-[11px] font-bold text-gold-800" title={nights + (nights === 1 ? ' night' : ' nights')}>
                <Moon className="w-[18px] h-[18px] text-gold-600" />{nights}
              </span>
            )}
            {shortHours ? (
              <div className="grid gap-px px-2 py-2.5 text-center">
                <span className="flex items-center justify-center gap-1 text-[11px] font-bold uppercase tracking-wide text-muted"><Clock className="w-3.5 h-3.5 text-gold-600" />Time</span>
                <b className="font-display text-[17px] leading-tight font-bold tabular-nums text-main">{shortStartMin !== null ? fmtMin(shortStartMin) : '—'}</b>
                <span className="text-[11.5px] font-semibold text-muted tabular-nums">{shortEndMin !== null ? 'out ' + fmtMin(shortEndMin) : shortHours + ' hrs'}</span>
              </div>
            ) : end(r.check_out, 'Out')}
            <span className={'grid place-items-center content-center gap-0.5 rounded-r-xl px-3.5 text-white transition-colors duration-300 ' + (taken.length ? 'bg-danger-600' : 'bg-ink-900')}>
              <BedDouble className="w-[18px] h-[18px] opacity-70" />
              <b className={'font-display font-bold leading-none text-center ' + (tile.length > 5 ? 'text-[14px] max-w-[6.5rem]' : 'text-[22px]')}>{tile}</b>
              <small className="text-[10px] font-bold uppercase opacity-85">{taken.length ? 'Taken' : allRooms ? (units.length > 1 ? 'Rooms' : 'Room') : 'Venue'}</small>
            </span>
          </div>
          {(r.guests || (r.arrival && !shortHours) || breakfast || extrasLabel || venueKindLabel) && (
            <div className="flex flex-wrap justify-evenly gap-x-3 gap-y-1.5 text-[13px] font-semibold text-main">
              {venueKindLabel && <span className="inline-flex items-center gap-1.5 text-gold-800">{venueKindLabel}</span>}
              {r.guests ? <span className="inline-flex items-center gap-1.5"><Users className="w-[15px] h-[15px] text-gold-600" />{r.guests} {r.guests > 1 ? 'guests' : 'guest'}</span> : null}
              {r.arrival && !shortHours && <span className="inline-flex items-center gap-1.5"><Clock className="w-[15px] h-[15px] text-gold-600" />{r.arrival}</span>}
              {breakfast && <span className="inline-flex items-center gap-1.5"><Coffee className="w-[15px] h-[15px] text-gold-600" />Breakfast</span>}
              {extrasLabel && <span className="inline-flex items-center gap-1.5 text-gold-800">{extrasLabel}</span>}
            </div>
          )}
          {r.companions?.length ? <p className="text-[14px] font-semibold text-main"><span className="text-muted">with</span> {r.companions.join(', ')}</p> : null}
          {r.note && !breakfast && (airbnb
            ? <p className="whitespace-pre-line break-words rounded-xl rounded-tl-sm bg-softbg px-3.5 py-2.5 text-[15px] text-main">{r.note}</p>
            : <p className="text-[13px] text-muted">{r.note}</p>)}
          {/* Airbnb gives the host 24 hours to answer an inquiry too ("You have until Dec 3, 3:35 PM to respond", the
              first real one, 2026-12-02); a late answer counts against the hotel, and a request to book is turned down. */}
          {airbnb && (
            <p className="flex items-center gap-2 rounded-lg bg-gold-100 px-3 py-2 text-[13px] font-semibold text-gold-800">
              <Clock aria-hidden="true" className="w-4 h-4 shrink-0" />
              {r.channel_kind === 'request' ? 'Asked to book · ' : ''}Answer on Airbnb by {new Date(new Date(r.created_at).getTime() + 86400000).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
            </p>
          )}
        </div>

        {found && (
          <div className="bw-arrive grid gap-2 rounded-xl bg-softbg p-3.5">
            <span className="flex items-center gap-1.5 text-[12px] font-bold text-gold-800"><Link2 className="w-3.5 h-3.5" />Booked already</span>
            <div className="min-w-0 grid">
              <b className="text-[15px] font-bold text-main break-words">{found.booking.guest_name} · {nameOf(found.booking.room_id || found.booking.venue_id || '')}</b>
              <span className="text-[12px] font-semibold text-muted tabular-nums">{shortDay(found.booking.check_in)} → {shortDay(found.booking.check_out)}{found.booking.invoice_number ? ' · #' + found.booking.invoice_number : ''}{found.booking.prepared_by ? ' · ' + found.booking.prepared_by : ''}</span>
            </div>
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-[12px] font-semibold text-emerald-700">
              {found.sameName && <span className="inline-flex items-center gap-1"><Check className="w-3.5 h-3.5" />Same name</span>}
              {found.sameDates && <span className="inline-flex items-center gap-1"><Check className="w-3.5 h-3.5" />Same dates</span>}
              {found.moneyOn && <span className="inline-flex items-center gap-1"><Check className="w-3.5 h-3.5" />Same reference</span>}
            </div>
          </div>
        )}

        {paid ? (
          <div className={'grid gap-3 rounded-xl p-3.5 transition-colors duration-500 ' + (checked ? 'bg-emerald-50' : 'bg-gold-100')}>
          <div className="flex items-center gap-3.5">
            <button type="button" onClick={() => shot && setZoom(true)} aria-label="See the screenshot"
              className="relative w-[64px] h-[88px] shrink-0 overflow-hidden rounded-md bg-gold-200 cursor-zoom-in active:scale-95 transition-transform">
              {shot && <img src={shot} alt="" className="w-full h-full object-cover object-top animate-in fade-in duration-300" />}
              {checked && <span className={'absolute left-1 right-1 top-[38%] rounded border-[2.5px] border-emerald-700 bg-white/90 py-0.5 text-center font-display text-[9px] font-extrabold tracking-wide text-emerald-700 ' + (stamped ? 'rq-stamp' : '-rotate-[14deg]')}>RECEIVED</span>}
            </button>
            <div className="min-w-0 grid gap-0.5">
              {checked
                ? <span className="flex items-center gap-1.5 text-[12px] font-semibold text-emerald-700"><CircleCheck className="w-3.5 h-3.5" />{found?.moneyOn ? 'On that bill' : 'Found in ' + way}</span>
                : <span className="flex items-center gap-1.5 text-[12px] font-semibold text-gold-800"><Wallet className="w-3.5 h-3.5" />Find in {way}</span>}
              <b className="font-display text-[30px] leading-none font-bold tabular-nums text-main">{pesoWhole(r.pay_amount!)}</b>
              {r.pay_reference && <span className="mt-1 text-[15px] font-bold tabular-nums text-main break-all"><span className="mr-1.5 text-[12px] font-semibold text-muted">ref</span>{r.pay_reference}</span>}
              {to?.ours && <span className="text-[13px] font-semibold text-main"><span className="mr-1.5 text-[12px] text-muted">to</span>{to.to} <span className="text-emerald-700">{'✓'}</span></span>}
              {found?.moneyOn && <span className="flex items-center gap-1.5 text-[12px] font-semibold text-emerald-700"><Receipt className="w-3.5 h-3.5" />{found.moneyOn.receipt_number}</span>}
            </div>
          </div>
          {!checked && (
            <div className="border-t-[1.5px] border-dashed border-gold-200 pt-3">
              <button
                type="button"
                data-holding={holding ? 'true' : undefined}
                onContextMenu={e => e.preventDefault()}
                onPointerDown={e => { if (e.button !== 0) return; e.preventDefault(); startHold() }}
                onPointerUp={cancelHold}
                onPointerLeave={cancelHold}
                onPointerCancel={cancelHold}
                onBlur={cancelHold}
                onKeyDown={e => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); startHold() } }}
                onKeyUp={e => { if (e.key === ' ' || e.key === 'Enter') cancelHold() }}
                aria-label={'Hold to confirm ' + pesoWhole(r.pay_amount!) + ' seen in ' + way}
                className="rq-hold-btn relative w-full h-12 rounded-xl bg-card border-[1.5px] border-gold-500 overflow-hidden select-none touch-none cursor-pointer grid place-items-center active:scale-[0.99] transition-transform"
              >
                <span aria-hidden="true" className="rq-hold-fill absolute inset-0 bg-emerald-700 pointer-events-none" />
                <span className={'relative z-10 inline-flex items-center gap-2 text-[13.5px] font-extrabold transition-colors duration-150 ' + (holding ? 'text-white' : 'text-ink-900')}>
                  <Check className="w-4 h-4 shrink-0" strokeWidth={2.8} aria-hidden="true" />
                  Hold · Seen {pesoWhole(r.pay_amount!)} in {way}
                </span>
              </button>
            </div>
          )}
          </div>
        ) : cashInPerson ? (
          // Paying cash at the hotel (the website, 2026-11-26): Option A · Cash Bill Tile.
          <div className={'flex items-center gap-3.5 rounded-xl px-3.5 py-3 ' + (payDueToday ? 'bg-gold-100 border-[1.5px] border-gold-500' : payOverdue ? 'bg-danger-50 border border-danger-200' : 'bg-softbg')}>
            <div aria-hidden="true" className={'relative w-[64px] h-[78px] shrink-0 rounded-lg p-1.5 grid place-items-center overflow-hidden text-white shadow-sm ' + (payOverdue ? 'bg-danger-600' : 'bg-emerald-700')}>
              <span className="absolute inset-1 rounded-[4px] border border-white/35 pointer-events-none" />
              <span className="w-7 h-7 rounded-full bg-white/20 grid place-items-center font-display text-[16px] font-extrabold leading-none">₱</span>
              <span className="-mt-1 text-[8.5px] font-extrabold uppercase tracking-[0.12em] opacity-90">Cash</span>
              <span className="absolute right-1.5 bottom-0.5 font-display text-[10px] font-extrabold opacity-55">₱</span>
            </div>
            <div className="min-w-0 flex-1 grid gap-1">
              <span className={'text-[11.5px] font-extrabold uppercase tracking-wide ' + (payOverdue ? 'text-danger-600' : 'text-emerald-700')}>Cash · Front desk</span>
              <b className="font-display text-[28px] leading-none font-bold tabular-nums text-main">{pesoWhole(deposit)}</b>
              <div className="mt-0.5 flex flex-wrap items-center gap-2">
                <span className={'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11.5px] font-extrabold whitespace-nowrap ' + (payDueToday ? 'bg-ink-900 text-gold-400' : payOverdue ? 'bg-danger-600 text-white' : 'bg-card border border-soft text-main')}>
                  <CalendarDays className="w-3 h-3 shrink-0" aria-hidden="true" />
                  {payDueToday ? 'TODAY · ' + shortDay(r.pay_on!) : payOverdue ? shortDay(r.pay_on!) + ' · Late' : shortDay(r.pay_on!)}
                </span>
              </div>
            </div>
          </div>
        ) : r.quoted_total ? (
          <div className="flex gap-2.5">
            <div className="flex-1 rounded-lg bg-softbg px-3 py-2.5">
              <span className="block text-[12px] font-semibold text-muted">Quoted</span>
              <b className="font-display text-[18px] font-bold tabular-nums text-main">{pesoWhole(r.quoted_total)}</b>
            </div>
            <div className="flex-1 rounded-lg bg-gold-100 px-3 py-2.5">
              <span className="block text-[12px] font-semibold text-gold-800">{shortHours ? 'Full pay asked' : 'Deposit asked'}</span>
              <b className="font-display text-[18px] font-bold tabular-nums text-main">{pesoWhole(shortHours ? r.quoted_total : r.quoted_total / 2)}</b>
            </div>
          </div>
        ) : null}

        {problems.map(({ icon: Icon, text: p }, i) => (
          <p key={p} className="bw-arrive -mt-1 flex items-center gap-2 rounded-lg bg-danger-50 px-3 py-2 text-[13px] font-semibold text-danger-600" style={{ animationDelay: i * 90 + 'ms' }}>
            <Icon aria-hidden="true" className="w-4 h-4 shrink-0" />{p}
          </p>
        ))}

        {airbnb && (
          <div className="grid gap-1">
            <a href={r.channel_thread || AIRBNB_INBOX} target="_blank" rel="noopener noreferrer" data-track="reply on airbnb"
              className="relative grid place-items-center w-full min-h-[54px] rounded-xl bg-[#E0565B] px-4 text-[16px] font-bold text-white hover:bg-[#c9474c] active:scale-[0.98] transition-[background-color,transform] duration-200">
              <NewTag id="airbnb-inquiries" />
              Reply on Airbnb
            </a>
            <button type="button" onClick={() => onDecline(r, 'Answered on Airbnb')} className="min-h-10 text-[13px] font-semibold text-muted hover:text-main cursor-pointer">
              Done
            </button>
          </div>
        )}

        {checked && !airbnb && (
          payUpcoming && !found ? (
            <button type="button" className="bw-shine w-full min-h-[54px] rounded-xl bg-gold-400 px-4 text-[16px] font-bold text-ink-900 hover:bg-gold-600 active:scale-[0.98] transition-[background-color,transform] duration-200 cursor-pointer"
              onClick={close}>
              <NewTag id="request-confirm" />
              <span className="inline-flex items-center justify-center gap-2"><Bell className="w-4 h-4" />Remind on {shortDay(r.pay_on!)}</span>
            </button>
          ) : (
            <button type="button" className={'bw-shine w-full min-h-[54px] rounded-xl bg-gold-400 px-4 text-[16px] font-bold text-ink-900 hover:bg-gold-600 active:scale-[0.98] transition-[background-color,transform] duration-200 cursor-pointer ' + (stamped ? 'bw-arrive' : '')}
              onClick={() => { saw(); if (found) onConfirmOnto(r, found.booking, paid && !found.moneyOn); else if (taken.length || cashInPerson) onBook(r); else onBookNow(r) }}>
              <NewTag id="request-confirm" />
              {found ? 'Confirm on this booking' : taken.length ? (cashInPerson ? 'Confirm & book' : 'Confirm') : cashInPerson ? 'Take cash & book' : 'Confirm & book'}
            </button>
          )
        )}

        {!airbnb && <div className="-mt-2 grid">
          <div className={'grid transition-[grid-template-rows] duration-300 ' + (removing ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]')}>
            <div className="overflow-hidden">
              <button type="button" onClick={() => { saw(); onDecline(r, '') }} tabIndex={removing ? 0 : -1}
                className="mt-1 w-full min-h-11 rounded-lg bg-danger-50 text-[14px] font-bold text-danger-600 hover:bg-danger-100 active:scale-[0.98] transition-[background-color,transform] cursor-pointer">
                Remove request
              </button>
            </div>
          </div>
          <div className="flex justify-center gap-6">
            {payUpcoming && !found && !removing && (
              <button type="button" onClick={() => { saw(); onBook(r) }} className="min-h-9 text-[13px] font-semibold text-muted hover:text-main cursor-pointer">Book now</button>
            )}
            {paid && checked && !found && !r.pay_confirmed_at && !removing && (
              <button type="button" onClick={() => { saw(); onConfirmOnly(r) }} className="min-h-9 text-[13px] font-semibold text-muted hover:text-main cursor-pointer">Confirm only</button>
            )}
            <button type="button" onClick={() => setRemoving(m => !m)} aria-expanded={removing} className="min-h-9 text-[13px] font-semibold text-muted hover:text-main cursor-pointer">
              {removing ? 'Keep it' : 'Remove'}
            </button>
          </div>
        </div>}
      </div>
      {zoom && shot && <div onClick={() => setZoom(false)} className="fixed inset-0 z-10 grid place-items-center bg-slate-900/80 p-4 cursor-zoom-out animate-in fade-in duration-200 motion-reduce:animate-none">
        <img src={shot} alt="The guest's payment screenshot" className="max-h-[90vh] max-w-[90vw] object-contain rounded-lg animate-in zoom-in-95 duration-200 motion-reduce:animate-none" />
      </div>}
    </div>,
    document.body,
  )
}
