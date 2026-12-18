import { useMemo, useState } from 'react'
import {
  ArrowRightToLine,
  Banknote,
  BedDouble,
  Check,
  ChevronDown,
  Clock,
  Minus,
  Pencil,
  Printer,
  ReceiptText,
  Trash2,
  Undo2,
  UtensilsCrossed,
} from 'lucide-react'
import { Booking, PaymentRecord, Room, Venue } from '../../types/booking'
import { Tab, TabEvent, TabLine } from '../../types/tab'
import { slipStats, UnifiedSlip } from '../../utils/slipHistory'
import { slipNumber } from '../../utils/orderSlips'
import { payTowards, voidOrderSlip } from '../../utils/tabs'
import { paymentMethodLabel } from '../../utils/paymentMethod'
import { dateToString, peso } from '../../utils/helpers'
import { showToast } from '../../utils/toast'
import { askConfirm } from '../../utils/confirm'
import { resettleWith } from '../../utils/billPayment'
import { changedRows } from '../../utils/bookingBalance'
import { useDashboardData } from '../DashboardContext'
import { guestPlace } from './served'
import { WritePaymentPopover } from './WritePaymentPopover'
import { RoomSlipFix } from './RoomSlipFix'
import { TabBillModal } from './TabBillModal'
import { TabReceiptModal } from './TabReceiptModal'

export type LedgerScope = 'today' | 'unpaid' | 'all'
export type LedgerStatusFilter = 'all' | 'room' | 'paid' | 'later'

interface UnifiedOrdersLedgerProps {
  slips: UnifiedSlip[]
  bookings: Booking[]
  allBookings: Booking[]
  rooms: Room[]
  venues: Venue[]
  loading?: boolean
  failed?: boolean
  scope: LedgerScope
  onScopeChange: (s: LedgerScope) => void
  statusFilter: LedgerStatusFilter
  onStatusFilterChange: (f: LedgerStatusFilter) => void
  onLoadEarlier: () => void
  onRefresh: () => void
  onOpenRoomBill: (booking: Booking) => void
  hideTopSummary?: boolean
  stackDetail?: boolean
  inSheet?: boolean
}

const EVENT_ICON: Record<TabEvent['kind'], typeof Check> = {
  order: ReceiptText,
  served: Check,
  removed: Minus,
  desk: ArrowRightToLine,
  room: BedDouble,
  back: Undo2,
}

const timeOf = (iso?: string) =>
  iso ? new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : ''

const whenPaid = (iso: string, slipAt: string) =>
  dateToString(new Date(iso)) === dateToString(new Date(slipAt))
    ? timeOf(iso)
    : new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + '\n' + timeOf(iso)

const dishesStr = (items: TabEvent['items']) =>
  (items || []).map(i => (Number(i.qty) > 1 ? `${i.name} ×${Number(i.qty)}` : i.name)).join(', ')

export function UnifiedOrdersLedger({
  slips,
  bookings,
  allBookings,
  rooms,
  venues,
  loading,
  failed,
  scope,
  onScopeChange,
  statusFilter,
  onStatusFilterChange,
  onLoadEarlier,
  onRefresh,
  onOpenRoomBill,
  hideTopSummary = false,
  stackDetail = false,
  inSheet = false,
}: UnifiedOrdersLedgerProps) {
  const { updateBooking } = useDashboardData()
  const [query, setQuery] = useState('')
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [fixingId, setFixingId] = useState<string | null>(null)
  const [payTargetId, setPayTargetId] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [bill, setBill] = useState<{ tab: Tab; lines: TabLine[] } | null>(null)
  const [receipt, setReceipt] = useState<{ tab: Tab; lines: TabLine[]; record: PaymentRecord } | null>(null)

  const today = dateToString(new Date())
  const yesterdayDate = new Date()
  yesterdayDate.setDate(yesterdayDate.getDate() - 1)
  const yesterday = dateToString(yesterdayDate)

  const dayName = (day: string) => {
    const long = new Date(day + 'T00:00').toLocaleDateString('en-US', {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
    })
    return day === today ? `Today · ${long}` : day === yesterday ? `Yesterday · ${long}` : long
  }

  const enriched = useMemo(() => {
    return slips.map(s => {
      const stats = slipStats(s.tab, s.lines)
      const booking = s.tab.booking_id
        ? allBookings.find(b => b.id === s.tab.booking_id) || bookings.find(b => b.id === s.tab.booking_id) || null
        : null
      const roomLabel = booking ? guestPlace(booking, rooms, venues) : ''
      const place = booking
        ? `${roomLabel}${booking.guest_name ? ` · ${booking.guest_name}` : ''}`
        : (s.tab.label || s.tab.table_label || 'Walk-in')
      const day = dateToString(new Date(s.at))
      const lastPay = stats.records[stats.records.length - 1]
      const lastMethod = lastPay ? paymentMethodLabel(lastPay.method || '') : ''
      const lastReceiptRecord = [...stats.records].reverse().find(r => !!r.receipt_number) || null
      return { slip: s, stats, booking, roomLabel, place, day, lastPay, lastMethod, lastReceiptRecord }
    })
  }, [slips, allBookings, bookings, rooms, venues])

  const unpaidCount = useMemo(
    () => enriched.filter(e => !e.stats.isRoom && !e.stats.isPaid).length,
    [enriched],
  )

  const scopedList = useMemo(() => {
    const q = query.trim().toLowerCase()
    return enriched.filter(item => {
      if (scope === 'today' && item.day !== today) return false
      if (scope === 'unpaid' && (item.stats.isRoom || item.stats.isPaid)) return false

      if (scope !== 'unpaid' && statusFilter !== 'all') {
        if (statusFilter === 'room' && !(item.stats.isRoom && !item.stats.isPaid)) return false
        if (statusFilter === 'paid' && !item.stats.isPaid) return false
        if (statusFilter === 'later' && (item.stats.isRoom || item.stats.isPaid)) return false
      }

      if (q) {
        const os = slipNumber(item.slip.tab)
        const hay = [
          os,
          String(item.slip.tab.os_number || ''),
          item.place,
          item.slip.tab.table_label || '',
          item.slip.tab.label || '',
          ...item.slip.lines.map(l => l.description),
        ]
          .join(' ')
          .toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [enriched, scope, statusFilter, query, today])

  const summary = useMemo(() => {
    let grandTotal = 0
    let roomSum = 0
    let paidSum = 0
    let laterSum = 0
    for (const item of scopedList) {
      grandTotal += item.stats.total
      paidSum += item.stats.paidAmount
      if (item.stats.isRoom && !item.stats.isPaid) roomSum += item.stats.balance
      else if (!item.stats.isRoom && !item.stats.isPaid) laterSum += item.stats.balance
    }
    const base = Math.max(1, roomSum + paidSum + laterSum)
    return { grandTotal, roomSum, paidSum, laterSum, base }
  }, [scopedList])

  const groupedByDay = useMemo(() => {
    if (scope !== 'all') return null
    const map = new Map<string, typeof scopedList>()
    for (const item of scopedList) {
      map.set(item.day, [...(map.get(item.day) || []), item])
    }
    return [...map.entries()]
  }, [scopedList, scope])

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

  const handleVoid = async (item: (typeof enriched)[number]) => {
    const { slip, stats, booking, place } = item
    const { tab, lines } = slip
    const osNum = slipNumber(tab) || 'this slip'
    const message = stats.isPaid
      ? `This removes ${place}'s paid slip (${peso(stats.total)}), clears its payment from Today's money, and returns the dishes to stock.`
      : stats.isRoom
        ? `This removes ${place}'s slip (${peso(stats.total)}), updates the room's bill, and returns the dishes to stock.`
        : `This removes ${place}'s unpaid slip (${peso(stats.total)}) and returns the dishes to stock.`

    const ok = await askConfirm({
      title: `Delete ${osNum}?`,
      message,
      confirmLabel: 'Delete slip',
      tone: 'danger',
    })
    if (!ok) return

    setBusyId(tab.id)
    setPayTargetId(null)
    try {
      const res = await voidOrderSlip(tab, lines)
      if (tab.booking_id && booking) {
        try {
          const rows = await resettleWith(booking, {}, bookings, { rooms, venues })
          for (const b of rows) {
            if (b.id !== booking.id || changedRows([booking], [b]).length > 0) await updateBooking(b)
          }
        } catch {
          showToast('Slip deleted, but room bill could not be refreshed automatically.', 'error')
        }
      }
      setExpandedId(null)
      setFixingId(null)
      showToast(
        res.stockProblem
          ? 'Slip deleted, but stock did not return. Check Stock room.'
          : `Deleted ${osNum} — stock returned`,
        res.stockProblem ? 'error' : 'success',
      )
      onRefresh()
    } catch {
      showToast('Could not delete slip. Please try again.', 'error')
    } finally {
      setBusyId(null)
    }
  }

  const stepWord = (e: TabEvent, roomLabel: string) =>
    e.kind === 'order'
      ? 'Logged'
      : e.kind === 'removed'
        ? 'Taken off'
        : e.kind === 'room'
          ? `Charged to ${roomLabel || 'Room'}`
          : 'Updated'

  const renderRow = (item: (typeof enriched)[number]) => {
    const { slip, stats, booking, roomLabel, place, lastMethod, lastReceiptRecord } = item
    const { tab, lines, steps, at } = slip
    const isOpen = expandedId === tab.id
    const isFixing = fixingId === tab.id
    const osNum = slipNumber(tab) || '#—'
    const discNote = (tab.payment_records || []).find(r => r.discount_note)?.discount_note || 'Discount'

    const statusKind = stats.isPaid
      ? 'paid'
      : stats.isRoom
        ? 'room'
        : stats.isPartial
          ? 'partial'
          : 'later'

    const badgeClasses =
      statusKind === 'paid'
        ? 'bg-emerald-50 text-emerald-700'
        : statusKind === 'room'
          ? 'bg-gold-100 text-gold-800'
          : statusKind === 'partial'
            ? 'bg-amber-100 text-amber-800'
            : 'bg-danger-50 text-danger-600'

    const pillLabel =
      statusKind === 'paid'
        ? (stats.records.length > 1 ? 'Paid' : `Paid · ${lastMethod || 'Cash'}`)
        : statusKind === 'room'
          ? 'Room'
          : statusKind === 'partial'
            ? 'Partial'
            : 'Pay Later'

    const dishSummary = stats.positiveLines.length
      ? stats.positiveLines.map(l => (Number(l.qty) > 1 ? `${l.description} ×${Number(l.qty)}` : l.description)).join(', ')
      : 'Nothing on it'

    // Combine tab_events (excluding legacy kitchen/front-desk steps) and paid payment_records chronologically, latest first
    const timeline = isOpen
      ? [
          ...stats.records.map(r => ({ kind: 'paid' as const, at: r.paid_at || at, r })),
          ...[...steps]
            .filter(e => e.kind !== 'served' && e.kind !== 'desk' && e.kind !== 'back')
            .reverse()
            .map(e => ({ kind: 'event' as const, at: e.at, e })),
        ].sort((a, b) => b.at.localeCompare(a.at))
      : []

    return (
      <div key={tab.id} className="border-t border-soft first:border-t-0">
        <button
          type="button"
          aria-expanded={isOpen}
          onClick={() => {
            setExpandedId(isOpen ? null : tab.id)
            setFixingId(null)
            if (payTargetId && payTargetId !== tab.id) setPayTargetId(null)
          }}
          className={
            'w-full px-4 sm:px-[18px] py-3.5 min-h-[68px] flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ' +
            (isOpen ? 'bg-page' : 'hover:bg-page')
          }
        >
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <span className={'w-9 h-9 rounded-[10px] grid place-items-center shrink-0 ' + badgeClasses}>
              {statusKind === 'room' ? (
                <BedDouble className="w-[17px] h-[17px]" strokeWidth={2.2} />
              ) : statusKind === 'paid' ? (
                <Check className="w-[17px] h-[17px]" strokeWidth={2.5} />
              ) : (
                <Clock className="w-[17px] h-[17px]" strokeWidth={2.2} />
              )}
            </span>

            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-2 min-w-0">
                <span className="text-[15px] font-bold text-ink-900 truncate">{place}</span>
                <span className="font-mono text-[12px] text-muted shrink-0">{osNum}</span>
              </div>
              <div className="flex items-center gap-1.5 mt-0.5 text-[13px] text-muted min-w-0">
                <span className="truncate text-ink-600 font-medium">{dishSummary}</span>
                <span className="shrink-0">·</span>
                <span className="font-mono text-[12px] text-muted shrink-0">
                  {timeOf(tab.opened_at || at)}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
            {!inSheet && (
              <span className={'hidden sm:inline-flex items-center px-2.5 py-1 rounded-full text-[11.5px] font-bold whitespace-nowrap ' + badgeClasses}>
                {pillLabel}
              </span>
            )}
            <div className="text-right min-w-[72px]">
              <div className="font-display text-[15.5px] font-bold text-ink-900 tabular-nums">
                {peso(stats.total)}
              </div>
              {!stats.isRoom && !stats.isPaid && stats.balance > 0 && (
                <div className="font-mono text-[11.5px] font-bold text-danger-600 mt-0.5">
                  {peso(stats.balance)} due
                </div>
              )}
            </div>
            <ChevronDown
              className={
                'w-4 h-4 text-muted transition-transform duration-150 shrink-0 ' +
                (isOpen ? 'rotate-180 text-ink-900' : '')
              }
            />
          </div>
        </button>

        {isOpen && (
          <div className="bg-page border-t border-dashed border-paper-300 px-4 sm:px-[18px] py-3.5 space-y-3">
            {/* Contextual Action Bar */}
            <div className="flex items-center justify-between gap-2.5 flex-wrap">
              <div className="flex items-center gap-2 flex-wrap">
                {!stats.isPaid && (
                  <button
                    type="button"
                    onClick={() => setFixingId(isFixing ? null : tab.id)}
                    className={
                      'inline-flex items-center gap-1.5 h-10 px-3.5 rounded-full border-[1.5px] text-[13px] font-bold cursor-pointer transition-colors ' +
                      (isFixing
                        ? 'border-ink-900 bg-ink-900 text-white'
                        : 'border-dashed border-gold-400 bg-card text-gold-800 hover:bg-gold-100')
                    }
                  >
                    {isFixing ? (
                      <>
                        <Check className="w-3.5 h-3.5" /> Done
                      </>
                    ) : (
                      <>
                        <Pencil className="w-3.5 h-3.5" /> Fix the order
                      </>
                    )}
                  </button>
                )}

                {stats.isRoom && !stats.isPaid && booking && (
                  <button
                    type="button"
                    onClick={() => onOpenRoomBill(booking)}
                    className="inline-flex items-center gap-1.5 h-10 px-3.5 rounded-full border border-gold-400 bg-gold-100 hover:bg-gold-300 text-gold-800 text-[13px] font-bold cursor-pointer transition-colors"
                  >
                    Settle at Front Desk →
                  </button>
                )}

                {!stats.isRoom && !stats.isPaid && !stats.isPartial && stats.total > 0 && (
                  <button
                    type="button"
                    onClick={() => setBill({ tab, lines })}
                    className="inline-flex items-center gap-1.5 min-h-[44px] px-4 rounded-full border-[1.5px] border-ink-900 bg-ink-900 hover:bg-ink-700 text-white text-[13px] font-bold cursor-pointer transition-colors"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Print bill</span>
                  </button>
                )}

                {!stats.isRoom && !stats.isPaid && (
                  <div className="relative">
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
                      className="inline-flex items-center gap-1.5 h-10 px-4 rounded-full bg-emerald-700 hover:bg-emerald-600 text-white text-[13px] font-bold cursor-pointer disabled:opacity-50 transition-colors"
                    >
                      {busyId === tab.id ? 'Recording...' : `+ Add Payment (${peso(stats.balance)} due)`}
                    </button>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                {lastReceiptRecord && (
                  <button
                    type="button"
                    onClick={() => setReceipt({ tab, lines, record: lastReceiptRecord })}
                    className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full border border-paper-300 bg-card hover:border-gold-400 text-ink-900 hover:text-gold-800 text-[12.5px] font-bold cursor-pointer transition-colors"
                  >
                    View receipt {lastReceiptRecord.receipt_number} ↗
                  </button>
                )}
                <button
                  type="button"
                  disabled={busyId === tab.id}
                  onClick={() => void handleVoid(item)}
                  className="inline-flex items-center gap-1.5 h-10 px-3.5 rounded-full border border-danger-200 bg-card hover:bg-danger-50 text-danger-600 text-[12.5px] font-bold cursor-pointer disabled:opacity-50 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{busyId === tab.id ? 'Deleting...' : 'Delete slip'}</span>
                </button>
              </div>
            </div>

            {/* Inline RoomSlipFix */}
            {isFixing && (
              <div className="max-w-[560px] rounded-2xl border border-soft bg-card px-3.5 pb-3 pt-1.5 shadow-sm">
                <RoomSlipFix key={tab.id} tab={tab} lines={lines} onSaved={() => onRefresh()} />
              </div>
            )}

            {/* Two-Column Detail Cards */}
            <div
              className={
                'grid gap-3 ' +
                (stackDetail || inSheet ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-[1fr_1.15fr]')
              }
            >
              {/* Left: What they ordered */}
              <div className="bg-card border border-soft rounded-xl px-3.5 py-3">
                <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-muted mb-2">
                  What they ordered
                </div>
                {stats.positiveLines.length === 0 ? (
                  <div className="text-[12.5px] text-muted">Nothing on this slip.</div>
                ) : (
                  stats.positiveLines.map(l => (
                    <div key={l.id} className="flex items-center justify-between text-[13px] py-1 text-ink-900">
                      <span>
                        <b className="font-bold">{Number(l.qty)}×</b> {l.description}
                      </span>
                      <span className="font-mono text-ink-600">{peso(l.amount)}</span>
                    </div>
                  ))
                )}
                {stats.discount > 0 && (
                  <div className="flex items-center justify-between text-[12.5px] py-1 text-danger-600">
                    <span>{stats.negLines[0]?.description || discNote}</span>
                    <span className="font-mono">−{peso(stats.discount)}</span>
                  </div>
                )}
                <div className="flex items-center justify-between border-t border-soft mt-1.5 pt-2 font-bold text-[14px] text-ink-900">
                  <span>Total</span>
                  <span className="font-display tabular-nums">{peso(stats.total)}</span>
                </div>
                {!stats.isRoom && stats.balance > 0 && stats.paidAmount > 0 && (
                  <div className="flex items-center justify-between text-[12.5px] font-bold text-danger-600 pt-1">
                    <span>Balance due</span>
                    <span className="font-mono">{peso(stats.balance)}</span>
                  </div>
                )}
              </div>

              {/* Right: Order history (chronological steps, latest first) */}
              <div className="bg-card border border-soft rounded-xl px-3.5 py-3">
                <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-muted mb-2">
                  Order history
                </div>
                {timeline.length === 0 ? (
                  <div className="text-[12.5px] text-muted">No recorded activity yet.</div>
                ) : (
                  <ol className="grid">
                    {timeline.map((entry, idx) => {
                      const hasLine = idx < timeline.length - 1
                      if (entry.kind === 'paid') {
                        const r = entry.r
                        return (
                          <li
                            key={`paid-${r.id}`}
                            className="grid grid-cols-[64px_20px_minmax(0,1fr)_auto] gap-2 items-start py-1.5 text-[13px] leading-[1.3]"
                          >
                            <span className="font-mono text-[11.5px] text-muted whitespace-pre-line pt-0.5 tabular-nums">
                              {whenPaid(r.paid_at || at, at)}
                            </span>
                            <span className="relative w-5 h-5 grid place-items-center text-ink-900">
                              <Banknote className="w-[15px] h-[15px]" strokeWidth={2.3} />
                              {hasLine && (
                                <span
                                  aria-hidden="true"
                                  className="absolute left-1/2 -translate-x-1/2 top-[21px] w-[1.5px] h-3.5 bg-softbg"
                                />
                              )}
                            </span>
                            <span className="min-w-0 text-ink-900">
                              <b className="font-bold">Paid</b>
                              <span className="text-muted"> {paymentMethodLabel(r.method || '')}</span>
                              {r.reference ? <span className="text-muted"> #{r.reference}</span> : null}
                              {r.receipt_number && (
                                <>
                                  <span className="text-muted"> · </span>
                                  <button
                                    type="button"
                                    onClick={() => setReceipt({ tab, lines, record: r })}
                                    className="font-mono text-[12px] font-bold text-ink-900 underline decoration-dotted decoration-ink-900/45 underline-offset-[3px] hover:text-gold-800 hover:decoration-solid cursor-pointer"
                                  >
                                    {r.receipt_number}
                                  </button>
                                </>
                              )}
                            </span>
                            <span className="font-mono text-[12.5px] font-semibold text-ink-600 text-right tabular-nums">
                              {peso(Number(r.amount || 0))}
                            </span>
                          </li>
                        )
                      }

                      const e = entry.e
                      const Icon = EVENT_ICON[e.kind]
                      const showAmt = e.kind !== 'served' && e.kind !== 'back' && Number(e.amount || 0) !== 0
                      return (
                        <li
                          key={e.id}
                          className="grid grid-cols-[64px_20px_minmax(0,1fr)_auto] gap-2 items-start py-1.5 text-[13px] leading-[1.3]"
                        >
                          <span className="font-mono text-[11.5px] text-muted pt-0.5 tabular-nums">
                            {timeOf(e.at)}
                          </span>
                          <span className="relative w-5 h-5 grid place-items-center text-ink-900">
                            <Icon className="w-[15px] h-[15px]" strokeWidth={2.4} />
                            {hasLine && (
                              <span
                                aria-hidden="true"
                                className="absolute left-1/2 -translate-x-1/2 top-[21px] w-[1.5px] h-3.5 bg-softbg"
                              />
                            )}
                          </span>
                          <span className="min-w-0 text-ink-900">
                            <b className="font-bold">{stepWord(e, roomLabel)}</b>
                            {e.items.length > 0 && (
                              <span className={'text-muted ' + (e.kind === 'removed' ? 'line-through' : '')}>
                                {' '}
                                {dishesStr(e.items)}
                              </span>
                            )}
                          </span>
                          <span className="font-mono text-[12.5px] font-semibold text-ink-600 text-right tabular-nums">
                            {showAmt ? peso(Math.abs(Number(e.amount || 0))) : ''}
                          </span>
                        </li>
                      )
                    })}
                  </ol>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    )
  }

  return (
    <div
      className={
        inSheet
          ? 'bg-card'
          : 'bg-card border border-paper-300 rounded-xl shadow-sm overflow-hidden'
      }
    >
      {/* Header */}
      <div className="bg-page border-b border-soft px-4 sm:px-[18px] py-3 flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="inline-flex bg-softbg border border-paper-300 rounded-[10px] p-0.5 gap-0.5">
            <button
              type="button"
              onClick={() => onScopeChange('today')}
              className={
                'min-h-[34px] px-3.5 py-1.5 rounded-[7px] text-[13px] cursor-pointer transition-all ' +
                (scope === 'today'
                  ? 'bg-card text-ink-900 font-bold shadow-sm'
                  : 'text-muted hover:text-ink-900 font-semibold')
              }
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => {
                onStatusFilterChange('all')
                onScopeChange('unpaid')
              }}
              className={
                'min-h-[34px] px-3.5 py-1.5 rounded-[7px] text-[13px] inline-flex items-center gap-1.5 cursor-pointer transition-all ' +
                (scope === 'unpaid'
                  ? 'bg-card text-ink-900 font-bold shadow-sm'
                  : 'text-muted hover:text-ink-900 font-semibold')
              }
            >
              <span>Unpaid</span>
              {unpaidCount > 0 && (
                <span className="bg-danger-50 text-danger-600 border border-danger-200 text-[11px] font-bold px-1.5 py-px rounded-full">
                  {unpaidCount}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => onScopeChange('all')}
              className={
                'min-h-[34px] px-3.5 py-1.5 rounded-[7px] text-[13px] cursor-pointer transition-all ' +
                (scope === 'all'
                  ? 'bg-card text-ink-900 font-bold shadow-sm'
                  : 'text-muted hover:text-ink-900 font-semibold')
              }
            >
              History
            </button>
          </div>

          {hideTopSummary ? (
            <input
              type="search"
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Search OS#, name, room or dish..."
              aria-label="Search slips"
              className="h-[38px] w-full sm:w-[280px] bg-card border border-paper-300 focus:border-gold-400 rounded-[9px] px-3 text-[13px] text-ink-900 outline-none"
            />
          ) : (
            <div className="flex items-baseline gap-2.5">
              <span className="text-[12.5px] font-semibold text-muted">
                {scopedList.length} slip{scopedList.length === 1 ? '' : 's'}
              </span>
              <span className="font-display text-[18px] font-bold text-ink-900 tabular-nums">
                {peso(summary.grandTotal)}
              </span>
            </div>
          )}
        </div>

        {scope !== 'unpaid' && (
          <div
            className="h-1 rounded-full bg-softbg overflow-hidden flex gap-0.5"
            title="Gold: Room · Emerald: Paid · Red: Later"
          >
            <div
              className="bg-gold-400 transition-[width] duration-300"
              style={{ width: `${(summary.roomSum / summary.base) * 100}%` }}
            />
            <div
              className="bg-emerald-700 transition-[width] duration-300"
              style={{ width: `${(summary.paidSum / summary.base) * 100}%` }}
            />
            <div
              className="bg-danger-600 transition-[width] duration-300"
              style={{ width: `${(summary.laterSum / summary.base) * 100}%` }}
            />
          </div>
        )}

        {(scope !== 'unpaid' || !hideTopSummary) && (
          <div className="flex items-center justify-between gap-2.5 flex-wrap">
            {scope !== 'unpaid' ? (
              <div className="flex items-center gap-1">
                {(['all', 'room', 'paid', 'later'] as LedgerStatusFilter[]).map(f => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => onStatusFilterChange(f)}
                    className={
                      'min-h-[34px] px-3 py-1 rounded-lg text-[12.5px] cursor-pointer transition-colors ' +
                      (statusFilter === f
                        ? 'bg-ink-900 text-white font-bold'
                        : 'bg-transparent text-muted hover:bg-softbg hover:text-ink-900 font-semibold')
                    }
                  >
                    {f === 'all' ? 'All' : f === 'room' ? 'Room' : f === 'paid' ? 'Paid' : 'Later'}
                  </button>
                ))}
              </div>
            ) : (
              <div />
            )}

            {!hideTopSummary && (
              <input
                type="search"
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder="Search OS#, name, room or dish..."
                aria-label="Search slips"
                className="h-[38px] w-full sm:w-[260px] bg-card border border-paper-300 focus:border-gold-400 rounded-[9px] px-3 text-[13px] text-ink-900 outline-none"
              />
            )}
          </div>
        )}
      </div>

      {/* Body */}
      <div>
        {failed && slips.length === 0 ? (
          <div className="py-12 text-center text-[13px] text-muted">
            Could not load slips. It will try again when something changes.
          </div>
        ) : loading && slips.length === 0 ? (
          <div className="py-12 text-center text-[13px] text-muted">Loading slips...</div>
        ) : scopedList.length === 0 ? (
          <div className="py-12 grid justify-items-center gap-2 text-[13.5px] text-muted">
            <UtensilsCrossed className="w-10 h-10 text-paper-400" strokeWidth={1.3} />
            <span>
              {query.trim()
                ? 'Nothing matches.'
                : scope === 'unpaid'
                  ? 'No unpaid tabs right now.'
                  : scope === 'today'
                    ? 'No slips logged today yet.'
                    : 'No orders yet.'}
            </span>
          </div>
        ) : groupedByDay ? (
          groupedByDay.map(([day, list]) => (
            <div key={day}>
              <div className="bg-page border-y border-soft first:border-t-0 px-4 sm:px-[18px] py-2.5 flex items-baseline justify-between text-[13px]">
                <b className="font-bold text-ink-900">{dayName(day)}</b>
                <span className="text-[12.5px] text-muted tabular-nums">
                  {list.length} slip{list.length === 1 ? '' : 's'} ·{' '}
                  <b className="text-ink-900">
                    {peso(list.reduce((sum, x) => sum + x.stats.total, 0))}
                  </b>
                </span>
              </div>
              {list.map(renderRow)}
            </div>
          ))
        ) : (
          scopedList.map(renderRow)
        )}
      </div>

      {/* Footer for History scope */}
      {scope === 'all' && !loading && (
        <div className="px-4 py-3 bg-page border-t border-soft flex justify-center">
          <button
            type="button"
            onClick={onLoadEarlier}
            className="h-10 px-4 rounded-[10px] border border-paper-300 bg-card hover:border-ink-900 text-[13px] font-semibold text-ink-900 cursor-pointer transition-colors"
          >
            Show earlier days
          </button>
        </div>
      )}

      {bill && (
        <TabBillModal
          tab={bill.tab}
          lines={bill.lines}
          onClose={() => setBill(null)}
        />
      )}

      {receipt && (
        <TabReceiptModal
          tab={receipt.tab}
          lines={receipt.lines}
          record={receipt.record}
          onClose={() => setReceipt(null)}
        />
      )}
    </div>
  )
}
