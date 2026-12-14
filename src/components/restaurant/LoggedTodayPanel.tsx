import { useMemo, useState } from 'react'
import { Tab, TabLine } from '../../types/tab'
import { Booking, Room, Venue } from '../../types/booking'
import { slipNumber } from '../../utils/orderSlips'
import { payTowards } from '../../utils/tabs'
import { peso } from '../../utils/helpers'
import { showToast } from '../../utils/toast'
import { WritePaymentPopover } from './WritePaymentPopover'

interface LoggedTodayPanelProps {
  slips: { tab: Tab; lines: TabLine[] }[]
  bookings: Booking[]
  rooms: Room[]
  venues: Venue[]
  loading?: boolean
  onRefresh: () => void
  onOpenRoomBill: (booking: Booking) => void
  inSheet?: boolean
}

type FilterTab = 'All' | 'Room' | 'Paid' | 'Later'

function slipStats(tab: Tab, lines: TabLine[]) {
  const positiveLines = lines.filter(l => Number(l.amount || 0) >= 0)
  const negLines = lines.filter(l => Number(l.amount || 0) < 0)
  const subtotal = positiveLines.reduce((s, l) => s + Number(l.amount || 0), 0)
  const lineDiscount = negLines.reduce((s, l) => s + Math.abs(Number(l.amount || 0)), 0)
  const records = (tab.payment_records || []).filter(r => Number(r.amount || 0) > 0)
  const recordDiscount = (tab.payment_records || []).reduce((s, r) => s + Number(r.discount || 0), 0)
  const discount = Math.min(subtotal, lineDiscount + recordDiscount)
  const total = Math.max(0, Math.round((subtotal - discount) * 100) / 100)
  const paidAmount = Math.round(records.reduce((s, r) => s + Number(r.amount || 0), 0) * 100) / 100
  const balance = Math.max(0, Math.round((total - paidAmount) * 100) / 100)
  const isRoom = !!tab.booking_id
  const isPaid = !!tab.paid_at || (total > 0 && balance === 0)
  const isPartial = !isRoom && !isPaid && paidAmount > 0 && balance > 0
  return {
    positiveLines,
    negLines,
    records,
    subtotal,
    discount,
    total,
    paidAmount,
    balance,
    isRoom,
    isPaid,
    isPartial,
  }
}

const timeOf = (iso?: string) =>
  iso ? new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : ''

export function LoggedTodayPanel({
  slips,
  bookings,
  rooms,
  venues,
  loading,
  onRefresh,
  onOpenRoomBill,
  inSheet = false,
}: LoggedTodayPanelProps) {
  const [filter, setFilter] = useState<FilterTab>('All')
  const [query, setQuery] = useState('')
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [payTargetId, setPayTargetId] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  const enriched = useMemo(() => {
    return slips.map(({ tab, lines }) => {
      const stats = slipStats(tab, lines)
      const booking = tab.booking_id ? bookings.find(b => b.id === tab.booking_id) || null : null
      const unitLabel = booking
        ? (rooms.find(r => r.id === booking.room_id)?.name ||
           venues.find(v => v.id === booking.venue_id)?.name ||
           '')
        : ''
      const guestName = booking
        ? `${booking.guest_name || 'Guest'}${unitLabel ? ` · ${unitLabel}` : ''}`
        : (tab.label || tab.table_label || 'Walk-in')
      const lastPay = stats.records[stats.records.length - 1]
      const lastRef = lastPay?.reference || ''
      const lastMethod = lastPay?.method === 'Bank transfer' ? 'Bank' : (lastPay?.method || '')
      return { tab, lines, stats, booking, guestName, lastRef, lastMethod }
    })
  }, [slips, bookings, rooms, venues])

  const summary = useMemo(() => {
    let grandTotal = 0
    let roomSum = 0
    let paidSum = 0
    let laterSum = 0
    for (const item of enriched) {
      grandTotal += item.stats.total
      paidSum += item.stats.paidAmount
      if (item.stats.isRoom && !item.stats.isPaid) roomSum += item.stats.balance
      else if (!item.stats.isRoom && !item.stats.isPaid) laterSum += item.stats.balance
    }
    const base = Math.max(1, roomSum + paidSum + laterSum)
    return { grandTotal, roomSum, paidSum, laterSum, base }
  }, [enriched])

  const filtered = useMemo(() => {
    const sq = query.trim().toLowerCase()
    return enriched.filter(item => {
      if (filter === 'Room' && !(item.stats.isRoom && !item.stats.isPaid)) return false
      if (filter === 'Paid' && !item.stats.isPaid) return false
      if (filter === 'Later' && !(!item.stats.isRoom && !item.stats.isPaid)) return false
      if (sq) {
        const os = slipNumber(item.tab)
        const hay = `${item.guestName} ${os} ${item.lastRef} ${item.lines.map(l => l.description).join(' ')}`.toLowerCase()
        if (!hay.includes(sq)) return false
      }
      return true
    })
  }, [enriched, filter, query])

  const handleSettle = async (
    tab: Tab,
    lines: TabLine[],
    p: { amount: number; method: string; reference: string },
  ) => {
    setBusyId(tab.id)
    setPayTargetId(null)
    try {
      await payTowards({
        slips: [{ tab, lines }],
        amount: p.amount,
        method: p.method,
        reference: p.reference,
      })
      showToast(`Recorded ${peso(p.amount)} (${p.method})`, 'success')
      onRefresh()
    } catch {
      showToast('Could not record payment. Please try again.', 'error')
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className={inSheet ? 'bg-card' : 'bg-card border border-paper-300 rounded-xl shadow-sm overflow-hidden'}>
      <div className="px-4 pt-3.5 pb-2.5 border-b border-soft">
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-2 text-[14px] font-bold text-ink-900">
            <span>Logged today</span>
            <span className="bg-softbg border border-paper-300 rounded-full text-[11px] font-bold px-2 py-0.5 text-ink-600 font-mono">
              {enriched.length}
            </span>
          </div>
          <span className="text-[14.5px] font-extrabold font-mono text-ink-900">
            {peso(summary.grandTotal)}
          </span>
        </div>

        <div className="h-1 rounded-full bg-softbg overflow-hidden flex mb-2.5" title="Gold: Room · Emerald: Paid · Red: Later">
          <div className="bg-gold-400 transition-[width] duration-300" style={{ width: `${(summary.roomSum / summary.base) * 100}%` }} />
          <div className="bg-emerald-600 transition-[width] duration-300" style={{ width: `${(summary.paidSum / summary.base) * 100}%` }} />
          <div className="bg-danger-600 transition-[width] duration-300" style={{ width: `${(summary.laterSum / summary.base) * 100}%` }} />
        </div>

        <div className="flex items-center justify-between gap-2">
          <div className="flex gap-1">
            {(['All', 'Room', 'Paid', 'Later'] as FilterTab[]).map(f => (
              <button
                key={f}
                type="button"
                onClick={() => setFilter(f)}
                className={
                  'border-0 text-[12px] font-semibold px-2 py-1 rounded-md cursor-pointer transition-colors ' +
                  (filter === f ? 'bg-softbg text-ink-900' : 'bg-transparent text-muted hover:text-ink-900')
                }
              >
                {f}
              </button>
            ))}
          </div>
          <input
            type="text"
            placeholder="Filter..."
            value={query}
            onChange={e => setQuery(e.target.value)}
            className="border border-soft bg-page focus:bg-white focus:border-gold-500 rounded-md px-2 py-1 text-[11.5px] w-[115px] outline-none"
          />
        </div>
      </div>

      <div className={inSheet ? '' : 'max-h-[540px] overflow-y-auto'}>
        {loading && enriched.length === 0 ? (
          <div className="py-8 text-center text-[12.5px] text-muted">Loading today's slips...</div>
        ) : filtered.length === 0 ? (
          <div className="py-8 text-center text-[12.5px] text-paper-500">No matching slips today</div>
        ) : (
          filtered.map(({ tab, lines, stats, booking, guestName, lastRef, lastMethod }) => {
            const statusKind = stats.isPaid ? 'paid' : stats.isRoom ? 'room' : 'later'
            const ico = stats.isPaid ? '✓' : stats.isRoom ? '⌂' : stats.isPartial ? '◐' : '◷'
            const badgeLabel = stats.isPaid
              ? (stats.records.length > 1 ? 'Paid' : `Paid · ${lastMethod || 'Cash'}`)
              : stats.isRoom
                ? 'Room'
                : stats.isPartial
                  ? 'Partial'
                  : 'Later'
            const expanded = expandedId === tab.id
            const osNum = slipNumber(tab) || '#—'
            const discNote = (tab.payment_records || []).find(r => r.discount_note)?.discount_note || 'Discount'

            return (
              <div key={tab.id} className="border-b border-soft last:border-b-0">
                <button
                  type="button"
                  onClick={() => {
                    setExpandedId(expanded ? null : tab.id)
                    if (payTargetId && payTargetId !== tab.id) setPayTargetId(null)
                  }}
                  className="w-full px-4 py-2.5 flex items-center justify-between gap-2.5 text-left hover:bg-paper-50 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div
                      className={
                        'w-[30px] h-[30px] rounded-lg grid place-items-center text-[13px] shrink-0 ' +
                        (statusKind === 'paid'
                          ? 'bg-emerald-50 text-emerald-700'
                          : statusKind === 'room'
                            ? 'bg-gold-100 text-gold-800'
                            : 'bg-danger-50 text-danger-600')
                      }
                    >
                      {ico}
                    </div>
                    <div className="min-w-0">
                      <div className="text-[13.5px] font-bold text-ink-900 truncate">{guestName}</div>
                      <div className="flex items-center gap-1.5 mt-0.5 text-[11.5px] text-muted">
                        <span>{timeOf(tab.opened_at || tab.created_at)}</span>
                        <span
                          className={
                            'text-[10.5px] font-bold px-1.5 py-px rounded-[5px] ' +
                            (statusKind === 'paid'
                              ? 'bg-emerald-50 text-emerald-700'
                              : statusKind === 'room'
                                ? 'bg-gold-100 text-gold-800'
                                : 'bg-danger-50 text-danger-600')
                          }
                        >
                          {badgeLabel}
                        </span>
                        {lastRef && (
                          <span className="bg-softbg border border-soft px-1 rounded text-[10.5px] font-mono text-ink-600">
                            #{lastRef}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-[13.5px] font-bold font-mono text-ink-900">{peso(stats.total)}</div>
                    {stats.isPartial ? (
                      <div className="text-[11px] font-bold font-mono text-danger-600">{peso(stats.balance)} due</div>
                    ) : (
                      <div className="text-[11px] font-mono text-paper-500">{osNum}</div>
                    )}
                  </div>
                </button>

                {expanded && (
                  <div className="bg-page border-t border-dashed border-paper-300 px-4 py-2.5 text-[12px]">
                    {stats.positiveLines.map(l => (
                      <div key={l.id} className="flex justify-between py-0.5 text-ink-600">
                        <span>{Number(l.qty)}× {l.description}</span>
                        <span className="font-mono">{peso(l.amount)}</span>
                      </div>
                    ))}
                    {stats.discount > 0 && (
                      <div className="flex justify-between py-0.5 text-danger-600">
                        <span>{stats.negLines[0]?.description || discNote}</span>
                        <span className="font-mono">−{peso(stats.discount)}</span>
                      </div>
                    )}
                    <div className="flex justify-between border-t border-paper-300 mt-1 pt-1.5 font-bold text-ink-900">
                      <span>Total</span>
                      <span className="font-mono">{peso(stats.total)}</span>
                    </div>

                    {stats.records.map(r => (
                      <div key={r.id} className="flex justify-between py-0.5 text-emerald-700">
                        <span>
                          Paid · {r.method === 'Bank transfer' ? 'Bank' : r.method}
                          {r.reference ? ` #${r.reference}` : ''} ({timeOf(r.paid_at)})
                        </span>
                        <span className="font-mono">−{peso(r.amount)}</span>
                      </div>
                    ))}

                    {stats.balance > 0 && stats.paidAmount > 0 && (
                      <div className="flex justify-between pt-1 font-bold text-danger-600">
                        <span>Balance due</span>
                        <span className="font-mono">{peso(stats.balance)}</span>
                      </div>
                    )}

                    {!stats.isPaid && !stats.isRoom && (
                      <div className="relative mt-2.5 pt-2.5 border-t border-soft">
                        {payTargetId === tab.id && (
                          <WritePaymentPopover
                            due={stats.balance}
                            align="logged"
                            onClose={() => setPayTargetId(null)}
                            onSubmit={p => void handleSettle(tab, lines, p)}
                          />
                        )}
                        <button
                          type="button"
                          disabled={busyId === tab.id}
                          onClick={() => setPayTargetId(payTargetId === tab.id ? null : tab.id)}
                          className="w-full h-[34px] rounded-lg border-[1.5px] border-gold-400 bg-page hover:bg-gold-100 text-gold-800 text-[12.5px] font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          {busyId === tab.id ? 'Recording...' : `+ Add Payment (${peso(stats.balance)} due)`}
                        </button>
                      </div>
                    )}

                    {!stats.isPaid && stats.isRoom && booking && (
                      <button
                        type="button"
                        onClick={() => onOpenRoomBill(booking)}
                        className="mt-2.5 w-full rounded-[7px] border border-gold-400 bg-gold-100 hover:bg-gold-300 text-gold-800 text-[12px] font-bold py-1.5 px-2.5 flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <span>Settle at Front Desk →</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}
