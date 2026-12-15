import React from 'react'
import { ChevronDown, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react'
import { dateToString } from '../../utils/helpers'

interface CalendarToolbarProps {
  monthHeader: string
  /** The grid opens on today (card k154) — the earlier days of the month are
   *  deliberately not shown, and the words beside the title say so. */
  startsToday?: boolean
  /** The day the 31-day window starts on, as `YYYY-MM-DD` for the date box. */
  datePickerValue: string
  onPrevMonth: () => void
  onNextMonth: () => void
  /** Jump the window to the day the desk picked (option A, card k154). */
  onJumpToDate: (value: string) => void
  onToday: () => void
  /** What the desk still has to do today that the grid cannot show (`TodayStrip`). */
  children?: React.ReactNode
}

const STEP = 'fd-step w-11 h-11 mouse:w-9 mouse:h-9 inline-flex items-center justify-center rounded-md text-muted hover:text-main hover:bg-softbg transition-colors duration-150 active:scale-95 cursor-pointer'

export function CalendarToolbar({ monthHeader, startsToday, datePickerValue, onPrevMonth, onNextMonth, onJumpToDate, onToday, children }: CalendarToolbarProps) {
  // One day either way: the day the window begins on, moved by one. Built from local
  // time parts — the hotel is UTC+8, and a date read as UTC lands on the day before.
  const stepDay = (by: 1 | -1) => {
    const [y, m, d] = datePickerValue.split('-').map(Number)
    if (!y || !m || !d) return
    onJumpToDate(dateToString(new Date(y, m - 1, d + by)))
  }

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
          {/* Integrated clickable date-range title: removes the duplicate date box while keeping native jump-to-day. */}
          <label
            title="Jump to a day — the calendar runs 31 days from it"
            className="relative h-11 mouse:h-9 px-2 rounded-md inline-flex items-center gap-1.5 font-display font-bold text-[17px] sm:text-[18px] text-main tracking-tight hover:bg-softbg transition-colors cursor-pointer"
          >
            <span>{monthHeader}</span>
            <ChevronDown className="w-3.5 h-3.5 text-muted shrink-0" aria-hidden="true" />
            <input
              type="date"
              value={datePickerValue}
              onChange={e => { if (e.target.value) onJumpToDate(e.target.value) }}
              aria-label="Jump to a day"
              className="absolute inset-0 opacity-0 w-full h-full cursor-pointer text-base"
            />
          </label>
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
