import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { BreakfastPlan } from '../../types/booking'
import { BreakfastPlanLinks } from './BreakfastParts'
import { dateToString, addDays, pesoWhole } from '../../utils/helpers'
import { PriceBox } from '../PriceBox'
import { markSeen } from '../../utils/newMarks'
import { NewTag } from '../NewMark'
import { clockLabel, readTime } from '../../utils/shortStay'
import { showToast } from '../../utils/toast'

/**
 * **Rooms on the bill** (the mock, Sebastian, 2026-10-24): the pieces that float over the
 * new-booking bill's room lines. A list or a month opens under what was tapped and never pushes
 * the bill ("like the calendar, this shouldn't make space in the billing when opened"); above it
 * when there is no room below. A tap anywhere else, or Esc, puts it away.
 */
export function Floating({ at, sheet, right, width, label, nested, grows, onClose, children }: {
  /** What it opens under, asked again each time it is placed: the line it belongs to may be drawn anew. */
  at: () => HTMLElement; sheet: HTMLElement; right?: boolean; label: string
  /** Left out, the box is as wide as what is in it (Sebastian, 2026-10-27: "the design should use only
   *  as much as the content and interaction it requires"). */
  width?: number
  /** **A popup opened from inside another** (the payment's How paid?, Sebastian, 2026-10-28: "this is
   *  supposed to be another popup, and shouldn't change the size of the original popup"). The one
   *  beneath stays open while it is tapped, and Esc puts away only this one. */
  nested?: boolean
  /** It unfolds while it is open, so it stays on the side it opened on: a dish tapped must not move the dishes. */
  grows?: boolean
  onClose: () => void; children: React.ReactNode
}) {
  const box = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number; up: boolean } | null>(null)
  const side = useRef<boolean | null>(null)
  useLayoutEffect(() => {
    const place = () => {
      const el = box.current
      if (!el) return
      const width = el.offsetWidth
      const a = at().getBoundingClientRect(), s = sheet.getBoundingClientRect(), h = el.offsetHeight
      const up = (grows ? side.current : null) ?? (a.bottom + 6 + h > s.bottom - 8 && a.top - h - 6 > s.top + 8)
      side.current = up
      const left = Math.min(Math.max(8, (right ? a.right - width : a.left) - s.left), s.width - width - 8)
      const top = up ? Math.max(8, a.top - s.top - h - 6) : a.bottom - s.top + 6
      // Placed again on every draw of the bill; left where it is, it draws nothing more.
      setPos(p => p && p.left === left && p.top === top && p.up === up ? p : { left, top, up })
    }
    place()
    addEventListener('resize', place)
    return () => removeEventListener('resize', place)
  }, [at, sheet, right, width, grows, children])
  // Put away, it shrinks back for a tenth of a second instead of vanishing (Sebastian, 2026-10-30:
  // "keep them fast and snappy"): a lifeless copy plays the way out, so nothing waits on it.
  // Made as the box goes, in the same frame, so it never blinks out first.
  useLayoutEffect(() => {
    const el = box.current, parent = el?.parentElement
    return () => {
      if (!el || !parent || matchMedia('(prefers-reduced-motion: reduce)').matches) return
      const ghost = el.cloneNode(true) as HTMLElement
      ghost.classList.remove('br-float'); ghost.classList.add('br-out')
      ghost.removeAttribute('role'); ghost.setAttribute('aria-hidden', 'true'); ghost.inert = true
      parent.appendChild(ghost)
      setTimeout(() => ghost.remove(), 90)
      // Still in the page means it was not put away (React's check run in development): no copy.
      requestAnimationFrame(() => { if (el.isConnected) ghost.remove() })
    }
  }, [])
  // Opened below the edge of the screen: the bill glides up just enough to show all of it.
  useEffect(() => { if (pos) box.current?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }) }, [!!pos]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const away = (e: PointerEvent) => {
      const t = e.target as Node
      if (box.current?.contains(t) || at().contains(t)) return
      if (!nested && t instanceof Element && t.closest('[data-nested]')) return
      onClose()
    }
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (!nested && document.querySelector('[data-nested]')) return
      e.stopPropagation(); onClose()
    }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', esc, true)
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc, true) }
  }, [at, onClose, nested])
  return createPortal(
    <div ref={box} role="dialog" aria-label={label} data-screen data-nested={nested || undefined}
      style={{ width, '--x': (pos?.left ?? 0) + 'px', '--y': (pos?.top ?? 0) + 'px' } as React.CSSProperties}
      className={(pos ? '' : 'invisible ') + (width ? '' : 'w-max max-w-[calc(100%-16px)] ') + (pos?.up ? (right ? 'origin-bottom-right' : 'origin-bottom-left') : right ? 'origin-top-right' : 'origin-top-left') + ' left-[var(--x)] top-[var(--y)] br-float print:hidden absolute z-30 p-1.5 rounded-[3px] bg-paper-50 border-[1.5px] border-ink-900 shadow-[0_10px_24px_-14px_rgba(28,28,28,0.35)] max-h-80 overflow-y-auto overflow-x-hidden [scrollbar-gutter:stable] [scrollbar-width:thin]'}>
      {children}
    </div>,
    sheet,
  )
}

const LI = 'w-full flex items-center gap-2 px-2 py-[7px] border-b border-dotted border-ink-200 last:border-b-0 text-left text-[11.5px] font-semibold text-ink-900 whitespace-nowrap cursor-pointer hover:text-gold-800 focus-visible:text-gold-800 focus-visible:outline-none active:scale-[0.98] transition-[background-color,transform] bw-rise'
const AMT = 'ml-auto font-mono text-[10.5px] font-medium text-ink-700'

/** `taken`: the first night someone else has it on those dates ("10/29"), '' when free. `mine`: it is on this bill already. */
export interface UnitOption { id: string; label: string; rate: number; count: number; diff: number; venue: boolean; taken: string; mine?: boolean }

/** Every room (then the venues) in order: what each costs and what the bill changes by; a taken one says so and still picks. */
export function UnitList({ options, adding, onPick }: { options: UnitOption[]; adding: boolean; onPick: (id: string) => void }) {
  const firstVenue = options.findIndex(o => o.venue)
  return (
    <>
      {options.map((o, i) => (
        <React.Fragment key={o.id}>
          {adding && i === firstVenue && <p className="px-2 pt-2 pb-0.5 text-[9px] font-bold uppercase tracking-[0.08em] text-muted">Venues</p>}
          <button type="button" onClick={() => onPick(o.id)} style={{ '--i': i } as React.CSSProperties} className={LI + (o.taken ? ' text-muted' : '')}>
            <span className="min-w-0 truncate">{o.label}</span>
            {o.mine
              ? <span className="px-1.5 py-px rounded bg-ink-900 text-[9.5px] font-bold text-white">On this bill</span>
              : o.taken
              ? <span className="px-1.5 rounded border border-ink-200 text-[9.5px] font-bold text-muted">Taken {o.taken}</span>
              : <span className={'px-1.5 py-px rounded text-[9.5px] font-bold ' + (o.diff > 0 ? 'bg-gold-100 text-gold-800' : o.diff < 0 ? 'bg-emerald-50 text-emerald-800' : 'bg-ink-100 text-muted')}>
                {o.diff === 0 ? 'Same price' : (o.diff > 0 ? '+' : '−') + pesoWhole(Math.abs(o.diff))}
              </span>}
            <span className={AMT + ' shrink-0' + (o.taken ? ' !text-muted' : '')}>{pesoWhole(o.rate)} × {o.count}</span>
          </button>
        </React.Fragment>
      ))}
      {options.length === 0 && <p className="px-2 py-1.5 text-[10px] text-muted">Every room is on this bill.</p>}
    </>
  )
}

/** A venue's kinds, the one it is ticked ("make it more contextual": only the kind it is shows on the line). */
export function KindList({ kinds, chosen, onPick }: { kinds: { key: string; label: string; price: number }[]; chosen: string; onPick: (key: string) => void }) {
  return (
    <div role="radiogroup">
      {kinds.map((k, i) => (
        <button key={k.key} type="button" role="radio" aria-checked={k.key === chosen} onClick={() => onPick(k.key)} style={{ '--i': i } as React.CSSProperties} className={LI + ' group'}>
          {k.label}<span className={AMT}>{pesoWhole(k.price)} a day</span>
          <span aria-hidden="true" className="w-3.5 text-center opacity-0 scale-50 group-aria-checked:opacity-100 group-aria-checked:scale-100 transition-[opacity,transform] duration-300 ease-[cubic-bezier(.34,1.56,.64,1)]">✓</span>
        </button>
      ))}
    </div>
  )
}

/**
 * **How long the stay is**: a day (a room's night) or the hours it is sold for, each at its price
 * (Sebastian, 2026-10-27, the "Day or Hours" mock). Hours ask which half of the day; a half taken by
 * another booking cannot be picked, and hours with neither half free cannot either.
 */
export function LengthList({ lengths, chosen, half, timed, fits, onPick, onHalf }: {
  lengths: { h: number; label: string; price: number }[]
  chosen: number
  half: 0 | 1
  /** The stay has a check-in time, which says the half: no Morning / Afternoon to pick. */
  timed?: boolean
  fits: (hours: number, half: 0 | 1) => boolean
  onPick: (hours: number) => void
  onHalf: (half: 0 | 1) => void
}) {
  return (
    <div className="min-w-[180px]">
      <div role="radiogroup" aria-label="How long">
        {lengths.map((l, i) => {
          const off = l.h > 0 && !fits(l.h, 0) && !fits(l.h, 1)
          return (
            <button key={l.h + l.label} type="button" role="radio" aria-checked={l.h === chosen} disabled={off} onClick={() => onPick(l.h)}
              style={{ '--i': i } as React.CSSProperties} className={LI + ' group disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent'}>
              <span aria-hidden="true" className="w-3 text-center opacity-0 scale-50 group-aria-checked:opacity-100 group-aria-checked:scale-100 transition-[opacity,transform] duration-300 ease-[cubic-bezier(.34,1.56,.64,1)]">✓</span>
              {l.label}<span className={AMT}>{off ? 'Taken' : pesoWhole(l.price)}</span>
            </button>
          )
        })}
      </div>
      {chosen > 0 && !timed && (
        <div role="radiogroup" aria-label="Which half of the day" className="flex gap-0.5 mx-1 mt-1 pt-1.5 border-t border-ink-200 bw-rise">
          {([0, 1] as const).map(hf => (
            <button key={hf} type="button" role="radio" aria-checked={half === hf} disabled={!fits(chosen, hf)} onClick={() => onHalf(hf)}
              className="relative flex-1 px-2.5 py-[5px] rounded-md text-[11px] font-bold text-ink-600 aria-checked:text-ink-900 hover:bg-gold-100 disabled:opacity-35 disabled:cursor-not-allowed disabled:hover:bg-transparent active:scale-95 transition-[background-color,color,transform] cursor-pointer
                after:absolute after:left-[22%] after:right-[22%] after:bottom-px after:h-0.5 after:rounded-full after:bg-gold-400 after:scale-x-0 aria-checked:after:scale-x-100 after:transition-transform after:duration-300 after:ease-[cubic-bezier(.34,1.56,.64,1)]">
              {hf ? 'Afternoon' : 'Morning'}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/**
 * **A short stay's check-in time, typed on the bill** (Sebastian, 2026-12-02, option C of the "Short stay
 * start time" mock). Typed the way it is said — 5, 5pm, 8:55 pm — and lit gold until it is in, since
 * the calendar holds only the half that was tapped until then. Saved as `HH:MM` (`readTime`).
 */
export function StartTime({ value, onSet, ask }: { value: string; onSet: (v: string) => boolean; ask?: boolean }) {
  const shown = value ? clockLabel(new Date(2000, 0, 1, +value.slice(0, 2), +value.slice(3, 5))) : ''
  const [draft, setDraft] = React.useState(shown)
  const [was, setWas] = React.useState(shown)
  if (was !== shown) { setWas(shown); setDraft(shown) }
  const commit = () => {
    if (draft.trim() === shown) return
    if (!draft.trim()) { onSet(''); return }
    const v = readTime(draft)
    if (!v) { showToast('Type the time like 5:00 PM.', 'error'); return }
    if (!onSet(v)) setDraft(shown)
  }
  return (
    <span className={'relative inline-flex mt-0.5 rounded ' + (value ? '' : 'bill-ask')} onPointerDown={() => markSeen('short-stay-time')}>
      <input type="text" value={draft} onChange={e => setDraft(e.target.value)} onBlur={commit}
        onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
        autoFocus={ask && !value} placeholder="e.g. 5:00 PM" aria-label="Check-in time" data-track="short stay check-in time"
        className="w-[96px] bg-transparent px-0.5 py-px text-[16px] sm:text-[12.5px] font-bold text-ink-900 tabular-nums border-0 border-b-[1.5px] border-dashed border-gold-400 focus:border-solid focus:bg-gold-100 outline-none placeholder:font-medium placeholder:text-paper-400" />
      <NewTag id="short-stay-time" />
    </span>
  )
}

/**
 * Breakfast is one line for the whole bill (Sebastian, 2026-10-24: "if theres more than 1 room with
 * breakfast, just merge them in this one row"); its name opens a switch for each room ("more like a
 * drop down and toggle"). A room with no breakfast price asks for one first.
 */
export function BreakfastList({ rows, pricing, plans, onPlan, onToggle, onPrice, onPriced }: {
  rows: { id: string; label: string; price: number | null; count: number; on: boolean }[]
  pricing: string | null
  plans: Record<string, BreakfastPlan>
  onPlan: (id: string, plan: BreakfastPlan) => void
  onToggle: (id: string) => void
  onPrice: (id: string | null) => void
  onPriced: (id: string, price: number) => void
}) {
  return (
    <>
      {rows.map((r, i) => pricing === r.id ? (
        <div key={r.id} className="flex items-center gap-2 px-2 py-1 rounded-lg bg-gold-100 text-[11.5px] font-semibold text-ink-900 bw-rise">
          {r.label}
          <PriceBox className="ml-auto h-7 text-[12px]" label={null} onBack={() => onPrice(null)} onSave={p => onPriced(r.id, p)} />
        </div>
      ) : (
        <React.Fragment key={r.id}>
          <button type="button" role="switch" aria-checked={r.on} style={{ '--i': i } as React.CSSProperties}
            onClick={() => (r.price === null && !r.on ? onPrice(r.id) : onToggle(r.id))} className={LI}>
            {r.label}
            <span className={AMT + ' mr-1'}>{r.price === null ? 'Set price' : pesoWhole(r.price) + ' × ' + r.count}</span>
            <span aria-hidden="true" className="br-sw" />
          </button>
          {r.on && (
            <BreakfastPlanLinks plan={plans[r.id]} onChange={p => onPlan(r.id, p)}
              others={rows.filter(o => o.id !== r.id && o.on && plans[o.id]?.items.length).map(o => ({ name: o.label.split(' · ')[0], items: plans[o.id].items }))} />
          )}
        </React.Fragment>
      ))}
    </>
  )
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

/**
 * A month under the date tapped (Sebastian, 2026-10-24: "show a calendar to make it easier"). A new
 * check-in moves the stay and its nights come along; a new check-out changes the nights. A night
 * someone else has is struck through and refuses with a shake.
 *
 * The days either side of the month are there to tap too, a whole week when the month starts on a
 * Sunday or ends on a Saturday. A guest due out Sun Nov 1 left on Sat Oct 31 (the staff, 2026-10-31):
 * the month opened on November, where the 1st is the first square, and they could not change it.
 */
export function MonthPick({ end, checkIn, checkOut, free, taken, sameDay, onPick }: {
  end: 'in' | 'out'; checkIn: string; checkOut: string
  free: (from: string, to: string) => boolean
  /** Said over the month when someone else has these dates: they show gold until they move. */
  taken?: string
  /** Said when the check-in day is tapped for the check-out, which a shake alone did not explain. */
  sameDay?: string
  onPick: (checkIn: string, checkOut: string) => void
}) {
  const [month, setMonth] = useState((end === 'in' ? checkIn : checkOut).slice(0, 7))
  const [said, setSaid] = useState(false)
  const [y, m] = month.split('-').map(Number)
  const before = new Date(y, m - 1, 1).getDay() || 7, len = new Date(y, m, 0).getDate()
  const after = 7 - (before + len) % 7
  const today = dateToString(new Date())
  const nights = Math.max(1, Math.round((new Date(checkOut).getTime() - new Date(checkIn).getTime()) / 86400000))
  const step = (k: number) => { const t = new Date(y, m - 1 + k, 1); setMonth(dateToString(t).slice(0, 7)) }
  const nope = (el: HTMLElement) => { el.classList.remove('bw-nope'); void el.offsetWidth; el.classList.add('bw-nope') }
  const tap = (d: string, el: HTMLElement) => {
    if (end === 'in') {
      if (!free(d, addDays(d, nights))) return nope(el)
      onPick(d, addDays(d, nights))
    } else {
      if (d === checkIn) setSaid(true)
      if (d <= checkIn || !free(checkIn, d)) return nope(el)
      onPick(checkIn, d)
    }
  }
  const NAV = 'w-[26px] h-[26px] grid place-items-center rounded-lg text-ink-700 hover:bg-gold-100 active:scale-90 transition cursor-pointer'
  return (
    <div className="p-1">
      <div className="flex items-center justify-between mb-1.5 font-display text-[12px] font-bold text-ink-900">
        <button type="button" onClick={() => step(-1)} aria-label="Previous month" className={NAV}><ChevronLeft className="w-3.5 h-3.5" /></button>
        <span>{end === 'in' ? 'Check in' : 'Check out'} · {MONTHS[m - 1]} {y}</span>
        <button type="button" onClick={() => step(1)} aria-label="Next month" className={NAV}><ChevronRight className="w-3.5 h-3.5" /></button>
      </div>
      {taken && <p className="mb-1 px-1 text-[10px] font-semibold text-gold-800 bw-rise">{taken}</p>}
      {said && sameDay && <p className="mb-1 px-1 text-[10px] font-semibold text-gold-800 bw-rise">{sameDay}</p>}
      <div className="grid grid-cols-7 text-center text-[9px] font-bold text-muted pb-0.5">{['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => <span key={i}>{d}</span>)}</div>
      <div className="grid grid-cols-7">
        {Array.from({ length: before + len + after }, (_, i) => {
          const d = addDays(month + '-01', i - before)
          const sold = !free(d, addDays(d, 1)) && !(d >= checkIn && d < checkOut)
          const stay = d >= checkIn && d < checkOut
          const edge = taken ? 'bg-gold-500 text-white' : 'bg-ink-900 text-white'
          const tone = d === checkIn ? edge + ' rounded-l-lg' : d === checkOut ? edge + ' rounded-r-lg' : stay ? 'bg-gold-100' : 'hover:bg-gold-100 hover:rounded-lg'
          const other = !d.startsWith(month) && d !== checkIn && d !== checkOut
          const day = Number(d.slice(8))
          return (
            <button key={d} type="button" onClick={e => tap(d, e.currentTarget)} aria-label={MONTHS[Number(d.slice(5, 7)) - 1] + ' ' + day + (sold ? ', taken' : '')}
              className={'h-[30px] grid place-items-center text-[11.5px] font-semibold active:scale-90 transition-[background-color,transform] ' + tone +
                (sold ? ' text-muted line-through cursor-not-allowed' : ' cursor-pointer') + (other && !sold ? ' text-muted' : '') + (d === today ? ' shadow-[inset_0_-2px_0_#D0AB60]' : '')}>
              {day}
            </button>
          )
        })}
      </div>
    </div>
  )
}

// The breakfast line's mornings (Sebastian, 2026-10-29: "make the breakfast date editable";
// 2026-11-23: "one day breakfast, then another day none", the mock's option A). Each of the stay's
// mornings is tapped on or off; a morning with breakfast is dark with a gold tick that draws in.
export function MorningPick({ mornings, picked, onToggle, onEvery }: {
  mornings: string[]; picked: string[]
  onToggle: (day: string) => void; onEvery: () => void
}) {
  if (mornings.length === 0) return null
  const first = mornings[0], last = mornings[mornings.length - 1]
  const days: string[] = []
  for (let d = first; d <= last; d = addDays(d, 1)) days.push(d)
  const [y, m] = first.split('-').map(Number)
  const lead = new Date(y, m - 1, Number(first.slice(8))).getDay()
  const months = [...new Set(days.map(d => MONTHS[Number(d.slice(5, 7)) - 1]))].join(' – ')
  const count = mornings.filter(d => picked.includes(d)).length
  return (
    <div className="p-1">
      <div className="mb-1.5 text-center font-display text-[12px] font-bold text-ink-900">Breakfast mornings · {months}</div>
      <div className="grid grid-cols-7 text-center text-[9px] font-bold text-muted pb-0.5">{['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => <span key={i}>{d}</span>)}</div>
      <div className="grid grid-cols-7 gap-px">
        {Array.from({ length: lead }, (_, i) => <span key={'x' + i} />)}
        {days.map(d => {
          const ok = mornings.includes(d), on = ok && picked.includes(d)
          return (
            <button key={d} type="button" disabled={!ok} onClick={() => onToggle(d)} aria-pressed={on} aria-label={MONTHS[Number(d.slice(5, 7)) - 1] + ' ' + Number(d.slice(8))}
              className={'relative h-[34px] grid place-items-center rounded-lg text-[11.5px] font-semibold active:scale-90 transition-[background-color,color,transform] ' + (!ok ? 'text-paper-300 cursor-default' : on ? 'bg-ink-900 text-white cursor-pointer' : 'text-ink-900 hover:bg-gold-100 cursor-pointer')}>
              {Number(d.slice(8))}
              {on && <svg aria-hidden="true" viewBox="0 0 10 10" className="absolute right-[3px] top-[3px] w-[9px] h-[9px]"><path className="bf-tick" d="M1.5 5.2l2.3 2.3L8.6 2.6" /></svg>}
            </button>
          )
        })}
      </div>
      <div className="mt-2 flex items-center justify-between text-[11px] text-muted">
        <span><b className="text-ink-900 tabular-nums">{count}</b> of {mornings.length} mornings</span>
        {count < mornings.length && <button type="button" onClick={onEvery} className="px-0.5 py-0.5 font-semibold text-gold-800 border-b-[1.5px] border-dotted border-gold-400 cursor-pointer">Every morning</button>}
      </div>
    </div>
  )
}
