// Inventory: the Daily 2-Page Logbook (Option A — Open Book, Desktop & Mobile).
// Two books, Kitchen and Hotel. Left page = Stock In (copied from receipt, auto-added to Expenses by default).
// Right page = Stock Out (From Restaurant `pcs` sales + manual staff entries for `kg` or `pcs`).
// Every write updates optimistically, saves to Supabase via RPC, and supports Undo.
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, MoreHorizontal, Plus, Printer, X } from 'lucide-react'
import { NewTag } from '../NewMark'
import { markSeen } from '../../utils/newMarks'
import { showToast } from '../../utils/toast'
import { dateToString, peso } from '../../utils/helpers'
import { fmtQty } from '../../utils/stock'
import {
  boughtOtherSince, daysSinceCheck, fixStockIn, fixStockOut, removeStockIn, removeStockOut,
  restoreStockIn, restoreStockOut, setCountNote, setStockCount, setStockInExpenses,
  writeStockIn, writeStockOut, type Book, type BookItem, type RestaurantOutGroup,
  type StockInLine, type StockOutLine, type StockUnit,
} from '../../utils/stockBook'
import { useInventoryBook } from './useInventoryBook'

const BOOKS: { id: Book; label: string }[] = [{ id: 'kitchen', label: 'Kitchen' }, { id: 'hotel', label: 'Hotel' }]
const num = (s: string) => { const n = parseFloat(String(s).replace(/,/g, '')); return Number.isFinite(n) ? n : NaN }
const todayStr = () => dateToString(new Date())

function shiftDay(iso: string, delta: number): string {
  const [y, m, d] = iso.split('-').map(Number)
  return dateToString(new Date(y, m - 1, d + delta))
}

function dayLabel(s: string): string {
  const [y, m, d] = s.split('-').map(Number)
  const dt = new Date(y, m - 1, d)
  const t = new Date()
  const diff = Math.round((new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime() - dt.getTime()) / 864e5)
  const short = dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
  if (diff === 0) return `Today, ${short}`
  if (diff === 1) return `Yesterday, ${short}`
  return dt.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
}

function fmtTime(iso: string): string {
  if (!iso) return ''
  const dt = new Date(iso)
  if (Number.isNaN(dt.getTime())) return ''
  return dt.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
}

interface Gap { d: number; unit: StockUnit; note: string }
interface UndoState { msg: string; run: () => void }
type SheetState =
  | { type: 'in' }
  | { type: 'out' }
  | { type: 'editIn'; line: StockInLine }
  | { type: 'editOut'; line: StockOutLine }

const inputCls = 'w-full h-12 bg-page border border-soft rounded-xl px-3 text-base text-main focus:outline-none focus:border-gold-400 focus:bg-card'

export function InventoryBook() {
  const [day, setDay] = useState(todayStr)
  const {
    items, setItems, lines, setLines, outLines, setOutLines,
    restaurantOut, linkedItemIds, expensesOn, setExpensesOn, loaded, reload,
  } = useInventoryBook(day)

  const [book, setBook] = useState<Book>('kitchen')
  const [view, setView] = useState<'logbook' | 'shelf'>('logbook')
  const [mobilePage, setMobilePage] = useState<'in' | 'out'>('in')
  const [moreOpen, setMoreOpen] = useState(false)
  const [askingExpOff, setAskingExpOff] = useState(false)
  const [printing, setPrinting] = useState(false)

  const [expandedRestId, setExpandedRestId] = useState<string | null>(null)
  const [sheet, setSheet] = useState<SheetState | null>(null)
  const [undoBanner, setUndoBanner] = useState<UndoState | null>(null)
  const [flash, setFlash] = useState<string[]>([])

  // On Shelf state
  const [search, setSearch] = useState('')
  const [checking, setChecking] = useState<{ id: string; actual: string; note: string } | null>(null)
  const [gaps, setGaps] = useState<Record<string, Gap>>({})
  const [unitFor, setUnitFor] = useState<string | null>(null)

  const moreRef = useRef<HTMLDivElement>(null)
  const touchStartX = useRef<number | null>(null)

  useEffect(() => {
    if (!moreOpen) return
    const away = (e: PointerEvent) => {
      if (!moreRef.current?.contains(e.target as Node)) { setMoreOpen(false); setAskingExpOff(false) }
    }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [moreOpen])

  const mine = useMemo(() => items.filter(i => i.book === book), [items, book])
  const dayInLines = useMemo(
    () => lines.filter(l => l.book === book && l.bought_on === day && !l.removed_at),
    [lines, book, day],
  )
  const dayOutLines = useMemo(
    () => outLines.filter(l => l.book === book && l.used_on === day && !l.removed_at),
    [outLines, book, day],
  )
  const daySpend = useMemo(() => dayInLines.reduce((a, l) => a + l.total, 0), [dayInLines])
  const expenseCount = useMemo(() => lines.filter(l => l.has_expense && !l.removed_at).length, [lines])
  const restOut = book === 'kitchen' ? restaurantOut : []
  const outItemCount = restOut.length + dayOutLines.length
  const isToday = day >= todayStr()

  const nameOf = (id: string) => items.find(i => i.id === id)?.name ?? ''
  const findItem = (name: string) => mine.find(i => i.name.toLowerCase() === name.trim().toLowerCase())
  const failed = (msg: string) => () => { showToast(msg, 'error'); void reload() }
  const lit = (ids: string[]) => { setFlash(ids); setTimeout(() => setFlash([]), 1300) }

  // ── Stock In Actions ─────────────────────────────────────────────────────────
  const handleSaveIn = async (name: string, amount: number, unit: StockUnit, total: number) => {
    const now = new Date().toISOString()
    const existing = findItem(name)
    const tmpId = `tmp-in-${Date.now()}`
    const itemId = existing?.id ?? `new-${name}`

    setLines(ls => [{
      id: tmpId, book, item_id: itemId, bought_on: day, total, amount, unit,
      counted: existing?.unit === unit, has_expense: expensesOn, removed_at: null, created_at: now,
    }, ...ls])

    setItems(is => {
      if (existing) {
        return existing.unit === unit
          ? is.map(i => i.id === existing.id ? { ...i, quantity: Math.round((i.quantity + amount) * 100) / 100 } : i)
          : is
      }
      return [...is, { id: itemId, name, book, quantity: amount, unit, checked_at: null, created_at: now }]
    })

    setSheet(null)
    lit([tmpId, itemId])
    try {
      const saved = await writeStockIn(book, day, [{ item: name, total, amount, unit }])
      void reload()
      const line = saved[0]
      if (line) {
        lit([line.id])
        setUndoBanner({
          msg: `Added ${name} (+${fmtQty(amount)} ${unit})` + (expensesOn ? ` & ${peso(total)} to Expenses` : ''),
          run: () => {
            setUndoBanner(null)
            setLines(ls => ls.map(l => l.id === line.id ? { ...l, removed_at: new Date().toISOString() } : l))
            void removeStockIn(line.id).then(() => reload(), failed('Could not undo. Try again.'))
          },
        })
      }
    } catch {
      showToast('Not saved. Check the line and try again.', 'error')
      void reload()
    }
  }

  const handleEditIn = (line: StockInLine, amount: number, unit: StockUnit, total: number) => {
    const old = { total: line.total, amount: line.amount, unit: line.unit, bought_on: line.bought_on }
    const next = { total, amount, unit, bought_on: line.bought_on }
    setLines(ls => ls.map(x => x.id === line.id ? { ...x, ...next } : x))
    setSheet(null)
    lit([line.id])
    void fixStockIn(line.id, next).then(() => reload(), failed('Not updated. Try again.'))
    setUndoBanner({
      msg: `${nameOf(line.item_id)} updated`,
      run: () => {
        setUndoBanner(null)
        setLines(ls => ls.map(x => x.id === line.id ? { ...x, ...old } : x))
        void fixStockIn(line.id, old).then(() => reload(), failed('Could not undo. Try again.'))
      },
    })
  }

  const handleRemoveIn = (line: StockInLine) => {
    setLines(ls => ls.map(x => x.id === line.id ? { ...x, removed_at: new Date().toISOString() } : x))
    setSheet(null)
    void removeStockIn(line.id).then(() => reload(), failed('Not removed. Try again.'))
    setUndoBanner({
      msg: `Removed ${nameOf(line.item_id)} from Stock In` + (line.has_expense ? ' & Expenses' : ''),
      run: () => {
        setUndoBanner(null)
        setLines(ls => ls.map(x => x.id === line.id ? { ...x, removed_at: null } : x))
        void restoreStockIn(line.id).then(() => reload(), failed('Could not undo. Try again.'))
      },
    })
  }

  // ── Stock Out Actions ────────────────────────────────────────────────────────
  const handleSaveOut = async (item: BookItem, amount: number, note: string) => {
    const now = new Date().toISOString()
    const tmpId = `tmp-out-${Date.now()}`
    setOutLines(os => [{
      id: tmpId, book, item_id: item.id, used_on: day, amount, unit: item.unit,
      note, counted: true, removed_at: null, created_at: now,
    }, ...os])
    setItems(is => is.map(i => i.id === item.id ? { ...i, quantity: Math.max(0, Math.round((i.quantity - amount) * 100) / 100) } : i))
    setSheet(null)
    lit([tmpId, item.id])

    try {
      const saved = await writeStockOut(book, item.id, day, amount, item.unit, note)
      void reload()
      lit([saved.id])
      setUndoBanner({
        msg: `Wrote ${item.name} (−${fmtQty(amount)} ${item.unit}) on Stock Out`,
        run: () => {
          setUndoBanner(null)
          setOutLines(os => os.map(o => o.id === saved.id ? { ...o, removed_at: new Date().toISOString() } : o))
          void removeStockOut(saved.id).then(() => reload(), failed('Could not undo. Try again.'))
        },
      })
    } catch {
      showToast('Not saved. Try again.', 'error')
      void reload()
    }
  }

  const handleEditOut = (line: StockOutLine, amount: number, note: string) => {
    const old = { amount: line.amount, note: line.note }
    setOutLines(os => os.map(x => x.id === line.id ? { ...x, amount, note } : x))
    setSheet(null)
    lit([line.id])
    void fixStockOut(line.id, { amount, note }).then(() => reload(), failed('Not updated. Try again.'))
    setUndoBanner({
      msg: `${nameOf(line.item_id)} updated`,
      run: () => {
        setUndoBanner(null)
        setOutLines(os => os.map(x => x.id === line.id ? { ...x, ...old } : x))
        void fixStockOut(line.id, old).then(() => reload(), failed('Could not undo. Try again.'))
      },
    })
  }

  const handleRemoveOut = (line: StockOutLine) => {
    setOutLines(os => os.map(x => x.id === line.id ? { ...x, removed_at: new Date().toISOString() } : x))
    setSheet(null)
    void removeStockOut(line.id).then(() => reload(), failed('Not removed. Try again.'))
    setUndoBanner({
      msg: `Removed ${nameOf(line.item_id)} from Stock Out`,
      run: () => {
        setUndoBanner(null)
        setOutLines(os => os.map(x => x.id === line.id ? { ...x, removed_at: null } : x))
        void restoreStockOut(line.id).then(() => reload(), failed('Could not undo. Try again.'))
      },
    })
  }

  // ── On Shelf Check & Expenses Switch ─────────────────────────────────────────
  const commitCheck = (it: BookItem, v: number, unit: StockUnit, note = '') => {
    const old = { quantity: it.quantity, unit: it.unit, checked_at: it.checked_at, gap: gaps[it.id] }
    const showGap = unit === it.unit && v !== it.quantity && !boughtOtherSince(it, lines)
    const trimmedNote = note.trim()

    setItems(is => is.map(i => i.id === it.id ? { ...i, quantity: v, unit, checked_at: new Date().toISOString() } : i))
    setGaps(g => {
      const n = { ...g }
      if (showGap) n[it.id] = { d: v - it.quantity, unit, note: trimmedNote }
      else delete n[it.id]
      return n
    })
    setChecking(null)
    lit([it.id])

    setStockCount(it.id, v, unit).then(mv => {
      if (showGap && mv && trimmedNote) void setCountNote(mv, trimmedNote).catch(failed('The note was not saved.'))
    }, failed(`${it.name} was not saved. Try checking again.`))

    const same = unit === old.unit && v === old.quantity
    setUndoBanner({
      msg: same ? `${it.name} confirmed at ${fmtQty(v)} ${unit}` : `${it.name} checked at ${fmtQty(v)} ${unit}`,
      run: () => {
        setUndoBanner(null)
        setItems(is => is.map(i => i.id === it.id ? { ...i, quantity: old.quantity, unit: old.unit, checked_at: old.checked_at } : i))
        setGaps(g => {
          const n = { ...g }
          if (old.gap) n[it.id] = old.gap
          else delete n[it.id]
          return n
        })
        void setStockCount(it.id, old.quantity, old.unit, old.checked_at).then(() => reload(), failed('Could not undo. Try again.'))
      },
    })
  }

  const turnExpenses = (on: boolean) => {
    setExpensesOn(on)
    void setStockInExpenses(on).then(n => {
      void reload()
      setUndoBanner({
        msg: on
          ? (n ? `Auto-add to Expenses turned on · ${n} synced` : 'Auto-add to Expenses turned on')
          : `Auto-add to Expenses turned off · ${n} taken back`,
        run: () => { setUndoBanner(null); turnExpenses(!on) },
      })
    }, failed('The switch was not saved. Try again.'))
  }

  const unitItem = mine.find(i => i.id === unitFor)

  return (
    <div className="font-sans text-main">
      <div className="bg-card border border-soft rounded-2xl overflow-clip shadow-soft">
        {/* 1. Whisper-Quiet 46px Single-Row Header */}
        <div className="h-[46px] bg-ink-900 text-chrome-text px-3.5 flex items-center justify-between gap-2">
          <div role="group" aria-label="Book"
            className="relative inline-flex items-center gap-3.5 shrink-0"
            onClick={() => markSeen('inventory-logbook')}>
            {BOOKS.map(b => (
              <button key={b.id} type="button" aria-pressed={b.id === book}
                onClick={() => { setBook(b.id); setChecking(null); setExpandedRestId(null); setMoreOpen(false) }}
                className={'relative h-[46px] px-1 text-[14px] cursor-pointer transition-colors ' + (
                  b.id === book ? 'text-chrome-text font-bold' : 'text-[#8E8A82] font-semibold hover:text-[#D6D1C7]'
                )}>
                {b.label}
                {b.id === book && <span className="absolute left-0 right-0 bottom-0 h-[2px] bg-gold-400" />}
              </button>
            ))}
            <NewTag id="inventory-logbook" />
          </div>

          <div ref={moreRef} className="flex items-center gap-3.5 relative shrink-0">
            {([['logbook', 'Logbook'], ['shelf', 'Shelf']] as const).map(([v, label]) => (
              <button key={v} type="button" aria-pressed={view === v}
                onClick={() => { setView(v); setMoreOpen(false) }}
                className={'relative h-[46px] px-1 text-[13px] cursor-pointer transition-colors ' + (
                  view === v ? 'text-chrome-text font-bold' : 'text-[#8E8A82] font-semibold hover:text-[#D6D1C7]'
                )}>
                {label}
                {view === v && <span className="absolute left-0 right-0 bottom-0 h-[1.5px] bg-chrome-text/55" />}
              </button>
            ))}
            <button type="button" aria-label="More options" aria-expanded={moreOpen}
              onClick={() => { setMoreOpen(o => !o); setAskingExpOff(false) }}
              className="w-8 h-[46px] text-[#8E8A82] hover:text-chrome-text grid place-items-center cursor-pointer">
              <MoreHorizontal className="w-4 h-4" />
            </button>

            {moreOpen && (
              <div className="absolute right-0 top-[calc(100%+8px)] w-[290px] bg-card text-main border border-soft rounded-xl p-1.5 z-40 shadow-softLg">
                <button type="button"
                  className="flex gap-2.5 items-start p-2.5 rounded-lg w-full text-left text-[13.5px] font-semibold hover:bg-page cursor-pointer"
                  onClick={() => {
                    if (!expensesOn) { turnExpenses(true); setMoreOpen(false) }
                    else if (expenseCount === 0) { turnExpenses(false); setMoreOpen(false) }
                    else setAskingExpOff(true)
                  }}>
                  <span className="pt-0.5"><Switch on={expensesOn} /></span>
                  <span>
                    <span className="block">Auto-add to Expenses</span>
                    <span className="block text-[12px] font-normal text-muted mt-0.5">
                      {expensesOn ? `Stock In also records in Today's Money (${expenseCount} synced)` : 'Off — inventory only'}
                    </span>
                  </span>
                </button>
                {askingExpOff && (
                  <div className="mx-1.5 mb-1.5 p-2.5 rounded-[10px] bg-danger-50 border border-danger-200 text-[13px] flex flex-col gap-2">
                    <span>Take back <b>{expenseCount}</b> expense{expenseCount === 1 ? '' : 's'} from Today's Money?</span>
                    <div className="flex gap-2">
                      <button type="button" onClick={() => { turnExpenses(false); setMoreOpen(false); setAskingExpOff(false) }}
                        className="px-3 py-1.5 rounded-lg bg-danger-500 text-white text-xs font-bold cursor-pointer">Turn off</button>
                      <button type="button" onClick={() => setAskingExpOff(false)}
                        className="px-3 py-1.5 rounded-lg border border-soft bg-card text-main text-xs font-semibold cursor-pointer">Keep on</button>
                    </div>
                  </div>
                )}
                <button type="button" onClick={() => { setMoreOpen(false); setPrinting(true); setTimeout(() => { window.print(); setPrinting(false) }, 60) }}
                  className="flex items-center gap-2 p-2.5 rounded-lg w-full text-left text-[13.5px] font-semibold hover:bg-page cursor-pointer">
                  <Printer className="w-4 h-4 text-muted" />
                  <span>Print a count sheet</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* 2. Page-Turner Day Strip (centered on desktop, spaced on phone) */}
        {view === 'logbook' && (
          <>
            <div className="h-12 bg-page border-b border-soft px-2 flex items-center justify-between sm:justify-center sm:gap-4">
              <button type="button" aria-label="Previous day" onClick={() => setDay(d => shiftDay(d, -1))}
                className="min-w-[44px] h-[44px] sm:h-9 sm:px-3 sm:bg-card sm:border sm:border-soft rounded-[10px] flex items-center justify-center text-lg sm:text-[13px] font-bold text-main hover:border-gold-400 cursor-pointer">
                <span className="sm:hidden">‹</span>
                <span className="hidden sm:inline">← Previous day</span>
              </button>
              <div className="font-display text-[14.5px] font-bold text-main">{dayLabel(day)}</div>
              <button type="button" aria-label="Next day" disabled={isToday} onClick={() => setDay(d => shiftDay(d, 1))}
                className="min-w-[44px] h-[44px] sm:h-9 sm:px-3 sm:bg-card sm:border sm:border-soft rounded-[10px] flex items-center justify-center text-lg sm:text-[13px] font-bold text-main hover:border-gold-400 cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed">
                <span className="sm:hidden">›</span>
                <span className="hidden sm:inline">Next day →</span>
              </button>
            </div>

            {/* 3. Connected Paper-Sheet Book Tabs (Mobile only) */}
            <div className="sm:hidden flex items-end gap-1.5 px-2.5 pt-2 bg-[#EFEBE3] border-b border-soft">
              <button type="button" onClick={() => setMobilePage('in')}
                className={'flex-1 min-h-[46px] px-2.5 py-2 rounded-t-xl border flex items-center justify-center gap-1.5 text-[13.5px] cursor-pointer transition-colors ' + (
                  mobilePage === 'in'
                    ? 'bg-card text-main font-bold border-soft border-b-card -mb-px shadow-[inset_0_2.5px_0_#D0AB60]'
                    : 'bg-transparent text-[#7A756C] font-semibold border-transparent hover:bg-card/45'
                )}>
                <span>Stock In</span>
                <span className="font-display text-[12.5px] font-bold text-emerald-700 tabular-nums">{peso(daySpend)}</span>
              </button>
              <span className="self-center mb-1 opacity-85 pointer-events-none shrink-0" aria-hidden="true">
                <svg width="20" height="14" viewBox="0 0 20 14" fill="none">
                  <path d="M1.5 2.5C1.5 1.95 1.95 1.5 2.5 1.5H8.5C9.33 1.5 10 2.17 10 3V12.5C9.3 11.9 8.4 11.6 7.4 11.6H2.5C1.95 11.6 1.5 11.15 1.5 10.6V2.5Z"
                    fill={mobilePage === 'in' ? '#D0AB60' : 'none'} fillOpacity={mobilePage === 'in' ? '0.45' : '0'} stroke="#6E6E6E" strokeWidth="1.3" />
                  <path d="M18.5 2.5C18.5 1.95 18.05 1.5 17.5 1.5H11.5C10.67 1.5 10 2.17 10 3V12.5C10.7 11.9 11.6 11.6 12.6 11.6H17.5C18.05 11.6 18.5 11.15 18.5 10.6V2.5Z"
                    fill={mobilePage === 'out' ? '#D0AB60' : 'none'} fillOpacity={mobilePage === 'out' ? '0.45' : '0'} stroke="#6E6E6E" strokeWidth="1.3" />
                </svg>
              </span>
              <button type="button" onClick={() => setMobilePage('out')}
                className={'flex-1 min-h-[46px] px-2.5 py-2 rounded-t-xl border flex items-center justify-center gap-1.5 text-[13.5px] cursor-pointer transition-colors ' + (
                  mobilePage === 'out'
                    ? 'bg-card text-main font-bold border-soft border-b-card -mb-px shadow-[inset_0_2.5px_0_#D0AB60]'
                    : 'bg-transparent text-[#7A756C] font-semibold border-transparent hover:bg-card/45'
                )}>
                <span>Stock Out</span>
                <span className="font-display text-[12.5px] font-bold text-muted tabular-nums">{outItemCount}</span>
              </button>
            </div>
          </>
        )}

        {/* 4. Body: Open Book Spread OR On Shelf */}
        {view === 'shelf' ? (
          <ShelfView
            book={book}
            items={mine}
            loaded={loaded}
            search={search}
            onSearch={setSearch}
            checking={checking}
            gaps={gaps}
            flash={flash}
            linkedItemIds={linkedItemIds}
            onStartCheck={it => setChecking({ id: it.id, actual: fmtQty(it.quantity), note: '' })}
            onChangeActual={v => setChecking(c => c ? { ...c, actual: v } : null)}
            onChangeNote={v => setChecking(c => c ? { ...c, note: v } : null)}
            onCancelCheck={() => setChecking(null)}
            onCommitCheck={it => {
              if (!checking) return
              const v = num(checking.actual)
              if (Number.isNaN(v) || v < 0) { showToast('Enter a valid count', 'info'); return }
              commitCheck(it, v, it.unit, checking.note)
            }}
            onUnit={id => setUnitFor(id)}
          />
        ) : (
          <div
            className="grid grid-cols-1 sm:grid-cols-2 bg-card"
            onTouchStart={e => { touchStartX.current = e.changedTouches?.[0]?.clientX ?? null }}
            onTouchEnd={e => {
              if (touchStartX.current === null) return
              const dx = (e.changedTouches?.[0]?.clientX ?? touchStartX.current) - touchStartX.current
              touchStartX.current = null
              if (dx < -50 && mobilePage === 'in') setMobilePage('out')
              if (dx > 50 && mobilePage === 'out') setMobilePage('in')
            }}>

            {/* LEFT PAGE: STOCK IN */}
            <div className={(mobilePage !== 'in' ? 'hidden sm:block ' : '') + 'p-4 sm:p-5 sm:border-r sm:border-soft sm:bg-[#FFFDF9] sm:shadow-[inset_-12px_0_20px_-16px_rgba(28,28,28,0.14)]'}>
              <div className="hidden sm:flex items-center justify-between gap-2 pb-3 mb-3.5 border-b-2 border-ink-900">
                <span className="font-display text-base font-bold">
                  Stock In · <span className="text-emerald-700 tabular-nums">{peso(daySpend)}</span>
                </span>
                <button type="button" onClick={() => setSheet({ type: 'in' })}
                  className="inline-flex items-center gap-1.5 h-11 px-4 rounded-[11px] bg-gold-400 hover:bg-gold-500 text-ink-900 text-sm font-bold cursor-pointer">
                  <Plus className="w-4 h-4" strokeWidth={2.5} /> Write Stock In
                </button>
              </div>

              {!dayInLines.length ? (
                <div className="py-10 text-center text-muted text-[14.5px]">
                  {loaded ? 'Nothing written in for this day yet.' : 'Loading…'}
                </div>
              ) : (
                <div className="divide-y divide-ink-900/10">
                  {dayInLines.map(r => {
                    const per = r.amount > 0 ? Math.round((r.total / r.amount) * 100) / 100 : 0
                    const pending = r.id.startsWith('tmp-')
                    return (
                      <button key={r.id} type="button"
                        onClick={() => { if (!pending) setSheet({ type: 'editIn', line: r }) }}
                        className={'group w-full min-h-[56px] py-3 px-1.5 flex items-center justify-between gap-3 text-left rounded-lg hover:bg-[#FAF6EE] active:bg-gold-100/50 cursor-pointer transition-colors ' + (flash.includes(r.id) ? 'animate-[inv-flash_1.2s_ease]' : '')}>
                        <div className="min-w-0 flex-1">
                          <div className="text-[15.5px] font-bold text-main truncate">{nameOf(r.item_id) || '…'}</div>
                          <div className="text-[12.5px] text-muted mt-0.5 tabular-nums">
                            {peso(per)}/{r.unit === 'kg' ? 'kg' : 'pc'} · {fmtTime(r.created_at)}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0 text-right">
                          <div>
                            <div className="font-display text-base font-bold text-emerald-700 tabular-nums">+{fmtQty(r.amount)} {r.unit}</div>
                            <div className="text-[12.5px] text-muted tabular-nums">{peso(r.total)}</div>
                          </div>
                          <span className="hidden sm:group-hover:inline text-xs font-bold text-gold-800">Edit</span>
                          <span className="text-[#A8A39A] sm:group-hover:text-gold-800 text-lg leading-none">›</span>
                        </div>
                      </button>
                    )
                  })}
                </div>
              )}
            </div>

            {/* RIGHT PAGE: STOCK OUT */}
            <div className={(mobilePage !== 'out' ? 'hidden sm:block ' : '') + 'p-4 sm:p-5 sm:shadow-[inset_12px_0_20px_-16px_rgba(28,28,28,0.10)]'}>
              <div className="hidden sm:flex items-center justify-between gap-2 pb-3 mb-3.5 border-b-2 border-ink-900">
                <span className="font-display text-base font-bold">Stock Out</span>
                <button type="button" onClick={() => setSheet({ type: 'out' })}
                  className="inline-flex items-center gap-1.5 h-11 px-4 rounded-[11px] bg-ink-900 hover:bg-ink-800 text-chrome-text text-sm font-bold cursor-pointer">
                  <Plus className="w-4 h-4" strokeWidth={2.5} /> Write Stock Out
                </button>
              </div>

              {book === 'kitchen' && (
                <div className="bg-[#FCF8EE] border border-gold-400/45 rounded-[14px] p-3 mb-4">
                  <div className="text-[13px] font-bold text-gold-800 mb-1">From Restaurant</div>
                  {!restOut.length ? (
                    <div className="text-[13.5px] text-muted py-1">No Restaurant sales yet.</div>
                  ) : (
                    <div className="divide-y divide-ink-900/10">
                      {restOut.map((r: RestaurantOutGroup) => {
                        const exp = expandedRestId === r.item_id
                        return (
                          <div key={r.item_id}>
                            <button type="button"
                              onClick={() => setExpandedRestId(exp ? null : r.item_id)}
                              className="w-full min-h-[52px] py-2.5 px-1 flex items-center justify-between gap-3 text-left rounded-lg hover:bg-gold-100/50 cursor-pointer">
                              <div className="min-w-0 flex-1">
                                <div className="text-[15.5px] font-bold text-main truncate">{r.item_name}</div>
                                <div className="text-[12.5px] text-muted mt-0.5 flex items-center gap-1">
                                  <span>{r.orders.length} order{r.orders.length === 1 ? '' : 's'}</span>
                                  <span>{exp ? '▴' : '▾'}</span>
                                </div>
                              </div>
                              <div className="font-display text-base font-bold text-danger-500 tabular-nums whitespace-nowrap">
                                −{fmtQty(r.total_qty)} {r.unit}
                              </div>
                            </button>
                            {exp && (
                              <div className="mb-2 px-3 py-2 bg-card border border-soft rounded-[10px] text-[13px] text-muted space-y-1">
                                {r.orders.map((o, idx) => (
                                  <div key={idx} className="flex justify-between gap-2">
                                    <span className="truncate">{o.ref}{o.dish ? ` · ${o.dish}` : ''} · {fmtTime(o.at)}</span>
                                    <b className="text-main tabular-nums shrink-0">−{fmtQty(o.qty)} {r.unit}</b>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              )}

              <div className="text-[13px] font-bold text-muted mb-1.5">Taken out by staff</div>
              {!dayOutLines.length ? (
                <div className="py-6 text-center text-muted text-[14.5px]">Nothing written out yet.</div>
              ) : (
                <div className="divide-y divide-ink-900/10">
                  {dayOutLines.map(r => {
                    const pending = r.id.startsWith('tmp-')
                    return (
                      <button key={r.id} type="button"
                        onClick={() => { if (!pending) setSheet({ type: 'editOut', line: r }) }}
                        className={'group w-full min-h-[56px] py-3 px-1.5 flex items-center justify-between gap-3 text-left rounded-lg hover:bg-[#FAF6EE] active:bg-gold-100/50 cursor-pointer transition-colors ' + (flash.includes(r.id) ? 'animate-[inv-flash_1.2s_ease]' : '')}>
                        <div className="min-w-0 flex-1">
                          <div className="text-[15.5px] font-bold text-main truncate">{nameOf(r.item_id) || '…'}</div>
                          <div className="text-[12.5px] text-muted mt-0.5 truncate">
                            {r.note || 'Taken out'} · {fmtTime(r.created_at)}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <div className="font-display text-base font-bold text-danger-500 tabular-nums whitespace-nowrap">
                            −{fmtQty(r.amount)} {r.unit}
                          </div>
                          <span className="hidden sm:group-hover:inline text-xs font-bold text-gold-800">Edit</span>
                          <span className="text-[#A8A39A] sm:group-hover:text-gold-800 text-lg leading-none">›</span>
                        </div>
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Sticky Undo Banner */}
        {undoBanner && (
          <div className="sticky bottom-0 z-20 flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-ink-900 text-chrome-text border-t border-ink-700 text-[13.5px]">
            <span className="inline-flex items-center gap-1.5">
              <Check className="w-4 h-4 text-gold-400 shrink-0" strokeWidth={2.5} />
              <span>{undoBanner.msg}</span>
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button type="button" onClick={undoBanner.run}
                className="px-3 py-1 rounded-lg bg-gold-400 hover:bg-gold-500 text-ink-900 text-[13px] font-bold cursor-pointer">
                Undo
              </button>
              <button type="button" onClick={() => setUndoBanner(null)}
                className="px-2.5 py-1 rounded-lg border border-ink-600 text-[#CFCBC2] hover:text-white text-xs font-semibold cursor-pointer">
                Dismiss
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 5. Pinned 52px Thumb-Zone Bottom Bar (Mobile only) */}
      {view === 'logbook' && (
        <div className="sm:hidden sticky bottom-[calc(64px+env(safe-area-inset-bottom,0px))] z-10 flex pt-3">
          {mobilePage === 'in' ? (
            <button type="button" onClick={() => setSheet({ type: 'in' })}
              className="flex-1 h-[52px] rounded-[14px] bg-gold-400 hover:bg-gold-500 text-ink-900 font-display font-bold text-[15px] shadow-softLg cursor-pointer">
              + Write Stock In
            </button>
          ) : (
            <button type="button" onClick={() => setSheet({ type: 'out' })}
              className="flex-1 h-[52px] rounded-[14px] bg-ink-900 hover:bg-ink-800 text-chrome-text font-display font-bold text-[15px] shadow-softLg cursor-pointer">
              + Write Stock Out
            </button>
          )}
        </div>
      )}

      {/* Sheets */}
      {sheet?.type === 'in' && (
        <WriteInSheet
          book={book}
          items={mine}
          expensesOn={expensesOn}
          onClose={() => setSheet(null)}
          onSave={handleSaveIn}
        />
      )}
      {sheet?.type === 'out' && (
        <WriteOutSheet
          book={book}
          items={mine}
          linkedItemIds={linkedItemIds}
          onClose={() => setSheet(null)}
          onSave={handleSaveOut}
        />
      )}
      {sheet?.type === 'editIn' && (
        <EditInSheet
          line={sheet.line}
          itemName={nameOf(sheet.line.item_id)}
          onClose={() => setSheet(null)}
          onSave={(a, u, t) => handleEditIn(sheet.line, a, u, t)}
          onRemove={() => handleRemoveIn(sheet.line)}
        />
      )}
      {sheet?.type === 'editOut' && (
        <EditOutSheet
          line={sheet.line}
          itemName={nameOf(sheet.line.item_id)}
          onClose={() => setSheet(null)}
          onSave={(a, n) => handleEditOut(sheet.line, a, n)}
          onRemove={() => handleRemoveOut(sheet.line)}
        />
      )}
      {unitItem && (
        <UnitPop item={unitItem} onClose={() => setUnitFor(null)} onDone={(v, u) => { setUnitFor(null); commitCheck(unitItem, v, u) }} />
      )}
      {printing && createPortal(<CountSheet book={book} items={mine} />, document.body)}
    </div>
  )
}

// ── Write Stock In Sheet (PaperSlip-style floating autofill, blank defaults) ─

function WriteInSheet({ book, items, expensesOn, onClose, onSave }: {
  book: Book
  items: BookItem[]
  expensesOn: boolean
  onClose: () => void
  onSave: (name: string, amount: number, unit: StockUnit, total: number) => void
}) {
  const [name, setName] = useState('')
  const [qty, setQty] = useState('')
  const [unit, setUnit] = useState<StockUnit>('kg')
  const [total, setTotal] = useState('')
  const [showPop, setShowPop] = useState(false)
  const [error, setError] = useState('')
  const nameRef = useRef<HTMLInputElement>(null)
  const qtyRef = useRef<HTMLInputElement>(null)

  useEffect(() => { nameRef.current?.focus() }, [])

  const trimmed = name.trim()
  const exact = items.find(i => i.name.toLowerCase() === trimmed.toLowerCase())
  const hits = useMemo(() => {
    const q = trimmed.toLowerCase()
    if (!q) return items.slice(0, 5)
    const wordMatch = (it: BookItem) => it.name.toLowerCase().split(/[\s-]+/).some(w => w.startsWith(q))
    return items.filter(i => i.name.toLowerCase().includes(q)).sort((a, b) => Number(wordMatch(b)) - Number(wordMatch(a))).slice(0, 5)
  }, [items, trimmed])

  const pick = (it: BookItem) => {
    setName(it.name)
    setUnit(it.unit)
    setShowPop(false)
    setError('')
    qtyRef.current?.focus()
  }

  const submit = () => {
    const q = num(qty)
    const t = num(total)
    if (!trimmed) { setError('Type an item name.'); nameRef.current?.focus(); return }
    if (!(q > 0)) { setError('Type how many you bought.'); qtyRef.current?.focus(); return }
    if (!(t > 0)) { setError('Type how much you spent.'); return }
    onSave(trimmed, q, unit, t)
  }

  return createPortal(
    <div className="fixed inset-0 z-50 bg-ink-900/50 flex items-end sm:items-center justify-center sm:p-4"
      onPointerDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div role="dialog" aria-label="Write Stock In"
        className="bg-card w-full max-w-[440px] rounded-t-[22px] sm:rounded-2xl p-4 pb-[calc(20px+env(safe-area-inset-bottom,0px))] sm:pb-5 font-sans text-main shadow-softLg">
        <div className="sm:hidden w-9 h-1 rounded-full bg-ink-300 mx-auto mb-3" />
        <div className="flex items-center justify-between mb-3.5">
          <h4 className="font-display font-bold text-[16.5px]">Write Stock In · {book === 'kitchen' ? 'Kitchen' : 'Hotel'}</h4>
          <button type="button" onClick={onClose} aria-label="Close"
            className="w-10 h-10 rounded-[10px] bg-softbg grid place-items-center text-main cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-3">
          <div>
            <label className="block text-[13px] font-bold text-muted mb-1">Item name</label>
            <div className="relative">
              <input ref={nameRef} value={name} autoComplete="off" placeholder="Type any item name…"
                onFocus={() => setShowPop(true)}
                onBlur={() => setTimeout(() => setShowPop(false), 120)}
                onChange={e => {
                  const v = e.target.value
                  setName(v)
                  setShowPop(true)
                  setError('')
                  const m = items.find(i => i.name.toLowerCase() === v.trim().toLowerCase())
                  if (m) setUnit(m.unit)
                }}
                onKeyDown={e => {
                  if (e.key === 'Escape') setShowPop(false)
                  else if (e.key === 'Enter') {
                    e.preventDefault()
                    if (trimmed && hits[0]) pick(hits[0])
                    else if (trimmed) { setShowPop(false); qtyRef.current?.focus() }
                  }
                }}
                className={inputCls} />
              {showPop && (hits.length > 0 || (trimmed && !exact)) && (
                <div role="listbox" className="absolute left-0 right-0 top-[calc(100%+4px)] z-30 max-h-[200px] overflow-y-auto bg-card border border-soft rounded-xl shadow-softLg p-1">
                  {hits.map((it, i) => (
                    <button key={it.id} type="button" onMouseDown={e => e.preventDefault()} onClick={() => pick(it)}
                      className={'w-full min-h-[46px] flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-left text-[15px] font-semibold cursor-pointer ' + (i === 0 ? 'bg-gold-100' : 'hover:bg-gold-100')}>
                      <span className="truncate">{it.name}</span>
                      <small className="text-[12.5px] text-muted shrink-0 tabular-nums">{fmtQty(it.quantity)} {it.unit}</small>
                    </button>
                  ))}
                  {trimmed && !exact && (
                    <button type="button" onMouseDown={e => e.preventDefault()}
                      onClick={() => { setShowPop(false); qtyRef.current?.focus() }}
                      className={'w-full min-h-[46px] flex items-center px-3 py-2 rounded-lg text-left text-[15px] font-semibold text-muted cursor-pointer ' + (hits.length === 0 ? 'bg-gold-100' : 'hover:bg-gold-100')}>
                      “{trimmed}” — add as new item
                    </button>
                  )}
                </div>
              )}
            </div>
            {trimmed && (
              <div className="mt-1.5">
                {exact ? (
                  <span className="inline-flex px-2.5 py-0.5 rounded-full text-[11.5px] font-bold bg-softbg text-main">
                    In {book === 'kitchen' ? 'Kitchen' : 'Hotel'} · counted in {exact.unit}
                  </span>
                ) : (
                  <span className="inline-flex px-2.5 py-0.5 rounded-full text-[11.5px] font-bold bg-emerald-50 text-emerald-700">
                    New item — will be added to {book === 'kitchen' ? 'Kitchen' : 'Hotel'}
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[13px] font-bold text-muted mb-1">How many</label>
              <input ref={qtyRef} value={qty} inputMode="decimal" placeholder="e.g. 5"
                onChange={e => { setQty(e.target.value); setError('') }}
                className={inputCls + ' tabular-nums'} />
            </div>
            <div>
              <label className="block text-[13px] font-bold text-muted mb-1">Unit</label>
              <UnitSeg unit={unit} onPick={setUnit} />
            </div>
          </div>

          <div>
            <label className="block text-[13px] font-bold text-muted mb-1">Total spent (₱)</label>
            <input value={total} inputMode="decimal" placeholder="e.g. 650"
              onChange={e => { setTotal(e.target.value); setError('') }}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); submit() } }}
              className={inputCls + ' tabular-nums'} />
          </div>

          {expensesOn && (
            <p className="text-[12.5px] font-semibold text-emerald-700">
              ✓ Also adds to {book === 'kitchen' ? 'Resto Expenses' : 'Pension House Expense'}
            </p>
          )}
          {error && <p role="alert" className="text-[13px] font-bold text-danger-500">{error}</p>}

          <button type="button" onClick={submit}
            className="w-full h-[52px] rounded-[14px] bg-gold-400 hover:bg-gold-500 text-ink-900 font-display font-bold text-[15px] cursor-pointer">
            Save to Stock In
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

// ── Write Stock Out Sheet (explicit pick, double-count warning, reason chips) ─

function WriteOutSheet({ book, items, linkedItemIds, onClose, onSave }: {
  book: Book
  items: BookItem[]
  linkedItemIds: Set<string>
  onClose: () => void
  onSave: (item: BookItem, amount: number, note: string) => void
}) {
  const reasons = book === 'kitchen'
    ? ['Kitchen cooking', 'Broken or spoiled', 'Staff meal']
    : ['Rooms & housekeeping', 'Broken or spoiled', 'Staff use']

  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState<BookItem | null>(null)
  const [qty, setQty] = useState('')
  const [note, setNote] = useState(reasons[0])
  const [showPop, setShowPop] = useState(false)
  const [error, setError] = useState('')
  const nameRef = useRef<HTMLInputElement>(null)
  const qtyRef = useRef<HTMLInputElement>(null)

  useEffect(() => { nameRef.current?.focus() }, [])

  const hits = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return items.slice(0, 6)
    const wordMatch = (it: BookItem) => it.name.toLowerCase().split(/[\s-]+/).some(w => w.startsWith(q))
    return items.filter(i => i.name.toLowerCase().includes(q)).sort((a, b) => Number(wordMatch(b)) - Number(wordMatch(a))).slice(0, 6)
  }, [items, query])

  const selected = picked || items.find(i => i.name.toLowerCase() === query.trim().toLowerCase()) || null
  const isLinked = selected ? linkedItemIds.has(selected.id) : false

  const pick = (it: BookItem) => {
    setPicked(it)
    setQuery(it.name)
    setShowPop(false)
    setError('')
    if (linkedItemIds.has(it.id) && note === 'Kitchen cooking') setNote('Broken or spoiled')
    qtyRef.current?.focus()
  }

  const submit = () => {
    if (!selected) { setError('Pick an item from the list.'); nameRef.current?.focus(); return }
    const q = num(qty)
    if (!(q > 0)) { setError('Type how many were taken out.'); qtyRef.current?.focus(); return }
    onSave(selected, q, note.trim() || 'Taken out')
  }

  return createPortal(
    <div className="fixed inset-0 z-50 bg-ink-900/50 flex items-end sm:items-center justify-center sm:p-4"
      onPointerDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div role="dialog" aria-label="Write Stock Out"
        className="bg-card w-full max-w-[440px] rounded-t-[22px] sm:rounded-2xl p-4 pb-[calc(20px+env(safe-area-inset-bottom,0px))] sm:pb-5 font-sans text-main shadow-softLg">
        <div className="sm:hidden w-9 h-1 rounded-full bg-ink-300 mx-auto mb-3" />
        <div className="flex items-center justify-between mb-3.5">
          <h4 className="font-display font-bold text-[16.5px]">Write Stock Out · {book === 'kitchen' ? 'Kitchen' : 'Hotel'}</h4>
          <button type="button" onClick={onClose} aria-label="Close"
            className="w-10 h-10 rounded-[10px] bg-softbg grid place-items-center text-main cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-3">
          <div>
            <label className="block text-[13px] font-bold text-muted mb-1">Item</label>
            <div className="relative">
              <input ref={nameRef} value={query} autoComplete="off" placeholder="Search item…"
                onFocus={() => setShowPop(true)}
                onBlur={() => setTimeout(() => setShowPop(false), 120)}
                onChange={e => { setQuery(e.target.value); setPicked(null); setShowPop(true); setError('') }}
                onKeyDown={e => {
                  if (e.key === 'Escape') setShowPop(false)
                  else if (e.key === 'Enter' && hits[0]) { e.preventDefault(); pick(hits[0]) }
                }}
                className={inputCls} />
              {showPop && hits.length > 0 && (
                <div role="listbox" className="absolute left-0 right-0 top-[calc(100%+4px)] z-30 max-h-[200px] overflow-y-auto bg-card border border-soft rounded-xl shadow-softLg p-1">
                  {hits.map((it, i) => (
                    <button key={it.id} type="button" onMouseDown={e => e.preventDefault()} onClick={() => pick(it)}
                      className={'w-full min-h-[46px] flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-left text-[15px] font-semibold cursor-pointer ' + (i === 0 ? 'bg-gold-100' : 'hover:bg-gold-100')}>
                      <span className="truncate">{it.name}</span>
                      <small className="text-[12.5px] text-muted shrink-0 tabular-nums">{fmtQty(it.quantity)} {it.unit}</small>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {isLinked && selected && (
            <div className="p-2.5 rounded-xl bg-gold-100 border border-gold-400 text-gold-800 text-[13px] leading-snug">
              <b>{selected.name}</b> is already taken out when sold in the Restaurant. Only write it here if broken, spoiled, or for staff.
            </div>
          )}

          <div>
            <label className="block text-[13px] font-bold text-muted mb-1">
              How many taken out{selected ? ` (${selected.unit})` : ''}
            </label>
            <input ref={qtyRef} value={qty} inputMode="decimal" placeholder="e.g. 2"
              onChange={e => { setQty(e.target.value); setError('') }}
              className={inputCls + ' tabular-nums'} />
          </div>

          <div>
            <label className="block text-[13px] font-bold text-muted mb-1">Why</label>
            <div className="flex flex-wrap gap-1.5 mb-2">
              {reasons.map(rs => (
                <button key={rs} type="button" onClick={() => setNote(rs)}
                  className={'min-h-[38px] px-3 rounded-full text-[13px] border cursor-pointer ' + (
                    note === rs ? 'bg-gold-100 border-gold-400 font-bold text-main' : 'bg-page border-soft font-semibold text-main'
                  )}>
                  {rs}
                </button>
              ))}
            </div>
            <input value={note} onChange={e => setNote(e.target.value)} className={inputCls} />
          </div>

          {error && <p role="alert" className="text-[13px] font-bold text-danger-500">{error}</p>}

          <button type="button" onClick={submit}
            className="w-full h-[52px] rounded-[14px] bg-ink-900 hover:bg-ink-800 text-chrome-text font-display font-bold text-[15px] cursor-pointer">
            Save to Stock Out
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

// ── Edit Sheets (Stock In & Stock Out) ───────────────────────────────────────

function EditInSheet({ line, itemName, onClose, onSave, onRemove }: {
  line: StockInLine
  itemName: string
  onClose: () => void
  onSave: (amount: number, unit: StockUnit, total: number) => void
  onRemove: () => void
}) {
  const [amount, setAmount] = useState(fmtQty(line.amount))
  const [unit, setUnit] = useState<StockUnit>(line.unit)
  const [total, setTotal] = useState(String(line.total))
  const [error, setError] = useState('')

  const submit = () => {
    const a = num(amount)
    const t = num(total)
    if (!(a > 0)) { setError('Enter a valid quantity.'); return }
    if (!(t > 0)) { setError('Enter a valid amount.'); return }
    onSave(a, unit, t)
  }

  return createPortal(
    <div className="fixed inset-0 z-50 bg-ink-900/50 flex items-end sm:items-center justify-center sm:p-4"
      onPointerDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div role="dialog" aria-label={`Edit ${itemName}`}
        className="bg-card w-full max-w-[440px] rounded-t-[22px] sm:rounded-2xl p-4 pb-[calc(20px+env(safe-area-inset-bottom,0px))] sm:pb-5 font-sans text-main shadow-softLg">
        <div className="sm:hidden w-9 h-1 rounded-full bg-ink-300 mx-auto mb-3" />
        <div className="flex items-center justify-between mb-3.5">
          <h4 className="font-display font-bold text-[16.5px] truncate">{itemName}</h4>
          <button type="button" onClick={onClose} aria-label="Close"
            className="w-10 h-10 rounded-[10px] bg-softbg grid place-items-center text-main cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="grid grid-cols-2 gap-2.5 mb-3">
          <div>
            <label className="block text-[13px] font-bold text-muted mb-1">How many ({unit})</label>
            <input value={amount} inputMode="decimal" onChange={e => { setAmount(e.target.value); setError('') }} className={inputCls + ' tabular-nums'} />
          </div>
          <div>
            <label className="block text-[13px] font-bold text-muted mb-1">Total spent (₱)</label>
            <input value={total} inputMode="decimal" onChange={e => { setTotal(e.target.value); setError('') }} className={inputCls + ' tabular-nums'} />
          </div>
        </div>
        <div className="mb-3">
          <label className="block text-[13px] font-bold text-muted mb-1">Unit</label>
          <UnitSeg unit={unit} onPick={setUnit} />
        </div>
        {error && <p role="alert" className="text-[13px] font-bold text-danger-500 mb-2">{error}</p>}
        <button type="button" onClick={submit}
          className="w-full h-[52px] rounded-[14px] bg-gold-400 hover:bg-gold-500 text-ink-900 font-display font-bold text-[15px] cursor-pointer">
          Save changes
        </button>
        <button type="button" onClick={onRemove}
          className="w-full h-11 mt-2 rounded-xl border border-danger-200 bg-danger-50 text-danger-500 text-sm font-bold cursor-pointer">
          Remove line
        </button>
      </div>
    </div>,
    document.body,
  )
}

function EditOutSheet({ line, itemName, onClose, onSave, onRemove }: {
  line: StockOutLine
  itemName: string
  onClose: () => void
  onSave: (amount: number, note: string) => void
  onRemove: () => void
}) {
  const [amount, setAmount] = useState(fmtQty(line.amount))
  const [note, setNote] = useState(line.note)
  const [error, setError] = useState('')

  const submit = () => {
    const a = num(amount)
    if (!(a > 0)) { setError('Enter a valid quantity.'); return }
    onSave(a, note.trim() || 'Taken out')
  }

  return createPortal(
    <div className="fixed inset-0 z-50 bg-ink-900/50 flex items-end sm:items-center justify-center sm:p-4"
      onPointerDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div role="dialog" aria-label={`Edit ${itemName}`}
        className="bg-card w-full max-w-[440px] rounded-t-[22px] sm:rounded-2xl p-4 pb-[calc(20px+env(safe-area-inset-bottom,0px))] sm:pb-5 font-sans text-main shadow-softLg">
        <div className="sm:hidden w-9 h-1 rounded-full bg-ink-300 mx-auto mb-3" />
        <div className="flex items-center justify-between mb-3.5">
          <h4 className="font-display font-bold text-[16.5px] truncate">{itemName}</h4>
          <button type="button" onClick={onClose} aria-label="Close"
            className="w-10 h-10 rounded-[10px] bg-softbg grid place-items-center text-main cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="space-y-3 mb-3">
          <div>
            <label className="block text-[13px] font-bold text-muted mb-1">How many ({line.unit})</label>
            <input value={amount} inputMode="decimal" onChange={e => { setAmount(e.target.value); setError('') }} className={inputCls + ' tabular-nums'} />
          </div>
          <div>
            <label className="block text-[13px] font-bold text-muted mb-1">Why</label>
            <input value={note} onChange={e => setNote(e.target.value)} className={inputCls} />
          </div>
        </div>
        {error && <p role="alert" className="text-[13px] font-bold text-danger-500 mb-2">{error}</p>}
        <button type="button" onClick={submit}
          className="w-full h-[52px] rounded-[14px] bg-ink-900 hover:bg-ink-800 text-chrome-text font-display font-bold text-[15px] cursor-pointer">
          Save changes
        </button>
        <button type="button" onClick={onRemove}
          className="w-full h-11 mt-2 rounded-xl border border-danger-200 bg-danger-50 text-danger-500 text-sm font-bold cursor-pointer">
          Remove line
        </button>
      </div>
    </div>,
    document.body,
  )
}

// ── On Shelf View (Inline Check on Desktop, 48px Steppers on Phone) ──────────

function ShelfView({
  book, items, loaded, search, onSearch, checking, gaps, flash, linkedItemIds,
  onStartCheck, onChangeActual, onChangeNote, onCancelCheck, onCommitCheck, onUnit,
}: {
  book: Book
  items: BookItem[]
  loaded: boolean
  search: string
  onSearch: (v: string) => void
  checking: { id: string; actual: string; note: string } | null
  gaps: Record<string, Gap>
  flash: string[]
  linkedItemIds: Set<string>
  onStartCheck: (it: BookItem) => void
  onChangeActual: (v: string) => void
  onChangeNote: (v: string) => void
  onCancelCheck: () => void
  onCommitCheck: (it: BookItem) => void
  onUnit: (id: string) => void
}) {
  const actualRef = useRef<HTMLInputElement>(null)
  const checkingId = checking?.id ?? null

  useEffect(() => {
    if (checkingId && actualRef.current) { actualRef.current.focus(); actualRef.current.select() }
  }, [checkingId])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return q ? items.filter(i => i.name.toLowerCase().includes(q)) : items
  }, [items, search])

  return (
    <div>
      <div className="px-4 pt-3 pb-2 border-b border-soft bg-card">
        <input value={search} onChange={e => onSearch(e.target.value)} placeholder={`Search ${book} items…`}
          className={inputCls} />
      </div>

      {!filtered.length ? (
        <div className="py-10 px-4 text-center text-muted text-sm">
          {!loaded ? 'Loading…' : items.length === 0 ? 'Nothing in this book yet.' : 'No items match that search.'}
        </div>
      ) : (
        <div className="divide-y divide-soft">
          {filtered.map(it => {
            const days = daysSinceCheck(it)
            const isChecking = checking?.id === it.id
            const g = gaps[it.id]
            const typedNum = isChecking ? num(checking.actual) : NaN
            const validNum = isChecking && !Number.isNaN(typedNum) && typedNum >= 0
            const diff = validNum ? Math.round((typedNum - it.quantity) * 100) / 100 : 0

            const checkControls = isChecking && (
              <div className="flex items-center gap-2 mt-2.5 sm:mt-0">
                <button type="button" aria-label="Decrease by 1"
                  onClick={() => {
                    const cur = num(checking.actual)
                    onChangeActual(fmtQty(Math.max(0, Math.round(((Number.isNaN(cur) ? 0 : cur) - 1) * 100) / 100)))
                  }}
                  className="sm:hidden w-12 h-12 rounded-xl border border-soft bg-page text-xl font-bold text-main shrink-0 cursor-pointer">
                  −
                </button>
                <input ref={actualRef} value={checking.actual} inputMode="decimal" aria-label={`${it.name} actual count`}
                  onChange={e => onChangeActual(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') { e.preventDefault(); onCommitCheck(it) }
                    else if (e.key === 'Escape') { e.preventDefault(); onCancelCheck() }
                  }}
                  className="w-[82px] sm:w-[76px] h-12 sm:h-10 text-center font-display font-bold text-[17px] sm:text-[15px] tabular-nums bg-card border-[1.5px] border-gold-400 rounded-xl text-main focus:outline-none" />
                <button type="button" aria-label="Increase by 1"
                  onClick={() => {
                    const cur = num(checking.actual)
                    onChangeActual(fmtQty(Math.round(((Number.isNaN(cur) ? 0 : cur) + 1) * 100) / 100))
                  }}
                  className="sm:hidden w-12 h-12 rounded-xl border border-soft bg-page text-xl font-bold text-main shrink-0 cursor-pointer">
                  +
                </button>
                <button type="button" onClick={() => onCommitCheck(it)} disabled={!validNum}
                  className="flex-1 sm:flex-none h-12 sm:h-10 px-4 rounded-xl bg-emerald-700 text-white text-sm font-bold cursor-pointer disabled:opacity-45">
                  Save
                </button>
                <button type="button" onClick={onCancelCheck} aria-label="Cancel"
                  className="w-12 sm:w-10 h-12 sm:h-10 grid place-items-center rounded-xl border border-soft bg-card text-muted cursor-pointer">
                  <X className="w-4 h-4" />
                </button>
              </div>
            )

            return (
              <div key={it.id} className={'px-4 py-3 ' + (flash.includes(it.id) ? 'animate-[inv-flash_1.2s_ease]' : '')}>
                <div className="flex items-center justify-between gap-3 min-h-[44px]">
                  <div className="min-w-0">
                    <div className="font-bold text-[15.5px] flex items-center gap-1.5 flex-wrap">
                      <span className="truncate">{it.name}</span>
                      {linkedItemIds.has(it.id) && (
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-gold-100 text-gold-800">From Restaurant</span>
                      )}
                    </div>
                    <div className="text-[12.5px] text-muted mt-0.5 flex flex-wrap items-center gap-1.5">
                      <span>
                        {days === 0 ? 'Checked today' : days === null ? 'Not checked yet' : days === 1 ? 'Checked yesterday' : `Checked ${days}d ago`}
                      </span>
                      <span>·</span>
                      <button type="button" onClick={() => onUnit(it.id)}
                        className="text-xs font-semibold text-muted hover:text-main underline decoration-dotted underline-offset-[3px] cursor-pointer">
                        Switch unit
                      </button>
                    </div>
                  </div>

                  <div className="hidden sm:block">{isChecking && checkControls}</div>
                  {!isChecking && (
                    <button type="button" onClick={() => onStartCheck(it)}
                      className="h-10 px-3.5 rounded-[10px] border border-soft bg-page hover:border-gold-400 text-[13.5px] font-bold text-main cursor-pointer shrink-0">
                      <span className="font-display tabular-nums">{fmtQty(it.quantity)}</span> {it.unit} · Check
                    </button>
                  )}
                </div>

                <div className="sm:hidden">{isChecking && checkControls}</div>

                {isChecking && validNum && diff !== 0 && (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <span className={'text-xs font-bold px-2.5 py-0.5 rounded-full tabular-nums ' + (diff < 0 ? 'bg-danger-50 text-danger-500' : 'bg-emerald-50 text-emerald-700')}>
                      {diff < 0 ? '−' : '+'}{fmtQty(Math.abs(diff))} {it.unit}
                    </span>
                    <input value={checking.note} onChange={e => onChangeNote(e.target.value)}
                      onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); onCommitCheck(it) } }}
                      placeholder="Note, e.g. half kilo spoiled"
                      className="flex-1 min-w-[160px] text-base px-2 py-1 border-b border-soft bg-transparent focus:outline-none focus:border-gold-400" />
                  </div>
                )}

                {!isChecking && g && (
                  <div className="mt-1.5 flex items-center gap-2 text-xs text-muted">
                    <span className={'font-bold px-2 py-0.5 rounded-full tabular-nums ' + (g.d < 0 ? 'bg-danger-50 text-danger-500' : 'bg-emerald-50 text-emerald-700')}>
                      {g.d < 0 ? '−' : '+'}{fmtQty(Math.abs(g.d))} {g.unit}
                    </span>
                    <span>{g.note || 'No note added'}</span>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

// ── Shared Controls & Print ──────────────────────────────────────────────────

const Switch = ({ on }: { on: boolean }) => (
  <span className={'relative inline-block flex-none w-[38px] h-[22px] rounded-full transition-colors duration-200 ' + (on ? 'bg-emerald-700' : 'bg-ink-300')}>
    <span className={'absolute top-[3px] w-4 h-4 rounded-full bg-white transition-[left] duration-200 ' + (on ? 'left-[19px]' : 'left-[3px]')} />
  </span>
)

function UnitSeg({ unit, onPick, words = false }: { unit: StockUnit; onPick: (u: StockUnit) => void; words?: boolean }) {
  return (
    <div role="group" aria-label="Unit" className="grid grid-cols-2 bg-softbg rounded-xl p-[3px] h-12">
      {([['kg', words ? 'Kilos (kg)' : 'kg'], ['pcs', words ? 'Pieces (pcs)' : 'pcs']] as const).map(([u, label]) => (
        <button key={u} type="button" aria-pressed={unit === u} onClick={() => onPick(u)}
          className={'rounded-[9px] text-[14.5px] font-bold cursor-pointer transition-colors ' + (
            unit === u ? 'bg-ink-900 text-chrome-text' : 'text-muted hover:text-main'
          )}>
          {label}
        </button>
      ))}
    </div>
  )
}

function UnitPop({ item, onClose, onDone }: { item: BookItem; onClose: () => void; onDone: (v: number, u: StockUnit) => void }) {
  const [unit, setUnit] = useState(item.unit)
  const [val, setVal] = useState(fmtQty(item.quantity))
  const box = useRef<HTMLInputElement>(null)

  useEffect(() => { box.current?.select() }, [])
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', esc)
    return () => document.removeEventListener('keydown', esc)
  }, [onClose])

  const done = () => {
    const v = num(val)
    if (Number.isNaN(v) || v < 0) { showToast('Type how many there are now', 'info'); return }
    onDone(v, unit)
  }

  return createPortal(
    <div className="fixed inset-0 z-50 bg-ink-900/45 flex items-end sm:items-center justify-center sm:p-4"
      onPointerDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div role="dialog" aria-label={`Switch unit: ${item.name}`}
        className="bg-card w-full max-w-[420px] rounded-t-[22px] sm:rounded-2xl p-4 pb-[calc(16px+env(safe-area-inset-bottom,0px))] sm:pb-4 flex flex-col gap-3 font-sans text-main shadow-softLg">
        <div className="flex items-center justify-between gap-2">
          <h4 className="font-display font-bold text-[16.5px]">Switch unit: {item.name}</h4>
          <button type="button" onClick={onClose} className="px-2.5 py-1 rounded-lg border border-soft text-xs font-semibold text-main cursor-pointer">Close</button>
        </div>
        <div>
          <label className="block text-xs font-bold text-muted mb-1">Counted in</label>
          <UnitSeg unit={unit} onPick={setUnit} words />
        </div>
        <div>
          <label className="block text-xs font-bold text-muted mb-1">How many are there now?</label>
          <input ref={box} value={val} inputMode="decimal" placeholder={unit === 'kg' ? 'e.g. 6' : 'e.g. 12'}
            className={inputCls + ' tabular-nums font-bold'}
            onChange={e => setVal(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') done() }} />
        </div>
        <button type="button" onClick={done} className="h-12 rounded-xl bg-gold-400 hover:bg-gold-500 text-ink-900 font-bold cursor-pointer">
          Save unit & count
        </button>
      </div>
    </div>,
    document.body,
  )
}

function CountSheet({ book, items }: { book: Book; items: BookItem[] }) {
  return (
    <div className="print-root hidden print:block p-6 font-sans text-black">
      <h1 className="text-lg font-bold">{book === 'kitchen' ? 'Kitchen' : 'Hotel'} count · {dayLabel(todayStr())}</h1>
      <table className="w-full mt-3 text-sm border-collapse">
        <thead><tr className="text-left border-b border-black"><th className="py-1">Item</th><th className="py-1 w-40">Counted</th><th className="py-1">Note</th></tr></thead>
        <tbody>{items.map(i => (
          <tr key={i.id} className="border-b border-ink-300"><td className="py-2">{i.name}</td><td className="py-2">______ {i.unit}</td><td /></tr>
        ))}</tbody>
      </table>
    </div>
  )
}
