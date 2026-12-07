import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronLeft, ChevronRight } from 'lucide-react'
import { BreakfastPlan } from '../../types/booking'
import { BreakfastPlanLinks } from './BreakfastParts'
import { dateToString, addDays, pesoWhole } from '../../utils/helpers'
import { PriceBox } from '../PriceBox'
import { clockLabel, shortStayOut } from '../../utils/shortStay'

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

const toHHMM = (h12: number, min: number, pm: boolean) =>
  String((h12 % 12) + (pm ? 12 : 0)).padStart(2, '0') + ':' + String(min).padStart(2, '0')

const round5 = (d: Date) => {
  const m = (Math.round((d.getHours() * 60 + d.getMinutes()) / 5) * 5) % 1440
  return { h24: Math.floor(m / 60), min: m % 60 }
}

/**
 * **A short stay's check-in time, picked on a clock dial** (2026-12-07). Hours first, then
 * 5-minute steps, with a live `Out by` preview and `Now` when the stay is today.
 */
export function ClockPick({ value, checkIn, hours, half, fits, onPick }: {
  value: string
  checkIn: string
  hours: number
  half: 0 | 1
  fits: (hhmm: string) => boolean
  onPick: (hhmm: string) => void
}) {
  const init = () => {
    if (value) {
      const h24 = +value.slice(0, 2)
      return { hour: h24 % 12 || 12, min: +value.slice(3, 5), pm: h24 >= 12 }
    }
    if (checkIn === dateToString(new Date())) {
      const { h24, min } = round5(new Date())
      return { hour: h24 % 12 || 12, min, pm: h24 >= 12 }
    }
    return { hour: half === 0 ? 9 : 2, min: 0, pm: half === 1 }
  }
  const [start] = useState(init)
  const [hour, setHour] = useState(start.hour)
  const [min, setMin] = useState(start.min)
  const [pm, setPm] = useState(start.pm)
  const [mode, setMode] = useState<'hour' | 'minute'>('hour')
  const [dragging, setDragging] = useState(false)
  const dialRef = useRef<HTMLDivElement>(null)
  const warnRef = useRef<HTMLParagraphElement>(null)

  const nope = (el: HTMLElement | null) => {
    if (!el) return
    el.classList.remove('bw-nope'); void el.offsetWidth; el.classList.add('bw-nope')
  }

  const hhmm = toHHMM(hour, min, pm)
  const ok = fits(hhmm)
  const out = shortStayOut({ check_in: checkIn, stay_start: hhmm, stay_hours: hours })
  const isToday = checkIn === dateToString(new Date())

  const stepFromPoint = (clientX: number, clientY: number) => {
    const r = dialRef.current?.getBoundingClientRect()
    if (!r) return null
    const dx = clientX - (r.left + r.width / 2)
    const dy = clientY - (r.top + r.height / 2)
    const deg = (Math.atan2(dx, -dy) * 180 / Math.PI + 360) % 360
    const step = Math.round(deg / 30) % 12
    return mode === 'hour' ? (step === 0 ? 12 : step) : step * 5
  }

  const applyStep = (v: number) => {
    if (mode === 'hour') setHour(v)
    else setMin(v)
  }

  const commitMinute = (m: number) => {
    const t = toHHMM(hour, m, pm)
    if (fits(t)) onPick(t)
    else nope(warnRef.current)
  }

  const CX = 92, R = 70
  const deg = mode === 'hour' ? (hour % 12) * 30 : min * 6
  const markers = mode === 'hour'
    ? [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]
    : [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55]

  const UNIT = 'px-1 pb-0.5 font-display text-[22px] font-extrabold tabular-nums leading-none cursor-pointer transition-colors '

  return (
    <div className="p-1 select-none">
      <div className="flex items-center justify-between gap-2 pb-1">
        <div className="flex items-baseline gap-0.5">
          <button type="button" onClick={() => setMode('hour')} aria-label="Pick hour"
            className={UNIT + (mode === 'hour' ? 'text-ink-900 border-b-2 border-gold-400' : 'text-muted hover:text-ink-900')}>
            {hour}
          </button>
          <span className="font-display text-[20px] font-extrabold text-muted leading-none">:</span>
          <button type="button" onClick={() => setMode('minute')} aria-label="Pick minute"
            className={UNIT + (mode === 'minute' ? 'text-ink-900 border-b-2 border-gold-400' : 'text-muted hover:text-ink-900')}>
            {String(min).padStart(2, '0')}
          </button>
        </div>
        <div role="radiogroup" aria-label="AM or PM" className="relative grid grid-cols-2 p-0.5 rounded-[2px] shadow-[inset_0_0_0_1px_#E5E5E5]">
          <span aria-hidden="true" className={'absolute top-0.5 bottom-0.5 left-0.5 w-[calc(50%-2px)] rounded-[1px] bg-ink-900 transition-transform duration-[350ms] ease-[cubic-bezier(.34,1.56,.64,1)] ' + (pm ? 'translate-x-full' : 'translate-x-0')} />
          {[false, true].map(isPm => (
            <button key={String(isPm)} type="button" role="radio" aria-checked={pm === isPm} onClick={() => setPm(isPm)}
              className={'relative w-[30px] h-6 text-[10.5px] font-bold transition-colors duration-200 cursor-pointer ' + (pm === isPm ? 'text-white' : 'text-muted hover:text-ink-900')}>
              {isPm ? 'PM' : 'AM'}
            </button>
          ))}
        </div>
      </div>

      <div ref={dialRef}
        onPointerDown={e => {
          if (e.button !== 0) return
          e.currentTarget.setPointerCapture(e.pointerId)
          setDragging(true)
          const v = stepFromPoint(e.clientX, e.clientY)
          if (v != null) applyStep(v)
        }}
        onPointerMove={e => {
          if (!dragging) return
          const v = stepFromPoint(e.clientX, e.clientY)
          if (v != null) applyStep(v)
        }}
        onPointerUp={e => {
          if (!dragging) return
          setDragging(false)
          const v = stepFromPoint(e.clientX, e.clientY)
          if (v == null) return
          if (mode === 'hour') { setHour(v); setMode('minute') }
          else { setMin(v); commitMinute(v) }
        }}
        onPointerCancel={() => setDragging(false)}
        className="relative w-[184px] h-[184px] mx-auto my-2 rounded-full bg-card border border-ink-200 select-none touch-none cursor-pointer">
        <svg viewBox="0 0 184 184" className="pointer-events-none absolute inset-0 w-full h-full">
          <g style={{ '--deg': deg + 'deg' } as React.CSSProperties}
            className={'origin-[92px_92px] rotate-[var(--deg)] ' + (dragging ? '' : 'transition-transform duration-200 ease-[cubic-bezier(.22,1,.36,1)]')}>
            <line x1="92" y1="92" x2="92" y2={92 - 70} stroke="#1C1C1C" strokeWidth="2" strokeLinecap="round" />
            <circle cx="92" cy={92 - 70} r="15" fill={ok ? '#1C1C1C' : '#DC2626'} />
          </g>
          <circle cx="92" cy="92" r="3.5" fill="#1C1C1C" />
        </svg>
        {markers.map((n, i) => {
          const rad = (i * 30 * Math.PI) / 180
          const x = CX + R * Math.sin(rad)
          const y = CX - R * Math.cos(rad)
          const selected = mode === 'hour' ? n === hour : n === min
          const taken = mode === 'hour' ? !fits(toHHMM(n, 0, pm)) && !fits(toHHMM(n, 30, pm)) : !fits(toHHMM(hour, n, pm))
          return (
            <button key={n} type="button"
              onClick={e => {
                if (e.detail !== 0) return
                if (mode === 'hour') { setHour(n); setMode('minute') }
                else { setMin(n); commitMinute(n) }
              }}
              style={{ '--x': x + 'px', '--y': y + 'px' } as React.CSSProperties}
              className={'absolute left-[var(--x)] top-[var(--y)] -translate-x-1/2 -translate-y-1/2 w-[30px] h-[30px] rounded-full grid place-items-center text-[11.5px] tabular-nums ' +
                (selected ? 'text-white font-extrabold' : taken ? 'text-muted opacity-40 line-through' : 'font-semibold text-ink-900')}>
              {mode === 'hour' ? n : String(n).padStart(2, '0')}
            </button>
          )
        })}
      </div>

      <p ref={warnRef} className={!ok ? 'text-[10.5px] font-bold text-danger-600 text-center' : 'text-[10.5px] font-semibold text-muted text-center tabular-nums'}>
        {!ok ? 'Runs into next booking' : out ? <>Out by <span className="text-ink-900 font-bold">{dateToString(out) !== checkIn ? out.toLocaleDateString('en-US', { weekday: 'short' }) + ' · ' : ''}{clockLabel(out)}</span></> : '—'}
      </p>

      <div className="flex items-center gap-1.5 mt-2">
        {isToday && (
          <button type="button" onClick={() => {
            const { h24, min: m } = round5(new Date())
            const h = h24 % 12 || 12, isPm = h24 >= 12
            setHour(h); setMin(m); setPm(isPm)
            const t = toHHMM(h, m, isPm)
            if (fits(t)) onPick(t)
            else nope(warnRef.current)
          }} className="px-2.5 h-7 rounded-[3px] border border-ink-200 text-[11px] font-bold text-ink-700 hover:bg-gold-100 active:scale-95 transition cursor-pointer">
            Now
          </button>
        )}
        <button type="button" disabled={!ok} onClick={() => onPick(hhmm)}
          className="flex-1 h-7 inline-flex items-center justify-center gap-1 rounded-[3px] bg-ink-900 text-white text-[11px] font-bold hover:bg-ink-700 disabled:opacity-40 disabled:cursor-not-allowed active:scale-95 transition cursor-pointer">
          <Check className="w-3 h-3" strokeWidth={3} /> Set
        </button>
      </div>
    </div>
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
export function MonthPick({ end, checkIn, checkOut, singleDay, free, taken, sameDay, onPick }: {
  end: 'in' | 'out'; checkIn: string; checkOut: string
  /** A short stay lives on one day: highlight only its day, not the day after. */
  singleDay?: boolean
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
  const nights = singleDay ? 1 : Math.max(1, Math.round((new Date(checkOut).getTime() - new Date(checkIn).getTime()) / 86400000))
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
          const tone = singleDay
            ? (d === checkIn ? edge + ' rounded-lg' : 'hover:bg-gold-100 hover:rounded-lg')
            : (d === checkIn ? edge + ' rounded-l-lg' : d === checkOut ? edge + ' rounded-r-lg' : stay ? 'bg-gold-100' : 'hover:bg-gold-100 hover:rounded-lg')
          const other = !d.startsWith(month) && d !== checkIn && (singleDay || d !== checkOut)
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
