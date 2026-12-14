// Inventory: the logbook (Option A v4 — charcoal-gold ledger, subtle inline check, and right-side receipt drawer).
// Two books, Kitchen and Hotel. Stock in is copied from the receipt; checking an item confirms or updates
// what is physically on the shelf. Every write updates the screen optimistically, saves to Supabase, and has Undo.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, Plus, Printer, X } from 'lucide-react'
import { NewTag } from '../NewMark'
import { markSeen } from '../../utils/newMarks'
import { showToast } from '../../utils/toast'
import { dateToString, peso } from '../../utils/helpers'
import { fmtQty } from '../../utils/stock'
import {
  boughtOtherSince, daysSinceCheck, fixStockIn, removeStockIn, restoreStockIn, setCountNote, setStockCount,
  setStockInExpenses, writeStockIn, type Book, type BookItem, type StockInInput, type StockInLine, type StockUnit,
} from '../../utils/stockBook'
import { useInventoryBook } from './useInventoryBook'

const BOOKS: { id: Book; label: string }[] = [{ id: 'kitchen', label: 'Kitchen' }, { id: 'hotel', label: 'Hotel' }]
const num = (s: string) => { const n = parseFloat(String(s).replace(/,/g, '')); return Number.isFinite(n) ? n : NaN }
const today = () => dateToString(new Date())

function dayName(s: string) {
  const [y, m, d] = s.split('-').map(Number)
  const dt = new Date(y, m - 1, d)
  const t = new Date()
  const diff = Math.round((new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime() - dt.getTime()) / 864e5)
  return diff === 0 ? 'Today' : diff === 1 ? 'Yesterday' : dt.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
}

interface Gap { d: number; unit: StockUnit; note: string }
interface Draft { item: string; total: string; amount: string; unit: StockUnit }
interface UndoState { msg: string; run: () => void }
type ShelfFilter = 'all' | 'stale' | 'today'

const blank = (unit: StockUnit = 'kg'): Draft => ({ item: '', total: '', amount: '', unit })
const ready = (d: Draft) => d.item.trim() !== '' && num(d.total) > 0 && num(d.amount) > 0
const dirty = (d: Draft) => d.item.trim() !== '' || d.total.trim() !== '' || d.amount.trim() !== ''
const toInput = (d: Draft): StockInInput => ({ item: d.item.trim(), total: num(d.total), amount: num(d.amount), unit: d.unit })
const isStale = (it: BookItem) => { const d = daysSinceCheck(it); return d === null || d >= 14 }

export function InventoryBook() {
  const { items, setItems, lines, setLines, expensesOn, setExpensesOn, loaded, reload } = useInventoryBook()

  const [book, setBook] = useState<Book>('kitchen')
  const [tab, setTab] = useState<'shelf' | 'log'>('shelf')
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<ShelfFilter>('all')

  const [checking, setChecking] = useState<{ id: string; actual: string; note: string } | null>(null)
  const [gaps, setGaps] = useState<Record<string, Gap>>({})
  const [flash, setFlash] = useState<string[]>([])
  const [undoBanner, setUndoBanner] = useState<UndoState | null>(null)

  const [receiptOpen, setReceiptOpen] = useState(false)
  const [receiptRows, setReceiptRows] = useState<Draft[]>([blank()])
  const [day, setDay] = useState(today)

  const [fixingId, setFixingId] = useState<string | null>(null)
  const [unitFor, setUnitFor] = useState<string | null>(null)
  const [printing, setPrinting] = useState(false)

  const mine = useMemo(() => items.filter(i => i.book === book), [items, book])
  const myLines = useMemo(() => lines.filter(l => l.book === book), [lines, book])

  const lastCostByItem = useMemo(() => {
    const map = new Map<string, { per: number; unit: StockUnit }>()
    const sorted = [...myLines]
      .filter(l => !l.removed_at && l.amount > 0)
      .sort((a, b) => b.bought_on.localeCompare(a.bought_on) || b.created_at.localeCompare(a.created_at))
    for (const l of sorted) {
      if (!map.has(l.item_id)) map.set(l.item_id, { per: Math.round((l.total / l.amount) * 100) / 100, unit: l.unit })
    }
    return map
  }, [myLines])

  const staleCount = useMemo(() => mine.filter(isStale).length, [mine])
  const checkedTodayCount = useMemo(() => mine.filter(i => daysSinceCheck(i) === 0).length, [mine])
  const todaySpend = useMemo(() => {
    const t = today()
    return myLines.filter(l => l.bought_on === t && !l.removed_at).reduce((a, l) => a + l.total, 0)
  }, [myLines])
  const activeLogCount = useMemo(() => myLines.filter(l => !l.removed_at).length, [myLines])
  const expenseCount = useMemo(() => lines.filter(l => l.has_expense && !l.removed_at).length, [lines])
  const dirtyDraftCount = useMemo(() => receiptRows.filter(dirty).length, [receiptRows])

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase()
    return mine.filter(it => {
      if (q && !it.name.toLowerCase().includes(q)) return false
      if (filter === 'stale' && !isStale(it)) return false
      if (filter === 'today' && daysSinceCheck(it) !== 0) return false
      return true
    })
  }, [mine, search, filter])

  const nameOf = (id: string) => items.find(i => i.id === id)?.name ?? ''
  const findItem = (name: string) => mine.find(i => i.name.toLowerCase() === name.trim().toLowerCase())
  const failed = (msg: string) => () => { showToast(msg, 'error'); void reload() }
  const lit = (ids: string[]) => { setFlash(ids); setTimeout(() => setFlash([]), 1300) }
  const lastUnit = (name: string): StockUnit | null => {
    const it = findItem(name)
    if (!it) return null
    return lines.find(l => l.item_id === it.id && !l.removed_at)?.unit ?? it.unit
  }

  /** Writes a receipt's lines in. Restores draft rows if the database refuses them. */
  const writeIn = async (draft: StockInInput[], boughtOn: string, keepRows: Draft[]) => {
    const now = new Date().toISOString()
    const known = draft.map(d => findItem(d.item))
    setLines(ls => [...draft.map((d, k): StockInLine => ({
      id: `tmp-${k}-${now}`, book, item_id: known[k]?.id ?? `new-${d.item}`, bought_on: boughtOn, total: d.total, amount: d.amount,
      unit: d.unit, counted: known[k]?.unit === d.unit, has_expense: expensesOn, removed_at: null, created_at: now,
    })), ...ls])
    setItems(is => {
      let next = is.map(i => {
        const add = draft.filter((d, k) => known[k]?.id === i.id && i.unit === d.unit).reduce((a, d) => a + d.amount, 0)
        return add ? { ...i, quantity: i.quantity + add } : i
      })
      draft.forEach((d, k) => {
        if (!known[k] && !next.some(i => i.book === book && i.name.toLowerCase() === d.item.toLowerCase()))
          next = [...next, { id: `new-${d.item}`, name: d.item, book, quantity: d.amount, unit: d.unit, checked_at: null, created_at: now }]
      })
      return next
    })
    lit(draft.map((d, k) => known[k]?.id ?? `new-${d.item}`))
    try {
      const saved = await writeStockIn(book, boughtOn, draft)
      void reload()
      const sum = saved.reduce((a, l) => a + l.total, 0)
      setUndoBanner({
        msg: `${saved.length} item${saved.length === 1 ? '' : 's'} written in · ${peso(sum)}`,
        run: () => {
          setUndoBanner(null)
          setLines(ls => ls.map(l => saved.some(s => s.id === l.id) ? { ...l, removed_at: new Date().toISOString() } : l))
          Promise.all(saved.map(l => removeStockIn(l.id))).then(() => reload(), failed('Could not take it back. Try again.'))
        },
      })
      return true
    } catch {
      showToast('Not written in. Check the line and try again.', 'error')
      setReceiptRows(keepRows)
      setReceiptOpen(true)
      void reload()
      return false
    }
  }

  /** Commits a physical check (either matching confirmation or a new actual count + optional note). */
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
      if (showGap && mv && trimmedNote) {
        void setCountNote(mv, trimmedNote).catch(failed('The note was not saved.'))
      }
    }, failed(`${it.name} was not saved. Try checking again.`))

    const same = unit === old.unit && v === old.quantity
    setUndoBanner({
      msg: same
        ? `${it.name} confirmed at ${fmtQty(v)} ${unit}`
        : `${it.name} checked at ${fmtQty(v)} ${unit}${unit === old.unit ? ' (was ' + fmtQty(old.quantity) + ' ' + old.unit + ')' : ''}`,
      run: () => {
        setUndoBanner(null)
        setItems(is => is.map(i => i.id === it.id ? { ...i, quantity: old.quantity, unit: old.unit, checked_at: old.checked_at } : i))
        setGaps(g => {
          const n = { ...g }
          if (old.gap) n[it.id] = old.gap
          else delete n[it.id]
          return n
        })
        setStockCount(it.id, old.quantity, old.unit, old.checked_at).then(() => reload(), failed('Could not undo. Try again.'))
      },
    })
  }

  const fix = (l: StockInLine, f: { total: number; amount: number; unit: StockUnit; bought_on: string }) => {
    const old = { total: l.total, amount: l.amount, unit: l.unit, bought_on: l.bought_on }
    const put = (v: typeof f) => setLines(ls => ls.map(x => x.id === l.id ? { ...x, ...v } : x))
    put(f)
    setFixingId(null)
    fixStockIn(l.id, f).then(() => reload(), failed('Not fixed. Try again.'))
    setUndoBanner({
      msg: `${nameOf(l.item_id)} updated`,
      run: () => {
        setUndoBanner(null)
        put(old)
        fixStockIn(l.id, old).then(() => reload(), failed('Could not undo. Try again.'))
      },
    })
  }

  const putBack = (l: StockInLine) => {
    setLines(ls => ls.map(x => x.id === l.id ? { ...x, removed_at: null } : x))
    restoreStockIn(l.id).then(() => reload(), failed('Not put back. Try again.'))
    setUndoBanner({
      msg: `${nameOf(l.item_id)} put back in Stock-In log`,
      run: () => {
        setUndoBanner(null)
        setLines(ls => ls.map(x => x.id === l.id ? { ...x, removed_at: new Date().toISOString() } : x))
        removeStockIn(l.id).then(() => reload(), failed('Could not undo. Try again.'))
      },
    })
  }

  const remove = (l: StockInLine) => {
    setLines(ls => ls.map(x => x.id === l.id ? { ...x, removed_at: new Date().toISOString() } : x))
    setFixingId(null)
    removeStockIn(l.id).then(() => reload(), failed('Not taken out. Try again.'))
    setUndoBanner({
      msg: `${nameOf(l.item_id)} removed from Stock-In log`,
      run: () => {
        setUndoBanner(null)
        putBack(l)
      },
    })
  }

  const turnExpenses = (on: boolean) => {
    setExpensesOn(on)
    setStockInExpenses(on).then(n => {
      void reload()
      if (on) {
        setUndoBanner({
          msg: n ? `Auto-add to Money expenses turned on · ${n} expenses synced` : 'Auto-add to Money expenses turned on',
          run: () => { setUndoBanner(null); turnExpenses(false) },
        })
      } else {
        setUndoBanner({
          msg: `Auto-add to Money expenses turned off · ${n} expense${n === 1 ? '' : 's'} taken back`,
          run: () => { setUndoBanner(null); turnExpenses(true) },
        })
      }
    }, failed('The switch was not saved. Try again.'))
  }

  const print = () => { setPrinting(true); setTimeout(() => { window.print(); setPrinting(false) }, 60) }

  const fixLine = myLines.find(l => l.id === fixingId)
  const unitItem = mine.find(i => i.id === unitFor)
  const pct = mine.length ? Math.round((checkedTodayCount / mine.length) * 100) : 0

  return (
    <div className="font-sans text-main">
      <div className="bg-card border border-soft rounded-xl overflow-clip shadow-soft">
        <BookHead
          book={book}
          onBook={b => { setBook(b); setFixingId(null); setChecking(null); setGaps({}) }}
          expensesOn={expensesOn}
          expenseCount={expenseCount}
          onExpenses={turnExpenses}
          onPrint={print}
          onOpenReceipt={() => setReceiptOpen(true)}
        />

        {/* Quiet Summary Strip (desktop; mobile shows Today spend in tab bar) */}
        <div className="hidden sm:flex bg-ink-800 text-[#B8B2A6] border-t border-ink-700 px-4 py-1.5 text-[12.5px] flex-wrap items-center gap-x-3 gap-y-1">
          <span><b className="font-display text-chrome-text font-semibold tabular-nums">{mine.length}</b> items</span>
          <span>·</span>
          <span className={staleCount ? 'text-gold-400' : ''}>
            <b className={'font-display font-semibold tabular-nums ' + (staleCount ? 'text-gold-400' : 'text-chrome-text')}>{staleCount}</b> need check
          </span>
          <span>·</span>
          <span><b className="font-display text-chrome-text font-semibold tabular-nums">{peso(todaySpend)}</b> stock-in today</span>
        </div>

        {/* Sub-tabs */}
        <div role="group" className="flex items-center justify-between gap-3 px-4 border-b border-soft bg-page">
          <div className="flex gap-5">
            {([
              ['shelf', 'Inventory Shelf'],
              ['log', `Stock-In Log (${activeLogCount})`],
            ] as const).map(([t, label]) => (
              <button key={t} aria-pressed={tab === t} onClick={() => setTab(t)}
                className={'relative py-3 text-sm font-semibold cursor-pointer ' + (tab === t ? 'text-main' : 'text-muted hover:text-main')}>
                {label}
                {tab === t && <span className="absolute left-0 right-0 -bottom-px h-[2.5px] bg-ink-900" />}
              </button>
            ))}
          </div>
          <span className="sm:hidden text-xs text-muted whitespace-nowrap">
            Today <b className="font-display text-main tabular-nums">{peso(todaySpend)}</b>
          </span>
        </div>

        {/* Sticky Undo & Draft Resume Banners */}
        {(undoBanner || (!receiptOpen && dirtyDraftCount > 0)) && (
          <div className="sticky top-0 z-20">
            {undoBanner && (
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-ink-900 text-chrome-text border-b border-ink-700 text-[13.5px]">
                <span className="inline-flex items-center gap-1.5">
                  <Check className="w-4 h-4 text-gold-400 shrink-0" strokeWidth={2.5} />
                  <span>{undoBanner.msg}</span>
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <button onClick={undoBanner.run}
                    className="px-3 py-1 rounded-lg bg-gold-400 hover:bg-gold-500 text-ink-900 text-[13px] font-bold cursor-pointer">
                    Undo
                  </button>
                  <button onClick={() => setUndoBanner(null)}
                    className="px-2.5 py-1 rounded-lg border border-ink-600 text-[#CFCBC2] hover:text-white text-xs font-semibold cursor-pointer">
                    Dismiss
                  </button>
                </div>
              </div>
            )}
            {!receiptOpen && dirtyDraftCount > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-gold-100 text-gold-800 border-b border-gold-300 text-[13px] font-semibold">
                <span>Unfinished receipt ({dirtyDraftCount} line{dirtyDraftCount > 1 ? 's' : ''})</span>
                <div className="flex items-center gap-2">
                  <button onClick={() => setReceiptRows([blank()])}
                    className="px-2.5 py-1 rounded-lg border border-soft bg-card text-main text-xs font-semibold cursor-pointer">
                    Discard
                  </button>
                  <button onClick={() => setReceiptOpen(true)}
                    className="px-3 py-1 rounded-lg bg-gold-400 hover:bg-gold-500 text-ink-900 text-xs font-bold cursor-pointer">
                    Resume
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {tab === 'shelf' ? (
          <>
            {/* Search & Filter Toolbar */}
            <div className="relative flex flex-wrap items-center gap-2 px-3 sm:px-4 py-2.5 pb-3 sm:pb-2.5 border-b border-soft bg-card">
              <div className="w-full sm:w-auto sm:flex-1 sm:min-w-[180px]">
                <input value={search} onChange={e => setSearch(e.target.value)}
                  placeholder={`Find an item in ${book}…`}
                  className="w-full bg-page border border-soft rounded-[10px] px-3 py-2 text-base text-main focus:outline-none focus:border-gold-400 focus:bg-card" />
              </div>
              <div className="w-full sm:w-auto flex flex-nowrap sm:flex-wrap gap-1.5 overflow-x-auto pb-0.5 sm:pb-0">
                {([
                  ['all', `All (${mine.length})`],
                  ['stale', `Needs check (${staleCount})`],
                  ['today', `Checked today (${checkedTodayCount})`],
                ] as const).map(([f, label]) => (
                  <button key={f} onClick={() => setFilter(f)}
                    className={'shrink-0 whitespace-nowrap px-3 py-1.5 rounded-full text-xs font-semibold border cursor-pointer transition-colors ' + (
                      filter === f
                        ? (f === 'stale' ? 'bg-gold-100 text-gold-800 border-gold-400' : 'bg-ink-900 text-chrome-text border-ink-900')
                        : 'bg-page text-muted border-soft hover:text-main'
                    )}>
                    {label}
                  </button>
                ))}
              </div>
              <div className="sm:hidden absolute left-0 right-0 bottom-0 h-[3px] bg-ink-900/10">
                <div className="h-full bg-emerald-700 transition-all duration-300" style={{ width: `${pct}%` }} />
              </div>
            </div>

            {/* Whisper-thin Progress Strip (desktop) */}
            <div className="hidden sm:flex items-center justify-between gap-3 px-4 py-1.5 bg-page border-b border-soft text-xs text-muted">
              <span>Checked today: <b className="text-main">{checkedTodayCount} of {mine.length}</b> items</span>
              <div className="flex-1 max-w-[200px] h-1 bg-ink-900/10 rounded-full overflow-hidden">
                <div className="h-full bg-emerald-700 rounded-full transition-all duration-300" style={{ width: `${pct}%` }} />
              </div>
            </div>

            <Shelf
              items={filteredItems}
              totalCount={mine.length}
              loaded={loaded}
              checking={checking}
              gaps={gaps}
              flash={flash}
              lastCostByItem={lastCostByItem}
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
          </>
        ) : (
          <StockInLog lines={myLines} loaded={loaded} nameOf={nameOf} onFix={id => setFixingId(id)} onPutBack={putBack} />
        )}
      </div>

      {/* Mobile Sticky Bottom CTA */}
      <div className="sm:hidden sticky bottom-[calc(64px+env(safe-area-inset-bottom,0px))] z-10 flex pt-3">
        <button onClick={() => setReceiptOpen(true)}
          className="flex-1 min-h-[48px] rounded-xl bg-gold-400 hover:bg-gold-500 text-ink-900 font-bold text-[15px] shadow-softLg cursor-pointer">
          + Log Stock In
        </button>
      </div>

      {receiptOpen && (
        <ReceiptDrawer
          book={book}
          day={day}
          onDay={setDay}
          rows={receiptRows}
          onRows={setReceiptRows}
          expensesOn={expensesOn}
          items={mine}
          isNew={n => !findItem(n)}
          unitOf={lastUnit}
          onClose={() => setReceiptOpen(false)}
          onWrite={(draft, keepRows) => {
            setReceiptOpen(false)
            setReceiptRows([blank(keepRows[keepRows.length - 1]?.unit ?? 'kg')])
            void writeIn(draft, day, keepRows)
          }}
        />
      )}

      {fixLine && (
        <FixDrawer
          line={fixLine}
          name={nameOf(fixLine.item_id)}
          onClose={() => setFixingId(null)}
          onDone={f => fix(fixLine, f)}
          onRemove={() => remove(fixLine)}
        />
      )}

      {unitItem && (
        <UnitPop
          item={unitItem}
          onClose={() => setUnitFor(null)}
          onDone={(v, u) => { setUnitFor(null); commitCheck(unitItem, v, u) }}
        />
      )}

      {printing && createPortal(<CountSheet book={book} items={mine} />, document.body)}
    </div>
  )
}

// ── 1-Row Charcoal-Gold Header ───────────────────────────────────────────────

function BookHead({ book, onBook, expensesOn, expenseCount, onExpenses, onPrint, onOpenReceipt }: {
  book: Book
  onBook: (b: Book) => void
  expensesOn: boolean
  expenseCount: number
  onExpenses: (on: boolean) => void
  onPrint: () => void
  onOpenReceipt: () => void
}) {
  const [open, setOpen] = useState(false)
  const [asking, setAsking] = useState(false)
  const menu = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => { if (!menu.current?.contains(e.target as Node)) { setOpen(false); setAsking(false) } }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [open])

  return (
    <div className="bg-ink-900 text-chrome-text px-4 py-3 flex items-center justify-between gap-2.5 flex-nowrap">
      <div role="group" aria-label="Book" className="relative inline-flex bg-ink-800 border border-ink-700 rounded-full p-[3px] shrink-0"
        onClick={() => markSeen('inventory-logbook')}>
        {BOOKS.map(b => (
          <button key={b.id} aria-pressed={b.id === book} onClick={() => onBook(b.id)}
            className={'px-4 min-h-[36px] rounded-full text-[13.5px] font-semibold cursor-pointer transition-colors ' + (
              b.id === book ? 'bg-gold-400 text-ink-900' : 'text-[#A8A39A] hover:text-chrome-text'
            )}>
            {b.label}
          </button>
        ))}
        <NewTag id="inventory-logbook" />
      </div>

      <div ref={menu} className="flex items-center gap-2 relative shrink-0">
        <button onClick={onOpenReceipt}
          className="hidden sm:inline-flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-[10px] bg-gold-400 hover:bg-gold-500 text-ink-900 text-[13.5px] font-bold cursor-pointer transition-colors">
          <Plus className="w-4 h-4" strokeWidth={2.5} /> Log Stock In
        </button>
        <button onClick={() => { setOpen(o => !o); setAsking(false) }} aria-expanded={open}
          className="inline-flex items-center gap-1 border border-ink-600 bg-ink-800 text-[#E7E2D8] hover:border-gold-400 hover:text-white rounded-[10px] px-3 min-h-[40px] text-[13px] font-semibold cursor-pointer transition-colors">
          More <ChevronDown className="w-3.5 h-3.5" />
        </button>
        {open && (
          <div className="absolute right-0 top-[calc(100%+8px)] w-[300px] bg-card text-main border border-soft rounded-xl p-1.5 z-40 shadow-softLg origin-top-right animate-[inv-pop_.18s_ease]">
            <button className="flex gap-2.5 items-start p-2.5 rounded-lg w-full text-left text-[13.5px] font-semibold hover:bg-softbg cursor-pointer"
              onClick={() => { if (!expensesOn) { onExpenses(true); setOpen(false) } else if (expenseCount === 0) { onExpenses(false); setOpen(false) } else setAsking(true) }}>
              <span className="pt-0.5"><Switch on={expensesOn} /></span>
              <span>
                <span className="block">Auto-add to Money expenses</span>
                <span className="block text-[11.5px] font-normal text-muted mt-0.5">
                  {expensesOn ? `Records stock-in receipts in Today's Money (${expenseCount} synced)` : 'Currently off — stock-in only tracks inventory'}
                </span>
              </span>
            </button>
            {asking && (
              <div className="mx-1.5 mb-1.5 p-2.5 rounded-[10px] bg-danger-50 border border-danger-200 text-[13px] flex flex-col gap-2 animate-[inv-grow_.2s_ease]">
                <span>Take back <b>{expenseCount}</b> expense{expenseCount === 1 ? '' : 's'} from Today's Money?</span>
                <div className="flex gap-2">
                  <button onClick={() => { onExpenses(false); setOpen(false); setAsking(false) }}
                    className="px-3 py-1.5 rounded-lg bg-danger-500 text-white text-xs font-bold cursor-pointer">Turn off</button>
                  <button onClick={() => setAsking(false)}
                    className="px-3 py-1.5 rounded-lg border border-soft bg-card text-main text-xs font-semibold cursor-pointer">Keep on</button>
                </div>
              </div>
            )}
            <button onClick={() => { setOpen(false); onPrint() }}
              className="flex items-center gap-2 p-2.5 rounded-lg w-full text-left text-[13.5px] font-semibold hover:bg-softbg cursor-pointer">
              <Printer className="w-4 h-4 text-muted" />
              <span>Print a count sheet</span>
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

const Switch = ({ on }: { on: boolean }) => (
  <span className={'relative inline-block flex-none w-[38px] h-[22px] rounded-full transition-colors duration-200 ' + (on ? 'bg-emerald-700' : 'bg-ink-300')}>
    <span className={'absolute top-[3px] w-4 h-4 rounded-full bg-white transition-[left] duration-200 ' + (on ? 'left-[19px]' : 'left-[3px]')} />
  </span>
)

// ── Inventory Shelf: Subtle Inline Check ─────────────────────────────────────

function Shelf({
  items, totalCount, loaded, checking, gaps, flash, lastCostByItem,
  onStartCheck, onChangeActual, onChangeNote, onCancelCheck, onCommitCheck, onUnit,
}: {
  items: BookItem[]
  totalCount: number
  loaded: boolean
  checking: { id: string; actual: string; note: string } | null
  gaps: Record<string, Gap>
  flash: string[]
  lastCostByItem: Map<string, { per: number; unit: StockUnit }>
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
    if (!checkingId) return
    const el = actualRef.current
    if (el) { el.focus(); el.select() }
  }, [checkingId])

  if (!items.length) {
    return (
      <div className="py-10 px-4 text-center text-muted text-sm">
        {!loaded ? '' : totalCount === 0 ? 'Nothing in this book yet.' : 'No items match that filter.'}
      </div>
    )
  }

  return (
    <div>
      {items.map((it, k) => {
        const days = daysSinceCheck(it)
        const stale = days === null || days >= 14
        const isChecking = checking?.id === it.id
        const g = gaps[it.id]
        const cost = lastCostByItem.get(it.id)

        const typedNum = isChecking ? num(checking.actual) : NaN
        const validNum = isChecking && !Number.isNaN(typedNum) && typedNum >= 0
        const diff = validNum ? Math.round((typedNum - it.quantity) * 100) / 100 : 0

        const btnCls = days === 0
          ? 'bg-emerald-50 text-emerald-700 border border-emerald-700/25'
          : stale
            ? 'bg-gold-100/70 text-gold-800 border border-gold-400/80 hover:bg-gold-100'
            : 'bg-transparent text-main border border-soft hover:border-gold-400 hover:bg-page'

        return (
          <div key={it.id} className={
            (k ? 'border-t border-soft ' : '') +
            (isChecking ? 'bg-[#FFFDF8] shadow-[inset_2.5px_0_0_#D0AB60] ' : 'bg-card ') +
            (flash.includes(it.id) ? 'animate-[inv-flash_1.2s_ease]' : '')
          }>
            <div className="px-3 sm:px-4 py-3">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-bold text-[15px] flex items-center gap-2 flex-wrap">
                    <span className="truncate">{it.name}</span>
                    {cost && (
                      <span className="text-xs font-medium text-muted tabular-nums">
                        {peso(cost.per)}/{cost.unit === 'kg' ? 'kg' : 'pc'}
                      </span>
                    )}
                  </div>
                  <div className="text-[12.5px] text-muted mt-0.5 flex flex-wrap items-center gap-1.5">
                    {days === 0 ? <span className="text-emerald-700 font-semibold">Checked today</span>
                      : days === null ? <span className="text-gold-800 font-semibold">Not checked yet</span>
                        : days >= 14 ? <span className="text-gold-800 font-semibold">Not checked in {days} days</span>
                          : days === 1 ? 'Checked yesterday' : `Checked ${days} days ago`}
                    <span>·</span>
                    <button type="button" onClick={() => onUnit(it.id)}
                      className="text-xs font-semibold text-muted hover:text-main underline decoration-dotted underline-offset-[3px] cursor-pointer">
                      Switch unit
                    </button>
                  </div>
                </div>

                {isChecking ? (
                  <div className="hidden sm:inline-flex items-center gap-1.5 shrink-0">
                    <input
                      ref={actualRef}
                      value={checking.actual}
                      inputMode="decimal"
                      aria-label={`${it.name} actual count`}
                      onChange={e => onChangeActual(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter') { e.preventDefault(); onCommitCheck(it) }
                        else if (e.key === 'Escape') { e.preventDefault(); onCancelCheck() }
                      }}
                      className="w-[74px] text-right font-display font-bold text-[17px] tabular-nums bg-card border-[1.5px] border-gold-400 rounded-[9px] px-2 py-1 text-main focus:outline-none"
                    />
                    <span className="text-[12.5px] font-bold text-muted">{it.unit}</span>
                    <button type="button" onClick={() => onCommitCheck(it)} disabled={!validNum}
                      className={'min-h-[36px] px-3 rounded-[9px] text-[13px] font-bold text-white cursor-pointer disabled:opacity-45 ' + (diff !== 0 ? 'bg-ink-900' : 'bg-emerald-700')}>
                      ✓ Confirm
                    </button>
                    <button type="button" onClick={onCancelCheck} aria-label="Cancel"
                      className="w-[34px] h-[36px] grid place-items-center rounded-[9px] border border-soft bg-card text-muted hover:text-main cursor-pointer">
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-2.5 shrink-0">
                    <div className="text-right font-display font-bold text-[16.5px] tabular-nums text-main whitespace-nowrap">
                      {fmtQty(it.quantity)}<small className="font-sans text-[12.5px] font-semibold text-muted ml-0.5">{it.unit}</small>
                    </div>
                    <button type="button" onClick={() => onStartCheck(it)}
                      className={'min-h-[40px] sm:min-h-[36px] px-3.5 sm:px-3 rounded-[10px] sm:rounded-[9px] text-[13px] font-semibold cursor-pointer whitespace-nowrap transition-colors ' + btnCls}>
                      {days === 0 ? '✓ Checked' : 'Check'}
                    </button>
                  </div>
                )}
              </div>

              {isChecking && (
                <div className="sm:hidden mt-2.5 flex items-center gap-1.5">
                  <button type="button" aria-label="Decrease by 1"
                    onClick={() => {
                      const cur = num(checking.actual)
                      const next = Math.max(0, Math.round(((Number.isNaN(cur) ? 0 : cur) - 1) * 100) / 100)
                      onChangeActual(fmtQty(next))
                    }}
                    className="w-[40px] h-[42px] rounded-[10px] border border-soft bg-card text-lg font-bold text-main shrink-0 cursor-pointer">
                    −
                  </button>
                  <input
                    value={checking.actual}
                    inputMode="decimal"
                    aria-label={`${it.name} actual count`}
                    onChange={e => onChangeActual(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter') { e.preventDefault(); onCommitCheck(it) }
                      else if (e.key === 'Escape') { e.preventDefault(); onCancelCheck() }
                    }}
                    className="w-[72px] h-[42px] text-center font-display font-bold text-[17px] tabular-nums bg-card border-[1.5px] border-gold-400 rounded-[10px] text-main focus:outline-none"
                  />
                  <button type="button" aria-label="Increase by 1"
                    onClick={() => {
                      const cur = num(checking.actual)
                      const next = Math.max(0, Math.round(((Number.isNaN(cur) ? 0 : cur) + 1) * 100) / 100)
                      onChangeActual(fmtQty(next))
                    }}
                    className="w-[40px] h-[42px] rounded-[10px] border border-soft bg-card text-lg font-bold text-main shrink-0 cursor-pointer">
                    +
                  </button>
                  <button type="button" onClick={() => onCommitCheck(it)} disabled={!validNum}
                    className={'flex-1 h-[42px] rounded-[10px] text-[13.5px] font-bold text-white cursor-pointer disabled:opacity-45 ' + (diff !== 0 ? 'bg-ink-900' : 'bg-emerald-700')}>
                    ✓ Confirm
                  </button>
                  <button type="button" onClick={onCancelCheck} aria-label="Cancel"
                    className="w-[40px] h-[42px] grid place-items-center rounded-[10px] border border-soft bg-card text-muted shrink-0 cursor-pointer">
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>

            {isChecking && validNum && diff !== 0 && (
              <div className="px-4 pb-3 flex flex-wrap items-center gap-2 animate-[inv-grow_.2s_ease]">
                <span className={'text-xs font-bold px-2.5 py-0.5 rounded-full tabular-nums ' + (diff < 0 ? 'bg-danger-50 text-danger-500' : 'bg-emerald-50 text-emerald-700')}>
                  {diff < 0 ? '−' : '+'}{fmtQty(Math.abs(diff))} {it.unit}
                </span>
                <input
                  value={checking.note}
                  onChange={e => onChangeNote(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') { e.preventDefault(); onCommitCheck(it) }
                    else if (e.key === 'Escape') { e.preventDefault(); onCancelCheck() }
                  }}
                  placeholder="Note, e.g. half kilo spoiled"
                  className="flex-1 min-w-[160px] text-base px-2.5 py-1 border-0 border-b-[1.5px] border-dashed border-soft bg-transparent focus:outline-none focus:border-solid focus:border-gold-400"
                />
              </div>
            )}

            {!isChecking && g && (
              <div className="px-4 pb-2.5 flex flex-wrap items-center gap-2 text-xs text-muted">
                <span className={'text-xs font-bold px-2.5 py-0.5 rounded-full tabular-nums ' + (g.d < 0 ? 'bg-danger-50 text-danger-500' : 'bg-emerald-50 text-emerald-700')}>
                  {g.d < 0 ? '−' : '+'}{fmtQty(Math.abs(g.d))} {g.unit}
                </span>
                <span>{g.note || 'No note added'}</span>
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

// ── Stock-In Log ─────────────────────────────────────────────────────────────

function StockInLog({ lines, loaded, nameOf, onFix, onPutBack }: {
  lines: StockInLine[]; loaded: boolean; nameOf: (id: string) => string; onFix: (id: string) => void; onPutBack: (l: StockInLine) => void
}) {
  const sorted = [...lines].sort((a, b) => b.bought_on.localeCompare(a.bought_on) || b.created_at.localeCompare(a.created_at))
  if (!sorted.length) return <div className="py-10 px-4 text-center text-muted text-sm">{loaded ? 'Nothing written in yet.' : ''}</div>
  const days = [...new Set(sorted.map(l => l.bought_on))]

  return (
    <div>
      {days.map((d, di) => {
        const ls = sorted.filter(l => l.bought_on === d)
        return (
          <div key={d}>
            <div className={'flex justify-between items-center px-4 pt-3 pb-1.5 bg-page text-xs font-bold uppercase tracking-[0.06em] text-muted ' + (di ? 'border-t border-soft' : '')}>
              <span>{dayName(d)}</span>
              <b className="font-display text-main normal-case tracking-normal text-[13.5px] tabular-nums">
                {peso(ls.filter(l => !l.removed_at).reduce((a, l) => a + l.total, 0))}
              </b>
            </div>
            {ls.map(l => {
              const per = Math.round(l.total / l.amount * 100) / 100
              return (
                <div key={l.id} className="px-3 sm:px-4 py-2.5 bg-card border-t border-soft">
                  {/* Mobile 2-line row */}
                  <div className="sm:hidden">
                    <div className={'flex justify-between items-baseline gap-2 font-bold text-[14.5px] ' + (l.removed_at ? 'opacity-40 line-through' : '')}>
                      <span>{nameOf(l.item_id) || '…'}</span>
                      <span className="tabular-nums shrink-0">{peso(l.total)}</span>
                    </div>
                    <div className="flex justify-between items-center gap-2 mt-1">
                      <span className={'text-xs text-muted tabular-nums ' + (l.removed_at ? 'opacity-40 line-through' : '')}>
                        {fmtQty(l.amount)} {l.unit} · {peso(per)}/{l.unit === 'kg' ? 'kg' : 'pc'}
                      </span>
                      {l.removed_at ? (
                        <button onClick={() => onPutBack(l)}
                          className="px-2.5 py-1 rounded-lg border border-gold-400/50 bg-gold-100/60 text-gold-800 text-xs font-bold cursor-pointer">
                          Put back
                        </button>
                      ) : (
                        <button onClick={() => { if (!l.id.startsWith('tmp-')) onFix(l.id) }}
                          className="px-2.5 py-1 rounded-lg border border-soft bg-page text-main text-xs font-semibold cursor-pointer">
                          Edit
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Desktop 3-column row */}
                  <div className="hidden sm:grid grid-cols-[minmax(0,1fr)_auto_auto] gap-2.5 items-center">
                    <div className={'min-w-0 ' + (l.removed_at ? 'opacity-40 line-through' : '')}>
                      <div className="font-bold text-[14.5px] truncate">{nameOf(l.item_id) || '…'}</div>
                      <div className="text-xs text-muted tabular-nums">{fmtQty(l.amount)} {l.unit}</div>
                    </div>
                    <div className={'flex gap-3 items-baseline tabular-nums ' + (l.removed_at ? 'opacity-40 line-through' : '')}>
                      <span className="text-muted font-semibold text-[12.5px] text-right">
                        {peso(per)}/{l.unit === 'kg' ? 'kg' : 'pc'}
                      </span>
                      <span className="font-bold text-[14.5px] min-w-[64px] text-right">{peso(l.total)}</span>
                    </div>
                    {l.removed_at ? (
                      <button onClick={() => onPutBack(l)}
                        className="px-2.5 py-1.5 rounded-lg border border-gold-400/50 bg-gold-100/60 text-gold-800 text-xs font-bold cursor-pointer">
                        Put back
                      </button>
                    ) : (
                      <button onClick={() => { if (!l.id.startsWith('tmp-')) onFix(l.id) }}
                        className="px-2.5 py-1.5 rounded-lg border border-soft bg-page hover:border-gold-400 hover:bg-card text-main text-xs font-semibold cursor-pointer">
                        Edit
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )
      })}
    </div>
  )
}

// ── Shared Form Controls ─────────────────────────────────────────────────────

const inputCls = 'w-full bg-card border-[1.5px] border-soft rounded-[9px] px-2.5 py-2 text-base text-main focus:outline-none focus:border-gold-400'

function UnitSeg({ unit, onPick, words = false }: { unit: StockUnit; onPick: (u: StockUnit) => void; words?: boolean }) {
  return (
    <div role="group" className="inline-flex bg-paper-100 rounded-[9px] p-[3px] h-[42px]">
      {(['kg', 'pcs'] as const).map(u => (
        <button key={u} type="button" aria-pressed={unit === u} onClick={() => onPick(u)}
          className={'px-3 rounded-[7px] text-[13px] font-bold cursor-pointer transition-colors ' + (unit === u ? 'bg-card text-ink-900 shadow-sm' : 'text-muted')}>
          {words ? (u === 'kg' ? 'Kilos (kg)' : 'Pieces (pcs)') : u}
        </button>
      ))}
    </div>
  )
}

// ── Right-Side Receipt Drawer ────────────────────────────────────────────────

function ReceiptDrawer({
  book, day, onDay, rows, onRows, expensesOn, items, isNew, unitOf, onClose, onWrite,
}: {
  book: Book
  day: string
  onDay: (d: string) => void
  rows: Draft[]
  onRows: (fn: (prev: Draft[]) => Draft[]) => void
  expensesOn: boolean
  items: BookItem[]
  isNew: (name: string) => boolean
  unitOf: (name: string) => StockUnit | null
  onClose: () => void
  onWrite: (draft: StockInInput[], keepRows: Draft[]) => void
}) {
  const [backdropHint, setBackdropHint] = useState(false)
  const [acRow, setAcRow] = useState<number | null>(null)
  const [acIdx, setAcIdx] = useState(0)

  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (acRow !== null) setAcRow(null)
        else onClose()
      }
    }
    document.addEventListener('keydown', esc)
    return () => document.removeEventListener('keydown', esc)
  }, [acRow, onClose])

  const set = (k: number, p: Partial<Draft>) => onRows(rs => rs.map((r, i) => i === k ? { ...r, ...p } : r))
  const filled = rows.filter(ready)
  const isDirty = rows.some(dirty)
  const sum = rows.reduce((a, r) => a + (num(r.total) || 0), 0)
  const isPast = day !== today()

  return createPortal(
    <div className="fixed inset-0 z-50 bg-ink-900/45 flex items-end sm:items-stretch sm:justify-end animate-[inv-fade_.18s_ease]"
      onPointerDown={e => {
        if (e.target !== e.currentTarget) return
        if (isDirty) setBackdropHint(true)
        else onClose()
      }}>
      <div role="dialog" aria-label="Stock in receipt" className="w-full max-w-[470px] bg-card rounded-t-[22px] sm:rounded-none max-h-[92dvh] sm:max-h-full h-auto sm:h-full overflow-hidden flex flex-col shadow-sheet font-sans text-main">
        <div className="bg-ink-900 text-chrome-text px-4 py-3 flex items-center gap-2.5">
          <h3 className="font-display font-bold text-[15.5px]">{book === 'kitchen' ? 'Kitchen' : 'Hotel'} Receipt</h3>
          <label className={'ml-auto inline-flex items-center gap-1.5 rounded-[9px] px-2.5 py-1 text-xs border ' + (
            isPast ? 'border-gold-400 bg-gold-400/15 text-gold-400' : 'border-ink-600 bg-ink-800 text-[#CFCBC2]'
          )}>
            <span>{isPast ? 'Past date' : 'Bought'}</span>
            <input type="date" value={day} max={today()} onChange={e => e.target.value && onDay(e.target.value)}
              className="bg-transparent border-0 text-inherit font-bold text-xs cursor-pointer focus:outline-none" />
          </label>
          <button type="button" onClick={onClose}
            className="border border-ink-600 bg-ink-800 text-chrome-text text-xs font-semibold px-2.5 py-1.5 rounded-lg cursor-pointer">
            Close ✕
          </button>
        </div>

        {backdropHint && (
          <div className="bg-gold-100 text-gold-800 text-xs font-semibold px-4 py-2 border-b border-gold-300">
            Tap <b>Close ✕</b> to step away — your draft stays saved.
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-4 bg-page space-y-2.5">
          {rows.map((r, k) => {
            const t = num(r.total)
            const a = num(r.amount)
            const per = t > 0 && a > 0 ? Math.round((t / a) * 100) / 100 : null
            const suspicious = per !== null && (per < 1 || per > 50000)

            const q = r.item.trim().toLowerCase()
            const matches = acRow === k
              ? items.filter(i => !q || i.name.toLowerCase().includes(q)).slice(0, 6)
              : []

            return (
              <div key={k} className="bg-card border border-soft rounded-xl p-3">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-bold text-muted flex items-center gap-2">
                    LINE {k + 1}
                    {r.item.trim() && isNew(r.item) && (
                      <span className="text-[10px] font-extrabold tracking-[0.06em] text-gold-800 bg-gold-100 px-1.5 py-0.5 rounded">NEW ITEM</span>
                    )}
                  </span>
                  {rows.length > 1 && (
                    <button type="button" onClick={() => onRows(rs => rs.filter((_, i) => i !== k))}
                      className="px-2.5 py-1 rounded-full border border-soft bg-page text-xs font-semibold text-muted hover:text-main cursor-pointer">
                      Remove
                    </button>
                  )}
                </div>

                <div className="relative mb-2.5">
                  <label className="block text-xs font-bold text-muted mb-1">Item name</label>
                  <input
                    value={r.item}
                    autoComplete="off"
                    placeholder="e.g. Chicken Breast"
                    className={inputCls}
                    onFocus={() => { setAcRow(k); setAcIdx(0) }}
                    onBlur={() => setTimeout(() => setAcRow(cur => cur === k ? null : cur), 140)}
                    onChange={e => {
                      const v = e.target.value
                      const u = unitOf(v)
                      set(k, u ? { item: v, unit: u } : { item: v })
                      setAcRow(k)
                      setAcIdx(0)
                    }}
                    onKeyDown={e => {
                      if (!matches.length) return
                      if (e.key === 'ArrowDown') { e.preventDefault(); setAcIdx(i => (i + 1) % matches.length) }
                      else if (e.key === 'ArrowUp') { e.preventDefault(); setAcIdx(i => (i - 1 + matches.length) % matches.length) }
                      else if (e.key === 'Enter') {
                        e.preventDefault()
                        const pick = matches[acIdx] || matches[0]
                        set(k, { item: pick.name, unit: pick.unit })
                        setAcRow(null)
                      } else if (e.key === 'Escape') {
                        e.stopPropagation()
                        setAcRow(null)
                      }
                    }}
                  />
                  {matches.length > 0 && (
                    <div className="absolute left-0 right-0 top-[calc(100%+4px)] bg-card border border-soft rounded-[10px] shadow-softLg z-30 max-h-[200px] overflow-y-auto p-1">
                      {matches.map((m, mi) => (
                        <button key={m.id} type="button"
                          onMouseDown={e => { e.preventDefault(); set(k, { item: m.name, unit: m.unit }); setAcRow(null) }}
                          className={'w-full flex justify-between items-center px-2.5 py-2 rounded-lg text-sm text-left cursor-pointer ' + (mi === acIdx ? 'bg-gold-100/60' : 'hover:bg-page')}>
                          <span>{m.name}</span>
                          <span className="text-xs text-muted tabular-nums">{fmtQty(m.quantity)} {m.unit}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-[1fr_auto_0.9fr] gap-2 items-end">
                  <div>
                    <label className="block text-xs font-bold text-muted mb-1">Total spent</label>
                    <div className="relative">
                      <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted font-bold text-[15px] pointer-events-none">₱</span>
                      <input value={r.total} inputMode="decimal" placeholder="1050" className={inputCls + ' pl-6 tabular-nums'}
                        onChange={e => set(k, { total: e.target.value })} />
                    </div>
                  </div>
                  <div className="hidden sm:block">
                    <label className="block text-xs font-bold text-muted mb-1">Unit</label>
                    <UnitSeg unit={r.unit} onPick={u => set(k, { unit: u })} />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-muted mb-1">{r.unit === 'kg' ? 'How many kilos' : 'How many pieces'}</label>
                    <input value={r.amount} inputMode="decimal" placeholder={r.unit === 'kg' ? '5' : '30'} className={inputCls + ' tabular-nums'}
                      onChange={e => set(k, { amount: e.target.value })} />
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 mt-2">
                  <div className="sm:hidden">
                    <UnitSeg unit={r.unit} onPick={u => set(k, { unit: u })} />
                  </div>
                  {per !== null && (
                    <div className="ml-auto text-[13px] text-muted tabular-nums">
                      <b className="text-main">{peso(per)}</b> per {r.unit === 'kg' ? 'kilo' : 'piece'}
                    </div>
                  )}
                </div>

                {suspicious && (
                  <div className="mt-2 p-2 rounded-[9px] bg-gold-100 text-gold-800 text-xs font-semibold flex items-center justify-between gap-2">
                    <span>Double-check: {peso(per)}/{r.unit} — did you swap Total spent and How many?</span>
                    <button type="button" onClick={() => set(k, { total: r.amount, amount: r.total })}
                      className="px-2.5 py-1 rounded-lg bg-ink-900 text-gold-400 text-xs font-bold shrink-0 cursor-pointer">
                      Swap
                    </button>
                  </div>
                )}
              </div>
            )
          })}

          <button type="button" onClick={() => onRows(rs => [...rs, blank(rs[rs.length - 1]?.unit ?? 'kg')])}
            className="w-full py-2.5 rounded-full border border-dashed border-soft bg-card text-gold-800 text-[13.5px] font-semibold cursor-pointer hover:border-gold-400">
            + Another item
          </button>

          {expensesOn && (
            <div className="text-xs text-emerald-700 font-semibold pt-1">
              ● Also logs as an expense in Today's Money ({dayName(day)})
            </div>
          )}
        </div>

        <div className="px-4 py-3 pb-[calc(12px+env(safe-area-inset-bottom,0px))] border-t border-soft bg-card flex items-center justify-between gap-3">
          <div>
            <div className="text-xs text-muted">Receipt total</div>
            <div className="font-display text-[19px] font-bold tabular-nums">{peso(sum)}</div>
          </div>
          <button type="button" onClick={() => {
            if (!filled.length) { showToast('Write an item, what was spent and how many', 'info'); return }
            onWrite(filled.map(toInput), rows)
          }} className="min-h-[44px] px-4 rounded-xl bg-gold-400 hover:bg-gold-500 text-ink-900 font-bold text-[14.5px] cursor-pointer">
            {filled.length ? `Write in ${filled.length} item${filled.length > 1 ? 's' : ''}` : 'Write in'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}

// ── Right-Side Edit Drawer ───────────────────────────────────────────────────

function FixDrawer({ line, name, onClose, onDone, onRemove }: {
  line: StockInLine
  name: string
  onClose: () => void
  onDone: (f: { total: number; amount: number; unit: StockUnit; bought_on: string }) => void
  onRemove: () => void
}) {
  const [f, setF] = useState({ total: String(line.total), amount: String(line.amount), unit: line.unit, bought_on: line.bought_on })
  const [confirmRemove, setConfirmRemove] = useState(false)
  const ok = num(f.total) > 0 && num(f.amount) > 0

  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', esc)
    return () => document.removeEventListener('keydown', esc)
  }, [onClose])

  return createPortal(
    <div className="fixed inset-0 z-50 bg-ink-900/45 flex items-end sm:items-stretch sm:justify-end animate-[inv-fade_.18s_ease]"
      onPointerDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div role="dialog" aria-label={`Edit ${name}`} className="w-full max-w-[470px] bg-card rounded-t-[22px] sm:rounded-none max-h-[92dvh] sm:max-h-full h-auto sm:h-full overflow-hidden flex flex-col shadow-sheet font-sans text-main">
        <div className="bg-ink-900 text-chrome-text px-4 py-3 flex items-center justify-between gap-2">
          <h3 className="font-display font-bold text-[15.5px] truncate">Edit: {name}</h3>
          <button type="button" onClick={onClose}
            className="border border-ink-600 bg-ink-800 text-chrome-text text-xs font-semibold px-2.5 py-1.5 rounded-lg cursor-pointer">
            Close ✕
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 bg-page space-y-3">
          <div className="bg-card border border-soft rounded-xl p-3.5 space-y-3">
            <div>
              <label className="block text-xs font-bold text-muted mb-1">Bought on</label>
              <input type="date" value={f.bought_on} max={today()} onChange={e => e.target.value && setF(x => ({ ...x, bought_on: e.target.value }))} className={inputCls} />
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-[1fr_auto_0.9fr] gap-2 items-end">
              <div>
                <label className="block text-xs font-bold text-muted mb-1">Total spent</label>
                <div className="relative">
                  <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted font-bold text-[15px] pointer-events-none">₱</span>
                  <input value={f.total} inputMode="decimal" className={inputCls + ' pl-6 tabular-nums'}
                    onChange={e => setF(x => ({ ...x, total: e.target.value }))} />
                </div>
              </div>
              <div className="hidden sm:block">
                <label className="block text-xs font-bold text-muted mb-1">Unit</label>
                <UnitSeg unit={f.unit} onPick={u => setF(x => ({ ...x, unit: u }))} />
              </div>
              <div>
                <label className="block text-xs font-bold text-muted mb-1">{f.unit === 'kg' ? 'How many kilos' : 'How many pieces'}</label>
                <input value={f.amount} inputMode="decimal" className={inputCls + ' tabular-nums'}
                  onChange={e => setF(x => ({ ...x, amount: e.target.value }))} />
              </div>
            </div>
            <div className="flex items-center justify-between gap-2">
              <div className="sm:hidden">
                <UnitSeg unit={f.unit} onPick={u => setF(x => ({ ...x, unit: u }))} />
              </div>
              {ok && (
                <div className="ml-auto text-[13px] text-muted tabular-nums">
                  <b className="text-main">{peso(Math.round((num(f.total) / num(f.amount)) * 100) / 100)}</b> per {f.unit === 'kg' ? 'kilo' : 'piece'}
                </div>
              )}
            </div>
          </div>

          {confirmRemove && (
            <div className="p-3 rounded-xl bg-danger-50 border border-danger-200 text-[13px] space-y-2 animate-[inv-grow_.2s_ease]">
              <p>Take this line out of the Stock-In log? (You can still Put back later.)</p>
              <div className="flex gap-2">
                <button type="button" onClick={onRemove}
                  className="px-3 py-1.5 rounded-lg bg-danger-500 text-white text-xs font-bold cursor-pointer">
                  Yes, remove line
                </button>
                <button type="button" onClick={() => setConfirmRemove(false)}
                  className="px-3 py-1.5 rounded-lg border border-soft bg-card text-main text-xs font-semibold cursor-pointer">
                  Keep it
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="px-4 py-3 pb-[calc(12px+env(safe-area-inset-bottom,0px))] border-t border-soft bg-card flex items-center justify-between gap-2">
          <button type="button" onClick={() => setConfirmRemove(true)}
            className="min-h-[42px] px-3.5 rounded-xl border border-danger-200 bg-card text-danger-500 text-sm font-semibold cursor-pointer">
            Remove line
          </button>
          <button type="button" onClick={() => ok ? onDone({ total: num(f.total), amount: num(f.amount), unit: f.unit, bought_on: f.bought_on }) : showToast('Write what was spent and how many', 'info')}
            className="min-h-[42px] px-5 rounded-xl bg-gold-400 hover:bg-gold-500 text-ink-900 text-sm font-bold cursor-pointer">
            Save changes
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}

// ── Switch Unit Modal ────────────────────────────────────────────────────────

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
    <div className="fixed inset-0 z-50 bg-ink-900/45 flex items-end sm:items-center justify-center sm:p-4 animate-[inv-fade_.2s_ease]"
      onPointerDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div role="dialog" aria-label={`Switch unit: ${item.name}`}
        className="bg-card w-full max-w-[420px] rounded-t-[18px] sm:rounded-2xl p-4 pb-[calc(16px+env(safe-area-inset-bottom,0px))] sm:pb-4 flex flex-col gap-3 font-sans text-main shadow-softLg">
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
        <button type="button" onClick={done} className="min-h-[44px] rounded-xl bg-gold-400 hover:bg-gold-500 text-ink-900 font-bold cursor-pointer">
          Save unit & count
        </button>
      </div>
    </div>,
    document.body
  )
}

/** The paper the staff count on: every item and a blank to write in. */
function CountSheet({ book, items }: { book: Book; items: BookItem[] }) {
  return (
    <div className="print-root hidden print:block p-6 font-sans text-black">
      <h1 className="text-lg font-bold">{book === 'kitchen' ? 'Kitchen' : 'Hotel'} count · {dayName(today())}</h1>
      <table className="w-full mt-3 text-sm border-collapse">
        <thead><tr className="text-left border-b border-black"><th className="py-1">Item</th><th className="py-1 w-40">Counted</th><th className="py-1">Note</th></tr></thead>
        <tbody>{items.map(i => (
          <tr key={i.id} className="border-b border-ink-300"><td className="py-2">{i.name}</td><td className="py-2">______ {i.unit}</td><td /></tr>
        ))}</tbody>
      </table>
    </div>
  )
}
