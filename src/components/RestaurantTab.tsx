import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useDashboardData } from './DashboardContext'
import { Booking, AppliedDiscount } from '../types/booking'
import { MenuItem, getMenu } from '../utils/restaurantMenu'
import { readPayLaterNames, savePaperSlip } from '../utils/tabs'
import { getUnifiedSlips, slipStats, UnifiedSlip } from '../utils/slipHistory'
import { discountLabel, discountOffs } from '../utils/discounts'
import { groupOf } from '../utils/bookingGroup'
import { stayStage } from '../utils/stayStage'
import { resettleWith } from '../utils/billPayment'
import { changedRows } from '../utils/bookingBalance'
import { useRealtimeTabs } from '../hooks/useRealtimeTabs'
import { dateToString, peso, randomUUID } from '../utils/helpers'
import { showToast } from '../utils/toast'
import { WorkingBill } from './calendar/WorkingBill'
import { WritePaymentPopover } from './restaurant/WritePaymentPopover'
import {
  LedgerScope,
  LedgerStatusFilter,
  UnifiedOrdersLedger,
} from './restaurant/UnifiedOrdersLedger'

interface DraftLine {
  key: string
  item?: MenuItem
  name: string
  price: number
  qty: number
}

interface DraftPayment {
  id: string
  amount: number
  method: string
  reference: string
}

const QUICK_STORAGE_KEY = 'daweez_restaurant_quick_ids'
const DEFAULT_QUICK_NAMES = [
  'sizzling sisig',
  'lechon kawali',
  'cup rice',
  'coke / royal / sprite',
  'bottled water 500ml',
  'san mig light',
]

const shortChipName = (name: string): string => {
  const low = name.toLowerCase()
  if (low === 'sizzling sisig') return 'Sisig'
  if (low === 'lechon kawali') return 'Lechon'
  if (low.startsWith('coke / royal')) return 'Soda'
  if (low.startsWith('bottled water')) return 'Water'
  if (low === 'san mig light') return 'San Mig'
  return name
}

function parseDish(text: string): { qty: number; query: string } {
  const m = text.match(/^\s*(\d+)\s*x?\s*(.*)$/i)
  return { qty: m ? Math.max(1, Number(m[1])) : 1, query: (m ? m[2] : text).trim() }
}

const todayIso = () => dateToString(new Date())

export function RestaurantTab() {
  const { bookings, allBookings, rooms, venues, updateBooking } = useDashboardData()

  const [menu, setMenu] = useState<MenuItem[]>([])
  const [slips, setSlips] = useState<UnifiedSlip[]>([])
  const [days, setDays] = useState(14)
  const [loadingSlips, setLoadingSlips] = useState(true)
  const [failedSlips, setFailedSlips] = useState(false)
  const [owingNames, setOwingNames] = useState<{ name: string; owed: number }[]>([])

  // Option B layout & filter state
  const [slipOpen, setSlipOpen] = useState(false)
  const [scope, setScope] = useState<LedgerScope>('today')
  const [statusFilter, setStatusFilter] = useState<LedgerStatusFilter>('all')

  // Paper slip draft state
  const [day, setDay] = useState(todayIso)
  const [mode, setMode] = useState<'walkin' | 'room'>('walkin')
  const [guestName, setGuestName] = useState('')
  const [laterOpen, setLaterOpen] = useState(false)
  const [laterActiveIdx, setLaterActiveIdx] = useState(0)
  const [selectedBookingId, setSelectedBookingId] = useState('')
  const [roomQuery, setRoomQuery] = useState('')
  const [roomDropOpen, setRoomDropOpen] = useState(false)
  const [roomActiveIdx, setRoomActiveIdx] = useState(0)
  const [lines, setLines] = useState<DraftLine[]>([])
  const [dishQuery, setDishQuery] = useState('')
  const [dishActiveIdx, setDishActiveIdx] = useState(0)
  const [saving, setSaving] = useState(false)

  // Discounts
  const [discounts, setDiscounts] = useState<AppliedDiscount[]>([])
  const [discOpen, setDiscOpen] = useState(false)
  const [discType, setDiscType] = useState<'percent' | 'flat'>('percent')
  const [discVal, setDiscVal] = useState('')
  const [discNote, setDiscNote] = useState('')

  // Payments (Billing Statement WritePayment pattern)
  const [draftPayments, setDraftPayments] = useState<DraftPayment[]>([])
  const [payPopOpen, setPayPopOpen] = useState(false)

  // Customizable Quick-Add chips
  const [quickIds, setQuickIds] = useState<string[] | null>(() => {
    try {
      const raw = localStorage.getItem(QUICK_STORAGE_KEY)
      if (raw) {
        const parsed = JSON.parse(raw)
        if (Array.isArray(parsed)) return parsed
      }
    } catch {
      // ignore storage errors
    }
    return null
  })
  const [quickEditOpen, setQuickEditOpen] = useState(false)
  const [quickEditFilter, setQuickEditFilter] = useState('')

  // Phone slide-up bottom sheet & Room Front Desk Billing Statement
  const [phoneSheetOpen, setPhoneSheetOpen] = useState(false)
  const [roomBillBooking, setRoomBillBooking] = useState<Booking | null>(null)

  const dayRef = useRef<HTMLInputElement>(null)
  const dishInputRef = useRef<HTMLInputElement>(null)

  const refreshSlips = useCallback(() => {
    const since = new Date()
    since.setHours(0, 0, 0, 0)
    since.setDate(since.getDate() - (days - 1))
    void Promise.all([getUnifiedSlips(since), readPayLaterNames()])
      .then(([list, names]) => {
        setSlips(list)
        setFailedSlips(false)
        setOwingNames(names)
      })
      .catch(err => {
        console.error('Could not load restaurant slips:', err)
        setFailedSlips(true)
      })
      .finally(() => setLoadingSlips(false))
  }, [days])

  useEffect(() => {
    let alive = true
    void getMenu()
      .then(cats => {
        if (!alive) return
        const flat = cats.flatMap(c => c.items)
        setMenu(flat)
        setQuickIds(prev => {
          if (prev !== null) return prev
          const defaults = DEFAULT_QUICK_NAMES
            .map(n => flat.find(m => m.name.toLowerCase() === n)?.id)
            .filter((id): id is string => !!id)
          return defaults.length > 0 ? defaults : flat.slice(0, 6).map(m => m.id)
        })
      })
      .catch(() => {})
    return () => { alive = false }
  }, [])

  useEffect(() => {
    refreshSlips()
  }, [refreshSlips])

  useRealtimeTabs(refreshSlips, false)

  // Active stays for Room mode
  const activeStays = useMemo(() => {
    const t = todayIso()
    const seen = new Set<string>()
    const out: { booking: Booking; label: string; unitName: string }[] = []
    for (const b of [...bookings].sort((a, z) => a.check_in.localeCompare(z.check_in))) {
      if (b.status === 'blocked' || b.status === 'cancelled' || !b.guest_name?.trim() || stayStage(b, t) === 'after') continue
      const first = groupOf(b, bookings)[0] || b
      if (seen.has(first.id)) continue
      seen.add(first.id)
      const unitName =
        rooms.find(r => r.id === first.room_id)?.name ||
        venues.find(v => v.id === first.venue_id)?.name ||
        'Room'
      out.push({ booking: first, label: `${unitName} · ${first.guest_name}`, unitName })
    }
    return out
  }, [bookings, rooms, venues])

  const selectedStay = activeStays.find(s => s.booking.id === selectedBookingId) || null
  const roomHits = useMemo(() => {
    const q = roomQuery.trim().toLowerCase()
    if (!q) return activeStays
    return activeStays.filter(s => s.label.toLowerCase().includes(q))
  }, [activeStays, roomQuery])

  // Totals & discounts
  const subtotal = useMemo(() => lines.reduce((s, l) => s + l.price * l.qty, 0), [lines])
  const offs = useMemo(() => discountOffs(discounts, subtotal), [discounts, subtotal])
  const totalDiscount = useMemo(() => offs.reduce((s, v) => s + v, 0), [offs])
  const total = Math.max(0, subtotal - totalDiscount)
  const paidSum = useMemo(() => draftPayments.reduce((s, p) => s + p.amount, 0), [draftPayments])
  const due = Math.max(0, total - paidSum)
  const canAddPayment = mode === 'walkin' && due > 0 && lines.length > 0

  // Quick-add items
  const quickItems = useMemo(
    () => (quickIds || []).map(id => menu.find(m => m.id === id)).filter((m): m is MenuItem => !!m),
    [quickIds, menu],
  )

  const toggleQuickItem = (id: string) => {
    setQuickIds(prev => {
      const list = prev || []
      const next = list.includes(id) ? list.filter(x => x !== id) : [...list, id]
      try { localStorage.setItem(QUICK_STORAGE_KEY, JSON.stringify(next)) } catch { /* ignore */ }
      return next
    })
  }

  // Dish suggestions
  const dishHits = useMemo(() => {
    const { query } = parseDish(dishQuery)
    const q = query.toLowerCase()
    if (!q) return []
    const starts = (i: MenuItem) => i.name.toLowerCase().split(/[\s-]/).some(w => w.startsWith(q))
    return menu
      .filter(i => i.name.toLowerCase().includes(q))
      .sort((a, b) => Number(starts(b)) - Number(starts(a)))
      .slice(0, 6)
  }, [menu, dishQuery])

  // Pay-later name suggestions
  const laterHits = useMemo(() => {
    const q = guestName.trim().toLowerCase()
    if (!q) return []
    return owingNames.filter(o => o.name.toLowerCase().includes(q) && o.name.toLowerCase() !== q).slice(0, 5)
  }, [owingNames, guestName])

  const addDish = (item: MenuItem | null, rawLabel: string, qty = 1) => {
    const cleanName = item ? item.name : rawLabel.trim().replace(/^./, c => c.toUpperCase())
    if (!cleanName) return
    setLines(prev => {
      const idx = prev.findIndex(l => l.name.toLowerCase() === cleanName.toLowerCase() && l.price === (item ? Number(item.price) : 0))
      if (idx >= 0) {
        return prev.map((l, i) => (i === idx ? { ...l, qty: l.qty + qty } : l))
      }
      return [...prev, { key: randomUUID(), item: item || undefined, name: cleanName, price: item ? Number(item.price) : 0, qty }]
    })
    setDishQuery('')
    setDishActiveIdx(0)
    dishInputRef.current?.focus()
  }

  const stepQty = (key: string, delta: number) => {
    setLines(prev => prev.flatMap(l => (l.key !== key ? [l] : l.qty + delta > 0 ? [{ ...l, qty: l.qty + delta }] : [])))
  }

  const handleDishKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' && dishHits.length > 0) {
      e.preventDefault()
      setDishActiveIdx(i => (i + 1) % dishHits.length)
      return
    }
    if (e.key === 'ArrowUp' && dishHits.length > 0) {
      e.preventDefault()
      setDishActiveIdx(i => (i - 1 + dishHits.length) % dishHits.length)
      return
    }
    if (e.key === 'Escape') {
      setDishQuery('')
      setDishActiveIdx(0)
      return
    }
    if (e.key !== 'Enter') return
    const { qty, query } = parseDish(dishQuery)
    if (!query) return
    e.preventDefault()
    const picked = dishHits[dishActiveIdx] || dishHits[0]
    if (picked) addDish(picked, picked.name, qty)
    else addDish(null, query, qty)
  }

  const applyCustomDiscount = () => {
    const val = Number(discVal)
    if (!(val > 0)) return
    setDiscounts(prev => [...prev, { type: discType, value: val, note: discNote.trim() || 'Discount' }])
    setDiscVal('')
    setDiscNote('')
    setDiscOpen(false)
  }

  const handleLogSlip = async () => {
    if (!lines.length || saving) return
    if (lines.some(l => !(l.price > 0))) {
      showToast('Enter a price for off-menu items first.', 'error')
      return
    }
    if (mode === 'room' && !selectedStay) {
      showToast('Pick a room guest first.', 'error')
      return
    }
    if (mode === 'walkin' && draftPayments.length === 0 && !guestName.trim()) {
      showToast('Enter a guest name or table # for unpaid tabs.', 'error')
      return
    }

    const who = mode === 'room' ? selectedStay!.booking.guest_name : (guestName.trim() || 'Walk-in')
    const paidAt = day === todayIso() ? new Date().toISOString() : new Date(day + 'T12:00').toISOString()
    const combinedDiscNote = discounts.map(d => discountLabel(d)).join(', ')

    // Cap recorded payments so they never exceed the slip's post-discount total.
    let remToPay = total
    const cappedPayments = draftPayments
      .map(p => {
        const amt = Math.min(remToPay, p.amount)
        remToPay = Math.max(0, remToPay - amt)
        return { ...p, amount: amt }
      })
      .filter(p => p.amount > 0)

    setSaving(true)
    try {
      const bookingId = mode === 'room' ? selectedStay!.booking.id : undefined
      const saved = await savePaperSlip({
        label: who,
        dishes: lines.map(l => ({ menuItemId: l.item?.id, name: l.name, price: l.price, qty: l.qty })),
        discount: totalDiscount > 0 ? totalDiscount : undefined,
        discountNote: totalDiscount > 0 ? combinedDiscNote : undefined,
        ...(bookingId
          ? { bookingId }
          : cappedPayments.length > 0
            ? { payments: cappedPayments.map(p => ({ amount: p.amount, method: p.method, reference: p.reference, at: paidAt })) }
            : { later: true }),
      })

      if (bookingId) {
        const booking = bookings.find(b => b.id === bookingId)
        if (booking) {
          try {
            const rows = await resettleWith(booking, {}, bookings, { rooms, venues })
            for (const b of rows) {
              if (b.id !== booking.id || changedRows([booking], [b]).length > 0) await updateBooking(b)
            }
          } catch {
            showToast('Slip saved, but room balance could not be refreshed automatically.', 'error')
          }
        }
      }

      showToast(
        bookingId
          ? `${peso(saved.total)} charged to ${selectedStay!.unitName}`
          : draftPayments.length === 0
            ? `${peso(saved.total)} · ${who} logged as unpaid`
            : due > 0
              ? `Logged ${peso(paidSum)} paid (${peso(due)} remaining)`
              : `Logged ${peso(saved.total)} · Paid`,
        'success',
      )

      setLines([])
      setGuestName('')
      setSelectedBookingId('')
      setRoomQuery('')
      setDiscounts([])
      setDraftPayments([])
      setPayPopOpen(false)
      setDiscOpen(false)
      setDay(todayIso())
      setMode('walkin')
      refreshSlips()
    } catch {
      showToast('Could not log slip. Please try again.', 'error')
    } finally {
      setSaving(false)
    }
  }

  // Honest primary CTA copy & styling
  let dockStatus: React.ReactNode = <span className="text-[12px] font-medium text-muted">Add dishes to start</span>
  let logBtnClass = 'bg-card text-ink-600 border border-paper-400 hover:bg-paper-50 hover:text-ink-900'
  let logBtnLabel = 'Log as unpaid'

  if (mode === 'room') {
    dockStatus = selectedStay ? (
      <div className="text-[12px] font-semibold text-gold-800 bg-gold-100 border border-gold-300 px-2.5 py-1.5 rounded-lg inline-flex items-center">
        Charges to {selectedStay.unitName} at checkout
      </div>
    ) : (
      <span className="text-[12px] font-medium text-muted">Pick a room guest above</span>
    )
    logBtnClass = 'bg-ink-900 text-white hover:bg-[#303030]'
    logBtnLabel = '✓ Charge to room'
  } else if (lines.length > 0 && total > 0 && due === 0) {
    dockStatus = (
      <div className="text-[12px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1.5 rounded-lg inline-flex items-center gap-1">
        ✓ Paid in full
      </div>
    )
    logBtnClass = 'bg-emerald-700 text-white hover:bg-emerald-600'
    logBtnLabel = '✓ Log paid'
  } else if (lines.length > 0 && paidSum > 0 && due > 0) {
    dockStatus = (
      <div className="text-[12px] font-bold text-danger-600 bg-danger-50 border border-danger-200 px-2.5 py-1 rounded-lg inline-flex items-center">
        {peso(due)} remaining
      </div>
    )
    logBtnClass = 'bg-ink-900 text-white hover:bg-[#303030]'
    logBtnLabel = '✓ Log partial'
  } else if (lines.length > 0) {
    dockStatus = <span className="text-[12px] font-medium text-muted">Logs as unpaid tab</span>
  }

  const past = day !== todayIso()
  const dayDate = new Date(day + 'T12:00')

  const kpi = useMemo(() => {
    const today = todayIso()
    let todayCount = 0
    let todayTotal = 0
    let roomTotal = 0
    let paidTotal = 0
    let unpaidCount = 0
    let unpaidBal = 0
    for (const s of slips) {
      const st = slipStats(s.tab, s.lines)
      const isToday = dateToString(new Date(s.at)) === today
      if (isToday) {
        todayCount += 1
        todayTotal += st.total
        if (st.isRoom && !st.isPaid) roomTotal += st.balance
        if (st.isPaid) paidTotal += st.total
      }
      if (!st.isRoom && !st.isPaid) {
        unpaidCount += 1
        unpaidBal += st.balance
      }
    }
    return { todayCount, todayTotal, roomTotal, paidTotal, unpaidCount, unpaidBal }
  }, [slips])

  const jumpFromKPI = (nextScope: LedgerScope, nextFilter: LedgerStatusFilter) => {
    setScope(nextScope)
    setStatusFilter(nextFilter)
  }

  const isTodayAll = scope === 'today' && statusFilter === 'all'
  const isTodayRoom = scope === 'today' && statusFilter === 'room'
  const isTodayPaid = scope === 'today' && statusFilter === 'paid'
  const isUnpaid = scope === 'unpaid'

  return (
    <div className="w-full pb-20 lg:pb-6 font-sans">
      {/* ── Desktop Interactive KPI Strip + Slide-In Slip Toggle ── */}
      <div className="hidden lg:flex items-center justify-between gap-3 flex-wrap bg-card border border-paper-300 rounded-xl shadow-sm p-2.5 mb-4">
        <div className="flex items-stretch gap-2.5 flex-wrap flex-1">
          <button
            type="button"
            onClick={() => jumpFromKPI('today', 'all')}
            className={
              'min-h-[60px] min-w-[148px] px-3.5 py-2 rounded-lg text-left flex flex-col justify-center gap-0.5 cursor-pointer transition-all ' +
              (isTodayAll
                ? 'bg-card border-[1.5px] border-ink-900 shadow-sm'
                : 'bg-page border border-soft hover:border-paper-300 hover:bg-card')
            }
          >
            <span className="text-[12px] font-semibold text-ink-600 leading-tight">
              Today · {kpi.todayCount} slip{kpi.todayCount === 1 ? '' : 's'}
            </span>
            <span className="font-display text-[20px] font-bold text-ink-900 tabular-nums leading-tight">
              {peso(kpi.todayTotal)}
            </span>
          </button>

          <button
            type="button"
            onClick={() => jumpFromKPI('today', 'room')}
            className={
              'min-h-[60px] min-w-[148px] px-3.5 py-2 rounded-lg text-left flex flex-col justify-center gap-0.5 cursor-pointer transition-all ' +
              (isTodayRoom
                ? 'bg-gold-100/70 border-[1.5px] border-gold-400'
                : 'bg-page border border-soft hover:border-paper-300 hover:bg-card')
            }
          >
            <span className="text-[12px] font-semibold text-ink-600 leading-tight">Room Charges</span>
            <span className="font-display text-[20px] font-bold text-gold-800 tabular-nums leading-tight">
              {peso(kpi.roomTotal)}
            </span>
          </button>

          <button
            type="button"
            onClick={() => jumpFromKPI('today', 'paid')}
            className={
              'min-h-[60px] min-w-[148px] px-3.5 py-2 rounded-lg text-left flex flex-col justify-center gap-0.5 cursor-pointer transition-all ' +
              (isTodayPaid
                ? 'bg-emerald-50 border-[1.5px] border-emerald-200'
                : 'bg-page border border-soft hover:border-paper-300 hover:bg-card')
            }
          >
            <span className="text-[12px] font-semibold text-ink-600 leading-tight">Paid Direct</span>
            <span className="font-display text-[20px] font-bold text-emerald-700 tabular-nums leading-tight">
              {peso(kpi.paidTotal)}
            </span>
          </button>

          <button
            type="button"
            onClick={() => jumpFromKPI('unpaid', 'all')}
            className={
              'min-h-[60px] min-w-[148px] px-3.5 py-2 rounded-lg text-left flex flex-col justify-center gap-0.5 cursor-pointer transition-all ' +
              (isUnpaid
                ? 'bg-danger-50 border-[1.5px] border-danger-600'
                : kpi.unpaidCount > 0
                  ? 'bg-danger-50 border border-danger-200 hover:border-danger-600'
                  : 'bg-page border border-soft hover:border-paper-300 hover:bg-card')
            }
          >
            <span className="text-[12px] font-semibold text-ink-600 leading-tight">
              Unpaid Tabs ({kpi.unpaidCount})
            </span>
            <span className="font-display text-[20px] font-bold text-danger-600 tabular-nums leading-tight">
              {peso(kpi.unpaidBal)}
            </span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => setSlipOpen(o => !o)}
          className={
            'h-11 px-4 rounded-lg text-[14px] font-bold inline-flex items-center gap-2 cursor-pointer transition-colors whitespace-nowrap ' +
            (slipOpen
              ? 'bg-softbg text-ink-900 border border-paper-300 hover:border-ink-900'
              : 'bg-ink-900 text-white border border-ink-900 hover:bg-[#2E2E2E]')
          }
        >
          {slipOpen ? (
            '✕ Close Order Slip'
          ) : (
            <>
              <span className="w-[22px] h-[22px] rounded-[6px] bg-gold-400 text-ink-900 grid place-items-center text-[16px] font-extrabold leading-none">
                +
              </span>
              <span>New Order Slip</span>
            </>
          )}
        </button>
      </div>

      <div className={slipOpen ? 'lg:grid lg:grid-cols-[minmax(0,1fr)_420px] lg:gap-[18px] lg:items-start' : ''}>
        {/* ── PC Unified Order Ledger (Left) ── */}
        <div className="hidden lg:block min-w-0">
          <UnifiedOrdersLedger
            slips={slips}
            bookings={bookings}
            allBookings={allBookings}
            rooms={rooms}
            venues={venues}
            loading={loadingSlips}
            failed={failedSlips}
            scope={scope}
            onScopeChange={setScope}
            statusFilter={statusFilter}
            onStatusFilterChange={setStatusFilter}
            onLoadEarlier={() => setDays(d => d + 14)}
            onRefresh={refreshSlips}
            onOpenRoomBill={b => setRoomBillBooking(b)}
            hideTopSummary
            stackDetail={slipOpen}
          />
        </div>

        {/* ── Paper Order Slip Card (always visible on Phone; slide-in on RIGHT on PC) ── */}
        <div
          className={
            (slipOpen ? 'block ' : 'lg:hidden ') +
            'bg-card border border-paper-300 rounded-xl shadow-sm overflow-visible relative lg:sticky lg:top-[116px]'
          }
        >
          {/* Option 1 Gold Crown Bar + Charcoal Header */}
          <div className="h-[3px] bg-gold-400 rounded-t-[11px]" />
          <div className="px-4 py-3 bg-ink-900 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                title="Date on the slip"
                onClick={() => { try { dayRef.current?.showPicker() } catch { dayRef.current?.focus() } }}
                className={
                  'relative w-[38px] h-[38px] rounded-lg bg-[#242424] border flex flex-col items-center justify-center leading-none cursor-pointer transition-colors ' +
                  (past ? 'border-gold-400' : 'border-gold-400/45 hover:border-gold-400')
                }
              >
                <span className="text-[9px] font-bold uppercase tracking-wider text-gold-400">
                  {dayDate.toLocaleDateString('en-US', { month: 'short' })}
                </span>
                <span className="text-[15px] font-extrabold text-white mt-0.5">{dayDate.getDate()}</span>
                <input
                  ref={dayRef}
                  type="date"
                  value={day}
                  max={todayIso()}
                  aria-label="Date on slip"
                  onChange={e => e.target.value && setDay(e.target.value)}
                  className="absolute inset-0 opacity-0 cursor-pointer"
                />
              </button>
              <div className="flex flex-col gap-0.5">
                <span className="text-[12.5px] font-bold text-white font-mono tracking-wide">
                  {past ? 'Backdated slip' : 'Today'}
                </span>
                <span className="text-[11.5px] text-[#B8B2A6]">
                  {mode === 'room' ? 'Room charge slip' : 'Paper order slip'}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <div className="inline-flex bg-[#2A2A2A] border border-[#3D3D3D] rounded-lg p-0.5 gap-0.5">
                <button
                  type="button"
                  onClick={() => { setMode('walkin'); setRoomDropOpen(false) }}
                  className={
                    'px-2.5 py-1.5 rounded-md text-[12px] cursor-pointer transition-all ' +
                    (mode === 'walkin' ? 'bg-gold-400 text-ink-900 font-bold shadow-sm' : 'text-[#B8B2A6] font-semibold hover:text-white')
                  }
                >
                  Walk-in
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('room')
                    setPayPopOpen(false)
                    setSelectedBookingId('')
                    setRoomQuery('')
                    setRoomActiveIdx(0)
                  }}
                  className={
                    'px-2.5 py-1.5 rounded-md text-[12px] cursor-pointer transition-all ' +
                    (mode === 'room' ? 'bg-gold-400 text-ink-900 font-bold shadow-sm' : 'text-[#B8B2A6] font-semibold hover:text-white')
                  }
                >
                  Room
                </button>
              </div>
              {slipOpen && (
                <button
                  type="button"
                  onClick={() => setSlipOpen(false)}
                  className="hidden lg:inline-flex items-center h-8 px-2.5 rounded-lg border border-[#3D3D3D] bg-[#242424] text-[11.5px] font-semibold text-[#D4CFC4] hover:border-gold-400 hover:text-white cursor-pointer"
                >
                  ✕ Close
                </button>
              )}
            </div>
          </div>

          {/* Guest / Room line */}
          <div className="px-4 pt-2.5 pb-3 bg-page border-b border-paper-300 relative">
            {mode === 'walkin' ? (
              <>
                <input
                  type="text"
                  placeholder="Name or Table # (e.g. Sir Ben, Table 4)"
                  value={guestName}
                  onFocus={() => { setLaterOpen(true); setLaterActiveIdx(0) }}
                  onBlur={() => window.setTimeout(() => setLaterOpen(false), 150)}
                  onChange={e => { setGuestName(e.target.value); setLaterOpen(true); setLaterActiveIdx(0) }}
                  onKeyDown={e => {
                    if (!laterOpen || laterHits.length === 0) return
                    if (e.key === 'ArrowDown') {
                      e.preventDefault()
                      setLaterActiveIdx(i => (i + 1) % laterHits.length)
                    } else if (e.key === 'ArrowUp') {
                      e.preventDefault()
                      setLaterActiveIdx(i => (i - 1 + laterHits.length) % laterHits.length)
                    } else if (e.key === 'Enter') {
                      e.preventDefault()
                      const pick = laterHits[laterActiveIdx] || laterHits[0]
                      if (pick) { setGuestName(pick.name); setLaterOpen(false) }
                    } else if (e.key === 'Escape') {
                      setLaterOpen(false)
                    }
                  }}
                  className="w-full bg-card border border-paper-300 focus:border-gold-400 rounded-[9px] px-3 py-2 outline-none text-[15px] font-bold text-ink-900 placeholder:text-paper-500 placeholder:font-medium transition-colors"
                />
                {laterOpen && laterHits.length > 0 && (
                  <div className="absolute left-4 right-4 top-[calc(100%-2px)] z-30 bg-card border border-paper-300 rounded-lg shadow-softLg p-1">
                    {laterHits.map((h, idx) => (
                      <button
                        key={h.name}
                        type="button"
                        onMouseEnter={() => setLaterActiveIdx(idx)}
                        onMouseDown={() => { setGuestName(h.name); setLaterOpen(false) }}
                        className={
                          'w-full text-left px-2.5 py-1.5 rounded-md text-[12.5px] font-semibold text-ink-900 flex justify-between items-center cursor-pointer ' +
                          (idx === laterActiveIdx ? 'bg-gold-100' : 'hover:bg-gold-100/60')
                        }
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <span>{h.name}</span>
                          {idx === laterActiveIdx && (
                            <span className="font-mono text-[10.5px] font-bold text-gold-800 bg-white/80 border border-gold-300 px-1 rounded">
                              ↵
                            </span>
                          )}
                        </span>
                        <span className="font-mono text-danger-600">{peso(h.owed)} owed</span>
                      </button>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <>
                <div className="relative">
                  <input
                    type="text"
                    placeholder="Search guest name or room # (e.g. Maria, 201)"
                    value={roomQuery}
                    onFocus={() => { setRoomDropOpen(true); setRoomActiveIdx(0) }}
                    onBlur={() => window.setTimeout(() => setRoomDropOpen(false), 150)}
                    onChange={e => {
                      setRoomQuery(e.target.value)
                      setSelectedBookingId('')
                      setRoomDropOpen(true)
                      setRoomActiveIdx(0)
                    }}
                    onKeyDown={e => {
                      if (e.key === 'ArrowDown' && roomHits.length > 0) {
                        e.preventDefault()
                        setRoomDropOpen(true)
                        setRoomActiveIdx(i => (i + 1) % roomHits.length)
                      } else if (e.key === 'ArrowUp' && roomHits.length > 0) {
                        e.preventDefault()
                        setRoomDropOpen(true)
                        setRoomActiveIdx(i => (i - 1 + roomHits.length) % roomHits.length)
                      } else if (e.key === 'Enter' && roomHits.length > 0) {
                        e.preventDefault()
                        const pick = roomHits[roomActiveIdx] || roomHits[0]
                        setSelectedBookingId(pick.booking.id)
                        setRoomQuery(pick.label)
                        setRoomDropOpen(false)
                      } else if (e.key === 'Escape') {
                        setRoomDropOpen(false)
                      }
                    }}
                    className="w-full bg-card border border-paper-300 focus:border-gold-400 rounded-[9px] pl-3 pr-8 py-2 outline-none text-[15px] font-bold text-ink-900 placeholder:text-paper-500 placeholder:font-medium transition-colors"
                  />
                  {roomQuery && (
                    <button
                      type="button"
                      aria-label="Clear room search"
                      onMouseDown={e => {
                        e.preventDefault()
                        setRoomQuery('')
                        setSelectedBookingId('')
                        setRoomDropOpen(true)
                        setRoomActiveIdx(0)
                      }}
                      className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full text-muted hover:bg-softbg hover:text-ink-900 grid place-items-center text-[15px] cursor-pointer"
                    >
                      ×
                    </button>
                  )}
                </div>
                {roomDropOpen && (
                  <div className="absolute left-4 right-4 top-[calc(100%-2px)] z-30 max-h-56 overflow-y-auto bg-card border border-paper-300 rounded-[10px] shadow-softLg p-1">
                    {roomHits.length === 0 ? (
                      <div className="px-2.5 py-2 text-[12.5px] text-paper-500">
                        {activeStays.length === 0 ? 'No checked-in rooms' : 'No matching guest or room'}
                      </div>
                    ) : (
                      roomHits.map((s, idx) => (
                        <button
                          key={s.booking.id}
                          type="button"
                          onMouseEnter={() => setRoomActiveIdx(idx)}
                          onMouseDown={() => {
                            setSelectedBookingId(s.booking.id)
                            setRoomQuery(s.label)
                            setRoomDropOpen(false)
                          }}
                          className={
                            'w-full text-left px-2.5 py-2 rounded-md text-[13px] font-semibold text-ink-900 flex justify-between items-center cursor-pointer ' +
                            (idx === roomActiveIdx || selectedBookingId === s.booking.id ? 'bg-gold-100' : 'hover:bg-gold-100/60')
                          }
                        >
                          <span className="inline-flex items-center gap-1.5">
                            <span>{s.label}</span>
                            {idx === roomActiveIdx && (
                              <span className="font-mono text-[10.5px] font-bold text-gold-800 bg-white/80 border border-gold-300 px-1 rounded">
                                ↵
                              </span>
                            )}
                          </span>
                          <span className="text-[11.5px] text-muted">{s.booking.check_out}</span>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </>
            )}
          </div>

          {/* Ledger Table */}
          <div className="px-4 pt-2 pb-3.5">
            <div className="grid grid-cols-[76px_1fr_78px] gap-2 py-2 border-b-[1.5px] border-ink-900 text-[10.5px] font-bold tracking-[0.08em] uppercase text-muted">
              <span>Qty</span>
              <span>Particulars</span>
              <span className="text-right">Amount</span>
            </div>

            {lines.length === 0 ? (
              <div className="py-7 text-center text-[13px] text-paper-500">
                Tap quick-add chips or type a dish below
              </div>
            ) : (
              lines.map(l => (
                <div key={l.key} className="grid grid-cols-[76px_1fr_78px] gap-2 items-center py-2 border-b border-soft">
                  <div className="inline-flex items-center bg-softbg border border-paper-300 rounded-[7px] h-7 overflow-hidden w-fit">
                    <button
                      type="button"
                      onClick={() => stepQty(l.key, -1)}
                      className="w-6 h-full text-[14px] font-semibold text-ink-600 hover:bg-paper-200 cursor-pointer"
                    >
                      −
                    </button>
                    <span className="min-w-[20px] px-0.5 text-center text-[12.5px] font-bold font-mono">{l.qty}</span>
                    <button
                      type="button"
                      onClick={() => stepQty(l.key, 1)}
                      className="w-6 h-full text-[14px] font-semibold text-ink-600 hover:bg-paper-200 cursor-pointer"
                    >
                      +
                    </button>
                  </div>

                  <div className="min-w-0">
                    <div className="text-[13.5px] font-semibold text-ink-900 truncate">{l.name}</div>
                    {l.qty > 1 && l.price > 0 && (
                      <div className="text-[11.5px] text-muted font-mono mt-0.5">@ {peso(l.price)}</div>
                    )}
                    {!l.item && l.price === 0 && (
                      <div className="mt-1 inline-flex items-center gap-1 border-b border-dashed border-gold-400">
                        <span className="text-[11px] font-bold text-muted">₱</span>
                        <input
                          type="number"
                          min={1}
                          autoFocus
                          placeholder="Price"
                          onChange={e => {
                            const p = Math.max(0, Number(e.target.value || 0))
                            setLines(prev => prev.map(x => (x.key === l.key ? { ...x, price: p } : x)))
                          }}
                          className="w-16 bg-transparent text-[12px] font-mono font-bold outline-none"
                        />
                      </div>
                    )}
                  </div>

                  <div className="text-right text-[13.5px] font-bold font-mono text-ink-900">
                    {peso(l.qty * l.price)}
                  </div>
                </div>
              ))
            )}

            {/* Totals Block (NO border-top line above Total!) */}
            <div className="relative">
              {discounts.length > 0 && (
                <div className="pt-2">
                  <div className="flex justify-between items-center py-1 text-[12.5px] text-ink-600">
                    <span>Subtotal</span>
                    <span className="font-mono">{peso(subtotal)}</span>
                  </div>
                  {discounts.map((d, idx) => (
                    <div key={idx} className="flex justify-between items-center py-1 text-[12.5px] text-danger-600">
                      <span className="inline-flex items-center gap-1.5">
                        <span>{discountLabel(d)}</span>
                        <button
                          type="button"
                          title="Remove discount"
                          onClick={() => setDiscounts(prev => prev.filter((_, i) => i !== idx))}
                          className="text-muted hover:bg-danger-50 hover:text-danger-600 px-1 rounded cursor-pointer"
                        >
                          ×
                        </button>
                      </span>
                      <span className="font-mono">−{peso(offs[idx])}</span>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex justify-between items-baseline pt-2.5 pb-0.5">
                <span className="text-[11.5px] font-bold tracking-[0.08em] uppercase text-ink-600">Total</span>
                <div className="relative inline-flex items-baseline justify-end gap-2.5 flex-wrap">
                  {lines.length > 0 && (
                    <div className="inline-flex items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => { setPayPopOpen(false); setQuickEditOpen(false); setDiscOpen(o => !o) }}
                        className="text-danger-600 text-[12px] font-bold min-h-8 px-2.5 py-1 rounded-md hover:bg-danger-50 hover:underline underline-offset-[3px] whitespace-nowrap cursor-pointer"
                      >
                        + Discount
                      </button>
                      {canAddPayment && (
                        <button
                          type="button"
                          onClick={() => { setDiscOpen(false); setQuickEditOpen(false); setPayPopOpen(o => !o) }}
                          className="text-emerald-700 text-[12px] font-bold min-h-8 px-2.5 py-1 border-l border-paper-300 rounded-r-md hover:bg-emerald-50 hover:underline underline-offset-[3px] whitespace-nowrap cursor-pointer"
                        >
                          + Payment
                        </button>
                      )}
                    </div>
                  )}

                  {payPopOpen && (
                    <WritePaymentPopover
                      due={due}
                      align="right"
                      onClose={() => setPayPopOpen(false)}
                      onSubmit={p => {
                        setDraftPayments(prev => [...prev, { id: randomUUID(), ...p }])
                        setPayPopOpen(false)
                      }}
                    />
                  )}

                  {discOpen && (
                    <div className="absolute right-0 bottom-[calc(100%+8px)] w-[280px] max-w-[min(280px,calc(100vw-40px))] bg-card border border-paper-300 rounded-[10px] shadow-softLg p-3 z-[45]">
                      <div className="text-[11.5px] font-bold uppercase tracking-wider text-muted mb-2 flex justify-between items-center">
                        <span>Apply Discount</span>
                        <button type="button" onClick={() => setDiscOpen(false)} className="text-muted hover:text-danger-600 px-1 cursor-pointer">×</button>
                      </div>
                      <div className="grid grid-cols-[68px_1fr] gap-1.5 mb-1.5">
                        <div className="flex border border-paper-300 rounded-[7px] overflow-hidden bg-softbg">
                          <button
                            type="button"
                            onClick={() => setDiscType('percent')}
                            className={'flex-1 text-[12px] font-bold cursor-pointer ' + (discType === 'percent' ? 'bg-ink-900 text-white' : 'text-ink-600')}
                          >
                            %
                          </button>
                          <button
                            type="button"
                            onClick={() => setDiscType('flat')}
                            className={'flex-1 text-[12px] font-bold cursor-pointer ' + (discType === 'flat' ? 'bg-ink-900 text-white' : 'text-ink-600')}
                          >
                            ₱
                          </button>
                        </div>
                        <input
                          type="number"
                          autoFocus
                          placeholder={discType === 'percent' ? 'e.g. 20' : 'e.g. 50'}
                          value={discVal}
                          onChange={e => setDiscVal(e.target.value)}
                          className="w-full border border-paper-300 rounded-[7px] px-2 py-1.5 text-[12.5px] font-mono bg-page focus:bg-white focus:border-gold-500 outline-none"
                        />
                      </div>
                      <input
                        type="text"
                        placeholder="Note (e.g. Senior citizen, Promo)"
                        value={discNote}
                        onChange={e => setDiscNote(e.target.value)}
                        className="w-full border border-paper-300 rounded-[7px] px-2 py-1.5 text-[12.5px] bg-page focus:bg-white focus:border-gold-500 outline-none"
                      />
                      <div className="flex justify-end gap-1.5 mt-2">
                        <button
                          type="button"
                          onClick={() => setDiscOpen(false)}
                          className="border border-paper-300 bg-card text-ink-600 text-[12px] font-semibold px-2.5 py-1 rounded-md cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={applyCustomDiscount}
                          className="border border-ink-900 bg-ink-900 text-white text-[12px] font-semibold px-2.5 py-1 rounded-md cursor-pointer"
                        >
                          Add
                        </button>
                      </div>
                    </div>
                  )}

                  {mode === 'walkin' && draftPayments.length > 0 ? (
                    <span className="font-mono text-[13.5px] font-bold text-ink-900">{peso(total)}</span>
                  ) : (
                    <span className="font-mono text-[20px] font-extrabold text-ink-900 pb-0.5 border-b-[3px] border-double border-ink-900">
                      {peso(total)}
                    </span>
                  )}
                </div>
              </div>

              {mode === 'walkin' && draftPayments.length > 0 && (
                <>
                  {draftPayments.map(p => (
                    <div key={p.id} className="flex justify-between items-center py-1 text-[12.5px] text-emerald-700">
                      <span className="inline-flex items-center gap-1.5">
                        <span>
                          Paid · {p.method === 'Bank transfer' ? 'Bank' : p.method}
                          {p.reference ? ` #${p.reference}` : ''}
                        </span>
                        <button
                          type="button"
                          title="Remove payment"
                          onClick={() => setDraftPayments(prev => prev.filter(x => x.id !== p.id))}
                          className="text-muted hover:bg-danger-50 hover:text-danger-600 px-1 rounded cursor-pointer"
                        >
                          ×
                        </button>
                      </span>
                      <span className="font-mono">−{peso(p.amount)}</span>
                    </div>
                  ))}
                  <div className="flex justify-between items-baseline pt-2 pb-0.5 mt-1 border-t border-paper-300">
                    <span className="text-[11.5px] font-bold tracking-[0.08em] uppercase text-ink-600">
                      {total > 0 && due === 0 ? 'Paid in full' : 'Balance due'}
                    </span>
                    <span
                      className={
                        'font-mono text-[20px] font-extrabold pb-0.5 border-b-[3px] border-double ' +
                        (total > 0 && due === 0
                          ? 'text-emerald-700 border-emerald-700'
                          : 'text-ink-900 border-ink-900')
                      }
                    >
                      {peso(due)}
                    </span>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Bottom Dock */}
          <div className="bg-softbg border-t border-paper-300 rounded-b-[11px] px-4 py-3 flex flex-col gap-2.5">
            <div className="relative">
              <div className="flex flex-wrap gap-1.5">
                {quickItems.map(m => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => addDish(m, m.name, 1)}
                    className="border border-paper-300 bg-card text-ink-900 text-[12px] font-semibold px-2.5 py-1 rounded-full inline-flex items-center gap-1 hover:border-gold-500 hover:bg-gold-100/50 active:scale-[0.97] transition-all cursor-pointer"
                  >
                    <span className="text-gold-800 font-extrabold">+</span> {shortChipName(m.name)}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => { setDiscOpen(false); setPayPopOpen(false); setQuickEditOpen(o => !o) }}
                  className={
                    'border border-dashed text-[12px] font-semibold px-2.5 py-1 rounded-full inline-flex items-center gap-1 cursor-pointer transition-colors ' +
                    (quickEditOpen
                      ? 'border-gold-500 bg-gold-100/60 text-gold-800'
                      : 'border-paper-400 bg-transparent text-ink-600 hover:border-gold-500 hover:bg-gold-100/50 hover:text-gold-800')
                  }
                >
                  ✎ Edit
                </button>
              </div>

              {quickEditOpen && (
                <div className="absolute left-0 bottom-[calc(100%+8px)] w-[296px] max-w-[calc(100%-4px)] bg-card border border-paper-300 rounded-[10px] shadow-softLg p-2.5 z-[45]">
                  <div className="flex items-center justify-between mb-2">
                    <div>
                      <span className="text-[11.5px] font-bold text-ink-900">Quick-add items</span>
                      <span className="text-[11px] font-semibold text-muted ml-1.5">{(quickIds || []).length} pinned</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => { setQuickEditOpen(false); setQuickEditFilter('') }}
                      className="bg-ink-900 text-white text-[12px] font-semibold px-2.5 py-1 rounded-md cursor-pointer"
                    >
                      Done
                    </button>
                  </div>
                  <input
                    type="text"
                    autoFocus
                    placeholder="Filter menu..."
                    value={quickEditFilter}
                    onChange={e => setQuickEditFilter(e.target.value)}
                    className="w-full border border-paper-300 rounded-[7px] px-2.5 py-1.5 text-[12.5px] bg-page focus:bg-white focus:border-gold-500 outline-none"
                  />
                  <div className="mt-1.5 max-h-[220px] overflow-y-auto border-t border-soft">
                    {menu
                      .filter(m => !quickEditFilter.trim() || m.name.toLowerCase().includes(quickEditFilter.trim().toLowerCase()))
                      .map(m => {
                        const pinned = (quickIds || []).includes(m.id)
                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => toggleQuickItem(m.id)}
                            className="w-full border-b border-dotted border-paper-300 last:border-b-0 py-1.5 px-1 flex items-center justify-between gap-2 text-left text-[12.5px] text-ink-900 hover:bg-gold-100/50 cursor-pointer"
                          >
                            <span className="inline-flex items-center gap-2 min-w-0">
                              <span
                                className={
                                  'w-[18px] h-[18px] rounded-[5px] border-[1.5px] grid place-items-center text-[11px] font-extrabold shrink-0 ' +
                                  (pinned ? 'bg-ink-900 border-ink-900 text-gold-300' : 'border-paper-400 text-transparent')
                                }
                              >
                                ✓
                              </span>
                              <span className={pinned ? 'font-bold truncate' : 'truncate'}>{m.name}</span>
                            </span>
                            <span className="font-mono text-[11.5px] text-muted shrink-0">{peso(m.price)}</span>
                          </button>
                        )
                      })}
                  </div>
                </div>
              )}
            </div>

            <div className="relative">
              <input
                ref={dishInputRef}
                type="text"
                placeholder="+ Dish, e.g. 2 sisig or calamares"
                value={dishQuery}
                onChange={e => { setDishQuery(e.target.value); setDishActiveIdx(0) }}
                onKeyDown={handleDishKeyDown}
                className="w-full border border-paper-300 bg-card rounded-[9px] px-3 py-2 text-[13.5px] text-ink-900 outline-none focus:border-gold-500"
              />
              {dishHits.length > 0 && (
                <div className="absolute left-0 right-0 bottom-[calc(100%+4px)] bg-card border border-paper-300 rounded-[9px] shadow-softLg z-[35] p-1 max-h-[210px] overflow-y-auto">
                  {dishHits.map((m, idx) => {
                    const qty = parseDish(dishQuery).qty
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onMouseEnter={() => setDishActiveIdx(idx)}
                        onClick={() => addDish(m, m.name, qty)}
                        className={
                          'w-full px-2.5 py-1.5 rounded-md flex justify-between items-center text-[13px] font-semibold text-ink-900 cursor-pointer ' +
                          (idx === dishActiveIdx ? 'bg-gold-100' : 'hover:bg-gold-100/50')
                        }
                      >
                        <span className="inline-flex items-center gap-1.5">
                          {qty > 1 && <span className="text-gold-800 font-bold">{qty} ×</span>}
                          <span>{m.name}</span>
                          {idx === dishActiveIdx && (
                            <span className="font-mono text-[10.5px] font-bold text-gold-800 bg-white/80 border border-gold-300 px-1 rounded">
                              ↵
                            </span>
                          )}
                        </span>
                        <span className="font-mono text-muted">{peso(m.price)}</span>
                      </button>
                    )
                  })}
                </div>
              )}
            </div>

            <div className="flex items-center justify-between gap-2 flex-wrap">
              {dockStatus}
              <button
                type="button"
                disabled={lines.length === 0 || (mode === 'room' && !selectedStay) || saving}
                onClick={() => void handleLogSlip()}
                className={
                  'h-9 px-4 rounded-lg text-[12.5px] font-bold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer active:scale-[0.98] transition-all disabled:bg-[#B9B0A2] disabled:border-transparent disabled:text-white disabled:cursor-not-allowed ' +
                  logBtnClass
                }
              >
                {saving ? 'Saving...' : logBtnLabel}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* ── Phone Sticky Bottom Bar + Slide-up Bottom Sheet ── */}
      <div className="lg:hidden fixed inset-x-0 bottom-0 z-40 bg-card border-t border-paper-300 shadow-[0_-6px_20px_rgba(28,28,28,0.08)]">
        <button
          type="button"
          onClick={() => setPhoneSheetOpen(true)}
          className="w-full px-4 py-3 flex items-center justify-between text-[13px] font-bold text-ink-900 cursor-pointer"
        >
          <span className="inline-flex items-center gap-2">
            <span>{kpi.todayCount} slips today</span>
            {kpi.unpaidCount > 0 && (
              <span className="bg-danger-50 text-danger-600 border border-danger-200 text-[11px] font-bold px-1.5 py-px rounded-full">
                {kpi.unpaidCount} unpaid
              </span>
            )}
          </span>
          <span className="font-mono">{peso(kpi.todayTotal)} ⌃</span>
        </button>
      </div>

      {phoneSheetOpen && (
        <div
          onClick={e => { if (e.target === e.currentTarget) setPhoneSheetOpen(false) }}
          className="lg:hidden fixed inset-0 z-50 bg-ink-900/45 flex flex-col justify-end animate-in fade-in duration-150"
        >
          <div className="bg-card rounded-t-[18px] h-[82vh] flex flex-col shadow-[0_-10px_28px_rgba(28,28,28,0.18)] overflow-hidden animate-in slide-in-from-bottom duration-200">
            <div className="w-9 h-1 rounded-full bg-paper-400 mx-auto mt-2 mb-0.5 shrink-0" />
            <div className="px-3.5 py-2 border-b border-soft flex items-center justify-between shrink-0">
              <span className="text-[13px] font-bold text-ink-900">Order ledger</span>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setPhoneSheetOpen(false)}
                className="w-7 h-7 rounded-full bg-softbg text-ink-600 grid place-items-center text-[15px] cursor-pointer"
              >
                ✕
              </button>
            </div>
            <div className="flex-1 overflow-y-auto">
              <UnifiedOrdersLedger
                inSheet
                slips={slips}
                bookings={bookings}
                allBookings={allBookings}
                rooms={rooms}
                venues={venues}
                loading={loadingSlips}
                failed={failedSlips}
                scope={scope}
                onScopeChange={setScope}
                statusFilter={statusFilter}
                onStatusFilterChange={setStatusFilter}
                onLoadEarlier={() => setDays(d => d + 14)}
                onRefresh={refreshSlips}
                onOpenRoomBill={b => { setPhoneSheetOpen(false); setRoomBillBooking(b) }}
              />
            </div>
          </div>
        </div>
      )}

      {/* ── Front Desk Room Billing Statement ── */}
      {roomBillBooking && (
        <WorkingBill
          booking={roomBillBooking}
          onClose={() => {
            setRoomBillBooking(null)
            refreshSlips()
          }}
        />
      )}
    </div>
  )
}
