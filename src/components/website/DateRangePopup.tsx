import { useEffect, useState } from 'react'
import { addDays, parseDay } from '../../utils/helpers'

const fmtMonDay = (iso: string) =>
  parseDay(iso).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' })

const fmtShort = (iso: string) =>
  parseDay(iso).toLocaleDateString('en-PH', { weekday: 'short', month: 'short', day: 'numeric' })

const nightsBetween = (a: string, b: string) =>
  Math.max(1, Math.round((parseDay(b).getTime() - parseDay(a).getTime()) / 864e5))

export function DateRangePopup({
  selectedIn,
  selectedOut,
  minDate,
  unit = 'night',
  onChange,
  onClose,
}: {
  selectedIn: string
  selectedOut: string
  minDate: string
  unit?: 'night' | 'day'
  onChange: (inIso: string, outIso: string) => void
  onClose: () => void
}) {
  const [pickStep, setPickStep] = useState<'in' | 'out'>('in')
  const [ym, setYm] = useState(() => {
    const [y, m] = selectedIn.split('-').map(Number)
    return { y, m: m - 1 }
  })

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const [minY, minM] = minDate.split('-').map(Number)
  const canPrev = ym.y > minY || (ym.y === minY && ym.m > minM - 1)
  const first = new Date(Date.UTC(ym.y, ym.m, 1))
  const startDay = first.getUTCDay()
  const daysInMonth = new Date(Date.UTC(ym.y, ym.m + 1, 0)).getUTCDate()
  const monthLabel = first.toLocaleDateString('en-PH', { month: 'long', year: 'numeric', timeZone: 'UTC' })
  const nights = nightsBetween(selectedIn, selectedOut)

  const stepMonth = (delta: number) => {
    setYm(prev => {
      let m = prev.m + delta
      let y = prev.y
      if (m < 0) { m = 11; y -= 1 }
      if (m > 11) { m = 0; y += 1 }
      return { y, m }
    })
  }

  const tapDay = (iso: string) => {
    if (pickStep === 'in' || iso <= selectedIn) {
      onChange(iso, addDays(iso, nights))
      setPickStep('out')
    } else {
      onChange(selectedIn, iso)
      setPickStep('in')
    }
  }

  return (
    <div className="dr-pop-wrap">
      <div className="popup-backdrop" onClick={onClose}>
        <div className="popup-card" role="dialog" aria-modal="true" aria-label="Choose dates" onClick={e => e.stopPropagation()}>
          <div className="popup-head">
            <h4>{pickStep === 'in' ? 'Pick check-in' : 'Pick check-out'}</h4>
            <button type="button" className="popup-x" aria-label="Close" onClick={onClose}>×</button>
          </div>

          <div className="dr-tabs" role="tablist" aria-label="Check-in and Check-out">
            <button
              type="button"
              role="tab"
              aria-selected={pickStep === 'in'}
              className={`dr-tab ${pickStep === 'in' ? 'is-active-in' : 'is-idle'}`}
              onClick={() => setPickStep('in')}
            >
              <span className="dr-tab-lbl">Check-in</span>
              <span className="dr-tab-val num">{fmtMonDay(selectedIn)}</span>
            </button>
            <span className="dr-tab-arrow" aria-hidden="true">→</span>
            <button
              type="button"
              role="tab"
              aria-selected={pickStep === 'out'}
              className={`dr-tab ${pickStep === 'out' ? 'is-active-out' : 'is-idle'}`}
              onClick={() => setPickStep('out')}
            >
              <span className="dr-tab-lbl">Check-out</span>
              <span className="dr-tab-val num">{fmtMonDay(selectedOut)}</span>
            </button>
          </div>

          <div className="cal-nav">
            <button type="button" aria-label="Previous month" disabled={!canPrev} onClick={() => stepMonth(-1)}>‹</button>
            <b>{monthLabel}</b>
            <button type="button" aria-label="Next month" onClick={() => stepMonth(1)}>›</button>
          </div>

          <div className="cal-wdays" aria-hidden="true">
            <span>Su</span><span>Mo</span><span>Tu</span><span>We</span><span>Th</span><span>Fr</span><span>Sa</span>
          </div>

          <div className="cal-days">
            {Array.from({ length: startDay }, (_, i) => <span key={'s' + i} />)}
            {Array.from({ length: daysInMonth }, (_, idx) => {
              const d = idx + 1
              const iso = `${ym.y}-${String(ym.m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`
              const disabled = iso < minDate
              const isIn = iso === selectedIn
              const isOut = iso === selectedOut
              const inRange = iso > selectedIn && iso < selectedOut
              const beforeIn = !disabled && pickStep === 'out' && iso < selectedIn
              return (
                <button
                  key={iso}
                  type="button"
                  className={
                    'dr-day num' +
                    (isIn ? ' is-in' : '') +
                    (isOut ? ' is-out' : '') +
                    (inRange ? ' in-range' : '') +
                    (beforeIn ? ' is-before-in' : '') +
                    (iso === minDate ? ' is-today' : '')
                  }
                  disabled={disabled}
                  onClick={() => tapDay(iso)}
                >
                  {d}
                  {isIn && <i>IN</i>}
                  {isOut && <i>OUT</i>}
                </button>
              )
            })}
          </div>

          <div className="dr-foot">
            <span className="num">{fmtShort(selectedIn)} → {fmtShort(selectedOut)} · {nights} {unit}{nights > 1 ? 's' : ''}</span>
            <button type="button" className="dr-done" onClick={onClose}>Done</button>
          </div>
        </div>
      </div>
    </div>
  )
}
