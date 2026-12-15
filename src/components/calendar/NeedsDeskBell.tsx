import { useEffect, useState } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { Booking } from '../../types/booking'
import { BookingRequest, isCashInPerson, unitsOf } from '../../utils/bookingRequests'
import { ChannelAlert, channelOf } from '../../utils/channelStay'
import { chime } from '../../utils/chime'
import { dateToString, shortDay } from '../../utils/helpers'
import { markSeen } from '../../utils/newMarks'
import { ChannelMark } from './ChannelMark'
import { RequestMark } from './RequestBell'

/**
 * Combined front-desk attention popover (`Needs desk`): replaces separate channel bell,
 * request bell, and hide-requests eye button on the calendar toolbar.
 */
export function NeedsDeskBell({
  stays,
  alerts,
  requests,
  taken,
  hidden,
  onHide,
  unitName,
  onStay,
  onAlert,
  onRequest,
}: {
  stays: Booking[]
  alerts: ChannelAlert[]
  requests: BookingRequest[]
  taken: Set<string>
  hidden: boolean
  onHide: (hide: boolean) => void
  unitName: (id: string) => string
  onStay: (b: Booking) => void
  onAlert: (a: ChannelAlert) => void
  onRequest: (r: BookingRequest) => void
}) {
  const [open, setOpen] = useState(false)
  const channelCount = stays.length + alerts.length
  const n = channelCount + requests.length

  const [wasChannel, setWasChannel] = useState(channelCount)
  const [ring, setRing] = useState(0)
  if (channelCount !== wasChannel) {
    setWasChannel(channelCount)
    if (channelCount > wasChannel) setRing(r => r + 1)
  }
  useEffect(() => { if (ring) chime() }, [ring])

  if (n === 0) return null

  const hasUrgent = alerts.length > 0

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => { markSeen('booking-requests'); setOpen(o => !o) }}
        aria-expanded={open}
        title={n + (n === 1 ? ' item needs the front desk' : ' items need the front desk')}
        aria-label={n + ' items need the front desk'}
        className="h-11 mouse:h-9 px-2.5 inline-flex items-center gap-2 rounded-md border border-soft bg-card hover:bg-softbg text-[13px] font-semibold text-main active:scale-95 transition-[background-color,transform] cursor-pointer"
      >
        <span className={'w-2 h-2 rounded-full shrink-0 ' + (hasUrgent ? 'bg-danger-600' : 'bg-gold-500')} aria-hidden="true" />
        <span>Needs desk</span>
        <span className="min-w-5 h-5 px-1.5 inline-flex items-center justify-center rounded-full bg-softbg text-main text-[11.5px] font-bold tabular-nums">
          {n}
        </span>
      </button>

      {open && (
        <>
          <button type="button" aria-label="Close the list" onClick={() => setOpen(false)} className="fixed inset-0 z-40 cursor-default" />
          <div className="absolute right-0 top-full z-50 mt-2 w-[340px] max-w-[calc(100vw-2rem)] rounded-xl border border-gold-400 bg-card p-2 shadow-softLg animate-in fade-in duration-150 flex flex-col gap-1.5">
            <div className="flex items-center justify-between px-1.5 py-0.5">
              <span className="text-[13px] font-bold text-main">Needs desk ({n})</span>
              <button type="button" onClick={() => setOpen(false)} className="px-2 py-1 text-[12px] font-semibold text-muted hover:text-main cursor-pointer">
                Close
              </button>
            </div>

            {alerts.map(a => (
              <button key={a.id} type="button" onClick={() => { setOpen(false); onAlert(a) }}
                className="w-full min-h-11 flex items-center gap-2 rounded-lg border border-soft bg-page px-2.5 py-2 text-left text-[13px] hover:border-gold-400 hover:bg-gold-100 active:scale-[0.98] transition-colors cursor-pointer">
                <ChannelMark channel={a.channel} />
                <b className="font-semibold text-main">{unitName(a.room_id)}</b>
                <span className="text-muted">{shortDay(a.check_in)} → {shortDay(a.check_out)}</span>
                <span className="ml-auto pl-2 whitespace-nowrap text-[12px] font-bold text-danger-600">
                  {a.kind === 'clash' ? 'Sold twice' : 'Cancelled'}
                </span>
              </button>
            ))}

            {stays.map(b => {
              const ch = channelOf(b)
              return (
                <button key={b.id} type="button" onClick={() => { setOpen(false); onStay(b) }}
                  className="w-full min-h-11 flex items-center gap-2 rounded-lg border border-soft bg-page px-2.5 py-2 text-left text-[13px] hover:border-gold-400 hover:bg-gold-100 active:scale-[0.98] transition-colors cursor-pointer">
                  {ch && <ChannelMark channel={ch} />}
                  <b className="font-semibold text-main">{unitName(b.room_id || b.venue_id || '')}</b>
                  <span className="text-muted">{shortDay(b.check_in)} → {shortDay(b.check_out)}</span>
                  <span className="ml-auto pl-2 whitespace-nowrap text-[12px] font-bold text-blue-700">Name needed</span>
                </button>
              )
            })}

            {requests.map(r => (
              <button key={r.id} type="button" onClick={() => { setOpen(false); onRequest(r) }}
                className="w-full min-h-11 flex items-center gap-2 rounded-lg border border-soft bg-page px-2.5 py-2 text-left text-[13px] hover:border-gold-400 hover:bg-gold-100 active:scale-[0.98] transition-colors cursor-pointer">
                <RequestMark source={r.source} />
                <b className="font-semibold text-main truncate">{unitsOf(r).map(unitName).join(' + ')}</b>
                <span className="text-muted whitespace-nowrap">
                  {r.stay_hours ? `${shortDay(r.check_in)} · ${r.stay_hours}h` : `${shortDay(r.check_in)} → ${shortDay(r.check_out)}`}
                </span>
                {taken.has(r.id) ? (
                  <span className="rounded-full bg-danger-50 px-1.5 text-[11px] font-bold text-danger-600">Taken</span>
                ) : isCashInPerson(r) ? (() => {
                  const today = dateToString(new Date())
                  if (r.pay_on === today) return <span className="rounded-full bg-gold-100 px-1.5 text-[11px] font-bold text-gold-800">Pay today</span>
                  if (r.pay_on! < today) return <span className="rounded-full bg-danger-50 px-1.5 text-[11px] font-bold text-danger-600">Overdue</span>
                  return <span className="text-[11px] font-semibold text-muted">Pay {shortDay(r.pay_on!)}</span>
                })() : null}
                <span className="ml-auto pl-2 max-w-[35%] truncate text-[12px] font-bold text-gold-800">{r.guest_name.split(' ')[0]}</span>
              </button>
            ))}

            {requests.length > 0 && (
              <button type="button" onClick={() => { markSeen('request-hide'); onHide(!hidden) }}
                className="w-full min-h-11 flex items-center justify-between gap-2 rounded-lg border border-dashed border-soft bg-card px-2.5 py-2 text-left text-[12.5px] font-semibold text-main hover:border-gold-400 hover:bg-gold-100 transition-colors cursor-pointer">
                <span className="inline-flex items-center gap-2">
                  {hidden ? <Eye className="w-4 h-4 text-muted" /> : <EyeOff className="w-4 h-4 text-muted" />}
                  {hidden ? 'Show request pills on calendar' : 'Hide request pills from calendar'}
                </span>
                <span className="text-[11.5px] text-muted">{hidden ? 'Hidden' : 'Shown'}</span>
              </button>
            )}
          </div>
        </>
      )}
    </div>
  )
}
