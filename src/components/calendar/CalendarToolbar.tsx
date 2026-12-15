import React, { useEffect, useState } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react'
import { dateToString } from '../../utils/helpers'

interface CalendarToolbarProps {
  monthHeader: string
  /** The grid opens on today (card k154) — the earlier days of the month are
   *  deliberately not shown, and the words beside the title say so. */
  startsToday?: boolean
  /** The day the 31-day window starts on, as `YYYY-MM-DD`. */
  datePickerValue: string
  onPrevMonth: () => void
  onNextMonth: () => void
  /** Jump the window to the day the desk picked. */
  onJumpToDate: (value: string) => void
  onToday: () => void
  /** What the desk still has to do today that the grid cannot show (`TodayStrip`, `NeedsDeskBell`). */
  children?: React.ReactNode
}

const STEP = 'fd-step w-11 h-11 mouse:w-9 mouse:h-9 inline-flex items-center justify-center rounded-md text-muted hover:text-main hover:bg-softbg transition-colors duration-150 active:scale-95 cursor-pointer'

const parseIsoLocal = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number)
  return y && m && d ? new Date(y, m - 1, d) : new Date()
}

export function CalendarToolbar({ monthHeader, startsToday, datePickerValue, onPrevMonth, onNextMonth, onJumpToDate, onToday, children }: CalendarToolbarProps) {
  const [open, setOpen] = useState(false)
  const selected = parseIsoLocal(datePickerValue)
  const [view, setView] = useState(() => ({ year: selected.getFullYear(), month: selected.getMonth() }))

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  // One day either way: the day the window begins on, moved by one. Built from local
  // time parts — the hotel is UTC+8, and a date read as UTC lands on the day before.
  const stepDay = (by: 1 | -1) => {
    const [y, m, d] = datePickerValue.split('-').map(Number)
    if (!y || !m || !d) return
    onJumpToDate(dateToString(new Date(y, m - 1, d + by)))
  }

  const togglePicker = () => {
    setOpen(o => {
      if (!o) {
        const cur = parseIsoLocal(datePickerValue)
        setView({ year: cur.getFullYear(), month: cur.getMonth() })
      }
      return !o
    })
  }

  const stepViewMonth = (delta: number) => {
    setView(v => {
      const d = new Date(v.year, v.month + delta, 1)
      return { year: d.getFullYear(), month: d.getMonth() }
    })
  }

  const todayIso = dateToString(new Date())
  const monthLabel = new Date(view.year, view.month, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
  const firstDow = new Date(view.year, view.month, 1).getDay()
  const gridStart = new Date(view.year, view.month, 1 - firstDow)
  const cells = Array.from({ length: 42 }, (_, i) => {
    const d = new Date(gridStart)
    d.setDate(gridStart.getDate() + i)
    return {
      iso: dateToString(d),
      dayNum: d.getDate(),
      inMonth: d.getMonth() === view.month,
    }
  })

  return (
    <div className="relative flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-4 py-1.5 min-h-12 border-b border-soft flex-shrink-0">
      <div className="flex flex-wrap items-center gap-1.5">
        <div className="inline-flex items-center gap-0.5">
          <button type="button" onClick={onPrevMonth} title="Back a month" aria-label="Back a month" className={STEP + ' fd-step-l'}>
            <ChevronsLeft className="w-4 h-4" />
          </button>
          <button type="button" onClick={() => stepDay(-1)} title="Back a day" aria-label="Back a day" className={STEP + ' fd-step-l'}>
            <ChevronLeft className="w-4 h-4" />
          </button>

          {/* Option 1: Pure button trigger opening a fast Daweez mini-month calendar popover */}
          <div className="relative">
            <button
              type="button"
              onClick={togglePicker}
              aria-expanded={open}
              title="Jump to a day — the calendar runs 31 days from it"
              className={'h-11 mouse:h-9 px-2 rounded-md inline-flex items-center gap-1.5 font-display font-bold text-[17px] sm:text-[18px] text-main tracking-tight border transition-colors cursor-pointer ' +
                (open ? 'border-gold-400 bg-gold-100' : 'border-transparent hover:border-soft hover:bg-softbg')}
            >
              <span>{monthHeader}</span>
              <ChevronDown className={'w-3.5 h-3.5 text-muted shrink-0 transition-transform duration-150 ' + (open ? 'rotate-180' : '')} aria-hidden="true" />
            </button>

            {open && (
              <>
                <button type="button" aria-label="Close date picker" onClick={() => setOpen(false)} className="fixed inset-0 z-40 cursor-default" />
                <div className="absolute left-0 top-full z-50 mt-1.5 w-[296px] max-w-[calc(100vw-2rem)] rounded-xl border border-gold-400 bg-card p-3 shadow-softLg animate-in fade-in duration-150">
                  <div className="flex items-center justify-between mb-2">
                    <button type="button" onClick={() => stepViewMonth(-1)} aria-label="Previous month"
                      className="w-8 h-8 rounded-lg border border-soft bg-card text-main grid place-items-center hover:bg-softbg cursor-pointer">
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <span className="font-display text-[14px] font-bold text-main">{monthLabel}</span>
                    <button type="button" onClick={() => stepViewMonth(1)} aria-label="Next month"
                      className="w-8 h-8 rounded-lg border border-soft bg-card text-main grid place-items-center hover:bg-softbg cursor-pointer">
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="grid grid-cols-7 text-center text-[11px] font-bold text-muted mb-1">
                    <span>Su</span><span>Mo</span><span>Tu</span><span>We</span><span>Th</span><span>Fr</span><span>Sa</span>
                  </div>

                  <div className="grid grid-cols-7 gap-0.5">
                    {cells.map(c => {
                      const isSel = c.iso === datePickerValue
                      const isToday = c.iso === todayIso
                      return (
                        <button
                          key={c.iso}
                          type="button"
                          onClick={() => { onJumpToDate(c.iso); setOpen(false) }}
                          className={'h-10 mouse:h-9 rounded-lg text-[13px] font-semibold tabular-nums grid place-items-center border transition-colors cursor-pointer ' +
                            (isSel
                              ? 'bg-gold-400 border-gold-400 text-ink-900 font-bold'
                              : isToday
                                ? 'border-gold-400 text-brand-text font-bold hover:bg-gold-100'
                                : c.inMonth
                                  ? 'border-transparent text-main hover:bg-softbg'
                                  : 'border-transparent text-ink-400 font-medium hover:bg-softbg')}
                        >
                          {c.dayNum}
                        </button>
                      )
                    })}
                  </div>

                  <div className="mt-2.5 pt-2 border-t border-soft flex items-center justify-between gap-2">
                    <span className="text-[11.5px] text-muted">31 days from picked date</span>
                    <button
                      type="button"
                      onClick={() => { onToday(); setOpen(false) }}
                      className="min-h-8 px-2.5 rounded-md border border-soft bg-page text-[12px] font-bold text-brand-text hover:bg-gold-100 hover:border-gold-400 transition-colors cursor-pointer"
                    >
                      Today
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>

          <button type="button" onClick={() => stepDay(1)} title="Forward a day" aria-label="Forward a day" className={STEP + ' fd-step-r'}>
            <ChevronRight className="w-4 h-4" />
          </button>
          <button type="button" onClick={onNextMonth} title="Forward a month" aria-label="Forward a month" className={STEP + ' fd-step-r'}>
            <ChevronsRight className="w-4 h-4" />
          </button>
        </div>
        {startsToday && <span className="font-sans text-[13px] font-medium tracking-normal text-muted">from today</span>}
      </div>

      <div className="flex flex-wrap items-center gap-1.5 flex-1 justify-end">
        {children}
        <span className="h-5 w-px bg-soft mx-1" aria-hidden="true" />
        {/* Gold once the window has left today, so the way back is the thing to see. */}
        <button type="button" onClick={onToday} title="Back to today"
          className={'h-11 mouse:h-9 px-3 rounded-md text-[13px] font-semibold transition-colors duration-150 active:scale-95 cursor-pointer ' +
            (startsToday ? 'text-brand-text hover:bg-softbg' : 'fd-away bg-gold-400 text-ink-900 hover:bg-gold-600')}>
          Today
        </button>
      </div>
    </div>
  )
}
