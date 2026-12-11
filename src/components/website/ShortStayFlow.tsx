import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Booking, Room } from '../../types/booking'
import { pesoWhole } from '../../utils/helpers'
import { getPaymentAccounts } from '../../utils/paymentAccounts'
import { getRateConfig } from '../../utils/rateConfig'
import { supabase } from '../../utils/supabaseClient'
import {
  EMPTY_ROOM_EXTRAS,
  ROOM_EXTRAS_LIST,
  RoomExtrasCounts,
  ShortDuration,
  effectiveShortHours,
  extrasSummary,
  extrasTotal,
  fmtMin,
  fmtShortDay,
  formatExtraRatesHint,
  manilaNow,
  minToHHMM,
  nextMorningLabel,
  openShortTimes,
  roomShortStatus,
  shortStayFits,
  shortStayHoursOf,
  shortStayRate,
} from '../../utils/shortStayAvailability'

const PHONE = '0981 358 5500'

const ic = (d: React.ReactNode, cls = 'ic') => (
  <svg className={cls} viewBox="0 0 24 24" aria-hidden="true">{d}</svg>
)

const CLOCK_IC = ic(<><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>)
const CAL_IC = ic(<><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></>)
const CHEV_IC = ic(<path d="m6 9 6 6 6-6" />, 'ic chev')
const USERS_IC = (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
    <circle cx="9" cy="7" r="4" />
    <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
    <path d="M16 3.13a4 4 0 0 1 0 7.75" />
  </svg>
)

const EXTRA_ICONS: Record<keyof RoomExtrasCounts, React.ReactNode> = {
  extraFoamCount: ic(<><rect x="2" y="9" width="20" height="7" rx="2.5" /><path d="M2 13h20M7 9v4M12 9v4M17 9v4" /></>, 'ic-lg'),
  extraPillowCount: ic(<><path d="M4 8c3-1.5 13-1.5 16 0 1.2 2.5 1.2 5.5 0 8-3 1.5-13 1.5-16 0-1.2-2.5-1.2-5.5 0-8Z" /><path d="M8.5 12h.01M15.5 12h.01" /></>, 'ic-lg'),
  extraBlanketCount: ic(<><path d="M4 7a2 2 0 0 1 2-2h11a3 3 0 0 1 0 6H6a2 2 0 0 0 0 4h12" /><path d="M6 15a2 2 0 0 0 0 4h11" /></>, 'ic-lg'),
  extraTowelCount: ic(<><path d="M3 7h18" /><path d="M6 7v11a1 1 0 0 0 1 1h8V7" /><path d="M15 7v8h3V7" /><path d="M8.5 15.5h4.5" /></>, 'ic-lg'),
}

const DURATION_ARCS: Record<ShortDuration, React.ReactNode> = {
  3: (
    <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <circle cx="10" cy="10" r="8" stroke="currentColor" strokeWidth="1.6" opacity="0.35" />
      <path d="M10 10V2A8 8 0 0 1 18 10H10Z" fill="currentColor" />
    </svg>
  ),
  6: (
    <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <circle cx="10" cy="10" r="8" stroke="currentColor" strokeWidth="1.6" opacity="0.35" />
      <path d="M10 10V2A8 8 0 0 1 10 18V10Z" fill="currentColor" />
    </svg>
  ),
  12: (
    <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <circle cx="10" cy="10" r="8" fill="currentColor" />
    </svg>
  ),
}

interface Way {
  k: 'gcash' | 'bank' | 'bank2'
  label: string
  name: string
  number: string
  method: 'GCash' | 'Bank transfer'
}

const shortBank = (n: string) => (/land ?bank/i.test(n) ? 'Landbank' : n.match(/\(([^)]+)\)/)?.[1] || n)

const REFUSED: Record<string, string> = {
  ROOM_UNAVAILABLE: 'Someone already has this room for those hours. Pick another time or date.',
  TOO_MANY_REQUESTS: 'You already have requests waiting. The desk will call you soon.',
  BAD_DATES: 'Those dates can no longer be booked. Pick dates from today on.',
  BAD_SHORT_STAY: 'Pick a check-in time at least 2 hours from now between 6 AM and 10 PM.',
  BAD_DETAILS: 'Check your name and number, then send again.',
  NEED_PAYMENT: 'Add the screenshot and the reference number, then send again.',
}

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false)
  return (
    <button
      type="button"
      className={'copy' + (done ? ' done' : '')}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text)
          setDone(true)
          setTimeout(() => setDone(false), 1600)
        } catch {
          /* stays on screen */
        }
      }}
    >
      {done ? 'Copied' : 'Copy'}
    </button>
  )
}

export function ShortStayCalendarPopup({
  selectedDate,
  minDate,
  onPick,
  onClose,
}: {
  selectedDate: string
  minDate: string
  onPick: (iso: string) => void
  onClose: () => void
}) {
  const [ym, setYm] = useState(() => {
    const [y, m] = selectedDate.split('-').map(Number)
    return { y, m: m - 1 }
  })
  const [minY, minM] = minDate.split('-').map(Number)
  const canPrev = ym.y > minY || (ym.y === minY && ym.m > minM - 1)
  const first = new Date(Date.UTC(ym.y, ym.m, 1))
  const startDay = first.getUTCDay()
  const daysInMonth = new Date(Date.UTC(ym.y, ym.m + 1, 0)).getUTCDate()
  const monthLabel = first.toLocaleDateString('en-PH', { month: 'long', year: 'numeric', timeZone: 'UTC' })

  const stepMonth = (delta: number) => {
    setYm(prev => {
      let m = prev.m + delta
      let y = prev.y
      if (m < 0) { m = 11; y -= 1 }
      if (m > 11) { m = 0; y += 1 }
      return { y, m }
    })
  }

  return (
    <div className="dr-pop-wrap">
      <div className="popup-backdrop" onClick={onClose}>
        <div className="popup-card" role="dialog" aria-modal="true" aria-label="Choose day" onClick={e => e.stopPropagation()}>
          <div className="popup-head">
            <h4>Choose day</h4>
            <button type="button" className="popup-x" aria-label="Close" onClick={onClose}>×</button>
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
              return (
                <button
                  key={iso}
                  type="button"
                  className={'cal-day num' + (iso === minDate ? ' is-today' : '')}
                  aria-pressed={iso === selectedDate}
                  disabled={disabled}
                  onClick={() => onPick(iso)}
                >
                  {d}
                </button>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}

export function ShortStayTab({
  rooms,
  taken,
  date,
  hours,
  onPickHours,
  onReserve,
  photoOfRoom,
}: {
  rooms: Room[]
  taken: Booking[]
  date: string
  hours: ShortDuration
  onPickHours: (h: ShortDuration) => void
  onReserve: (room: Room, effectiveHrs: ShortDuration) => void
  photoOfRoom: (r: Room) => string | undefined
}) {
  const nowInfo = manilaNow()
  const shortRooms = useMemo(
    () => rooms.filter(r => shortStayHoursOf(r).length > 0).sort((a, b) => a.room_number - b.room_number),
    [rooms],
  )
  const availableDurations = useMemo(
    () => ([3, 6, 12] as ShortDuration[]).filter(h => shortRooms.some(r => shortStayRate(r, h) > 0)),
    [shortRooms],
  )
  const activeHours = availableDurations.includes(hours) ? hours : (availableDurations[0] ?? 6)

  return (
    <>
      <div className="ss-subbar">
        <div className="ss-subbar-note"><strong>Short stay</strong> · Paid in full ahead — your room is ready when you arrive.</div>
        <div className="ss-dur-bar" role="group" aria-label="Short stay duration">
          {availableDurations.map(h => (
            <button key={h} type="button" aria-pressed={activeHours === h} onClick={() => onPickHours(h)}>
              {DURATION_ARCS[h]}
              {h} hours
            </button>
          ))}
        </div>
      </div>

      <div className="bk-grid" key={`${date}-${activeHours}`}>
        {shortRooms.map((r, i) => {
          const st = roomShortStatus(r, date, activeHours, taken, nowInfo)
          const price = shortStayRate(r, st.hours)
          const disabled = st.times.length === 0
          const photo = photoOfRoom(r)
          const onlyNote = shortStayRate(r, activeHours) === 0 ? <div className="bk-card-note">{st.hours} hours only</div> : null
          return (
            <article
              key={r.id}
              className={'bk-card' + (disabled ? ' taken' : '')}
              style={{ animationDelay: i * 35 + 'ms' }}
            >
              <div className="bk-ph">
                {photo
                  ? <img src={photo} alt={`Room ${r.room_number} — ${r.name}`} loading="lazy" />
                  : <div className="no"><span>{r.room_number}</span></div>}
                <span className="bk-no">Room {r.room_number}</span>
                {st.kind === 'open' ? (
                  <span className="bk-st avail"><span className="bk-st-dot" aria-hidden="true" />{st.label}</span>
                ) : st.kind === 'partial' ? (
                  <span className="bk-st partial"><span className="bk-st-dot" aria-hidden="true" />{st.label}</span>
                ) : (
                  <span className="bk-st">{st.label}</span>
                )}
              </div>
              <div className="bk-title-row">
                <h3>{r.name}</h3>
                <span className="cap-badge num">{USERS_IC}<span>{r.capacity} guests</span></span>
              </div>
              {onlyNote}
              <div className="bk-foot">
                <div className="bk-pr num">
                  <b>{pesoWhole(price)}</b> <span>/ {st.hours} hrs</span>
                </div>
                <button
                  type="button"
                  className="bk-add"
                  disabled={disabled}
                  onClick={() => onReserve(r, st.hours)}
                >
                  Reserve
                </button>
              </div>
            </article>
          )
        })}
      </div>
    </>
  )
}

export function ShortStaySheet({
  room,
  initialHours,
  initialDate,
  taken,
  photoOfRoom,
  onClose,
}: {
  room: Room
  initialHours: ShortDuration
  initialDate: string
  taken: Booking[]
  photoOfRoom: (r: Room) => string | undefined
  onClose: () => void
}) {
  const nowInfo = manilaNow()
  const today = nowInfo.today
  const rates = getRateConfig()
  const [open, setOpen] = useState(false)
  const [step, setStep] = useState<'you' | 'pay' | 'sent'>('you')
  const [hours, setHours] = useState<ShortDuration>(() => effectiveShortHours(room, initialHours))
  const [day, setDay] = useState(initialDate < today ? today : initialDate)
  const [startMin, setStartMin] = useState<number>(() => {
    const times = openShortTimes(room, initialDate < today ? today : initialDate, effectiveShortHours(room, initialHours), taken, nowInfo)
    return times[0] ?? 900
  })
  const [clockAmPm, setClockAmPm] = useState<'AM' | 'PM'>(() => (startMin >= 720 ? 'PM' : 'AM'))
  const [popup, setPopup] = useState<null | 'date' | 'time' | 'extras' | 'bigQr'>(null)

  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [extraGuests, setExtraGuests] = useState(0)
  const [companions, setCompanions] = useState<string[]>([])
  const [extras, setExtras] = useState<RoomExtrasCounts>({ ...EMPTY_ROOM_EXTRAS })
  const [formErr, setFormErr] = useState('')

  const pay = getPaymentAccounts()
  const ways = ([
    pay.gcashNumber && { k: 'gcash', label: 'GCash', name: pay.gcashName, number: pay.gcashNumber, method: 'GCash' },
    pay.bankAccountNumber && { k: 'bank', label: shortBank(pay.bankName), name: pay.bankAccountName, number: pay.bankAccountNumber, method: 'Bank transfer' },
    pay.bank2AccountNumber && { k: 'bank2', label: shortBank(pay.bank2Name), name: pay.bank2AccountName, number: pay.bank2AccountNumber, method: 'Bank transfer' },
  ].filter(Boolean)) as Way[]
  const [wayK, setWayK] = useState<Way['k']>(ways[0]?.k || 'gcash')
  const way = ways.find(w => w.k === wayK) || ways[0]

  const [shot, setShot] = useState<{ path: string; url: string } | null>(null)
  const [reading, setReading] = useState<'' | 'reading' | 'done'>('')
  const [readOut, setReadOut] = useState<Record<string, unknown> | null>(null)
  const [refNo, setRefNo] = useState('')
  const [folded, setFolded] = useState(false)
  const [payErrs, setPayErrs] = useState<{ shot?: string; ref?: string; form?: string }>({})
  const uploadRef = useRef<Promise<boolean> | null>(null)
  const latestShotRef = useRef('')
  const typedRef = useRef(false)
  const sheetRef = useRef<HTMLDivElement>(null)

  const close = () => {
    setPopup(null)
    setOpen(false)
    setTimeout(onClose, 260)
  }

  useEffect(() => {
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    requestAnimationFrame(() => setOpen(true))
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (popup) { setPopup(null); return }
      close()
    }
    document.addEventListener('keydown', esc)
    return () => {
      document.body.style.overflow = prevOverflow
      document.removeEventListener('keydown', esc)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && popup) setPopup(null)
    }
    document.addEventListener('keydown', esc)
    return () => document.removeEventListener('keydown', esc)
  }, [popup])

  useEffect(() => {
    sheetRef.current?.scrollTo({ top: 0 })
  }, [step])

  const openTimes = useMemo(
    () => openShortTimes(room, day, hours, taken, manilaNow()),
    [room, day, hours, taken],
  )
  const validStart = openTimes.includes(startMin)

  const syncValidTime = (nextDay: string, nextHours: ShortDuration) => {
    const times = openShortTimes(room, nextDay, nextHours, taken, manilaNow())
    if (times.length > 0 && !times.includes(startMin)) {
      setStartMin(times[0])
      setClockAmPm(times[0] >= 720 ? 'PM' : 'AM')
    }
  }

  const pickDuration = (h: ShortDuration) => {
    if (!shortStayRate(room, h)) return
    setHours(h)
    syncValidTime(day, h)
  }

  const pickDay = (nextIso: string) => {
    setDay(nextIso)
    setPopup(null)
    syncValidTime(nextIso, hours)
  }

  const setGuestCount = (nextCount: number) => {
    const clamped = Math.max(0, Math.min(room.capacity + 1, nextCount))
    setExtraGuests(clamped)
    setCompanions(prev => {
      const copy = prev.slice(0, clamped)
      while (copy.length < clamped) copy.push('')
      return copy
    })
  }

  const bumpExtra = (key: keyof RoomExtrasCounts, delta: number) => {
    setExtras(prev => ({
      ...prev,
      [key]: Math.max(0, Math.min(4, (prev[key] || 0) + delta)),
    }))
  }

  const roomPrice = shortStayRate(room, hours)
  const extTot = extrasTotal(extras, rates)
  const grandTotal = roomPrice + extTot
  const endMin = startMin + hours * 60
  const crossesMidnight = endMin >= 1440
  const photo = photoOfRoom(room)
  const pickedExtrasSummary = extrasSummary(extras)

  const toPayStep = () => {
    if (openTimes.length === 0 || !validStart) {
      setFormErr('No check-in times are available for that day. Choose another day or duration.')
      return
    }
    if (!name.trim()) {
      setFormErr('Write your name so the desk knows who to look for.')
      return
    }
    if (phone.replace(/\D/g, '').length < 10) {
      setFormErr('Write a mobile number we can call, like 0917 482 3361.')
      return
    }
    setFormErr('')
    setStep('pay')
  }

  const addShot = (file: File | undefined) => {
    if (!file) return
    if (!/^image\/(jpeg|png|webp|heic|heif)$/.test(file.type)) {
      setPayErrs({ shot: 'Add a picture of the receipt, like a screenshot.' })
      return
    }
    if (file.size > 6 * 1024 * 1024) {
      setPayErrs({ shot: 'That picture is too big. Take a screenshot of the receipt instead.' })
      return
    }
    const path = crypto.randomUUID() + '.' + file.type.split('/')[1].replace('jpeg', 'jpg')
    latestShotRef.current = path
    setShot({ path, url: URL.createObjectURL(file) })
    setPayErrs({})
    setReadOut(null)
    setReading(typedRef.current && refNo ? '' : 'reading')
    uploadRef.current = (async () => {
      const { error } = await supabase.storage.from('payment-shots').upload(path, file, { contentType: file.type })
      if (error) {
        if (latestShotRef.current === path) setReading('')
        return false
      }
      try {
        const { data } = await Promise.race([
          supabase.functions.invoke('read-payment-shot', { body: { path } }),
          new Promise<{ data: null }>(res => setTimeout(() => res({ data: null }), 15_000)),
        ])
        if (latestShotRef.current === path) {
          setReadOut(data && typeof data === 'object' ? (data as Record<string, unknown>) : null)
          const got = typeof data?.reference === 'string' ? data.reference : ''
          if (got && !typedRef.current) {
            setRefNo(got)
            setReading('done')
            setFolded(true)
          } else {
            setReading('')
          }
        }
      } catch {
        if (latestShotRef.current === path) setReading('')
      }
      return true
    })()
  }

  const send = async (e: React.FormEvent) => {
    e.preventDefault()
    const next: { shot?: string; ref?: string; form?: string } = {
      shot: shot ? undefined : `Add the screenshot of the ${way?.label || 'payment'} receipt.`,
      ref: refNo.replace(/\D/g, '').length >= 6 ? undefined : 'Write the reference number on your receipt.',
    }
    setPayErrs(next)
    if (next.shot || next.ref || !way || !shot) return
    setStep('sent')
    const back = (msg: string, field?: 'shot') => {
      setStep('pay')
      setPayErrs(field ? { shot: msg } : { form: msg })
    }
    if (!(await uploadRef.current)) return back('The screenshot did not go through. Add it again.', 'shot')

    const cleanExtras: Partial<RoomExtrasCounts> = {}
    for (const item of ROOM_EXTRAS_LIST) {
      if (extras[item.key] > 0) cleanExtras[item.key] = extras[item.key]
    }
    const cleanCompanions = companions.map(s => s.trim()).filter(Boolean)

    const { data, error } = await supabase.rpc('request_short_stay', {
      p_room_id: room.id,
      p_check_in: day,
      p_stay_hours: hours,
      p_stay_start: minToHHMM(startMin),
      p_guest_name: name.trim(),
      p_phone: phone.trim(),
      p_guests: 1 + extraGuests,
      p_companions: cleanCompanions,
      p_extras: cleanExtras,
      p_quoted_total: grandTotal,
      p_pay_amount: grandTotal,
      p_pay_method: way.method,
      p_pay_account: way.k,
      p_pay_reference: refNo.trim(),
      p_pay_shot: shot.path,
      p_pay_read: readOut,
      p_arrival: fmtMin(startMin),
    })

    if (error) {
      const code = Object.keys(REFUSED).find(k => error.message?.includes(k))
      back(code ? REFUSED[code] : `It didn't go through. Check your connection and try again, or call ${PHONE}.`)
    } else {
      location.assign('?r=' + data)
    }
  }

  const renderSteps = (stepNum: 1 | 2 | 3) => {
    const cls = (i: number) => (stepNum > i ? 'ok' : stepNum === i ? 'on' : '')
    return (
      <div className="psteps" aria-hidden="true">
        <i className={cls(1)}>{stepNum > 1 ? '✓' : 1}</i>You<hr />
        <i className={cls(2)}>{stepNum > 2 ? '✓' : 2}</i>Pay<hr />
        <i className={cls(3)}>3</i>Done
      </div>
    )
  }

  const renderClockPopup = () => {
    const cx = 106, cy = 106, r = 78
    const hours12 = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]
    const nowSnap = manilaNow()
    const candidates = hours12.map(h12 => {
      const h24 = clockAmPm === 'AM' ? (h12 === 12 ? 0 : h12) : (h12 === 12 ? 12 : h12 + 12)
      const minVal = h24 * 60
      const allowed = shortStayFits(room, day, minVal, hours, taken, nowSnap)
      return { h12, minVal, allowed }
    })
    const anyAllowedInPeriod = candidates.some(c => c.allowed)
    const activeH24 = Math.floor(startMin / 60)
    const activeH12 = activeH24 % 12 === 0 ? 12 : activeH24 % 12
    const activePeriodMatches = (activeH24 >= 12 ? 'PM' : 'AM') === clockAmPm
    const rad = ((activeH12 % 12) * 30 - 90) * (Math.PI / 180)
    const hx = cx + (r - 18) * Math.cos(rad)
    const hy = cy + (r - 18) * Math.sin(rad)

    let periodHint = ''
    if (!anyAllowedInPeriod) {
      const st = roomShortStatus(room, day, hours, taken, nowSnap)
      if (day === nowSnap.today && clockAmPm === 'AM' && nowSnap.minutes + 120 >= 720) {
        periodHint = `Same-day stays start from ${fmtMin(Math.ceil((nowSnap.minutes + 120) / 60) * 60)}.`
      } else {
        periodHint = st.kind === 'partial' ? (st.note || st.label) : `No open ${clockAmPm} times for ${hours} hrs.`
      }
    }

    return (
      <div className="popup-backdrop" onClick={() => setPopup(null)}>
        <div className="popup-card" role="dialog" aria-modal="true" aria-label="Check-in time" onClick={e => e.stopPropagation()}>
          <div className="popup-head">
            <h4>Check-in time</h4>
            <button type="button" className="popup-x" aria-label="Close" onClick={() => setPopup(null)}>×</button>
          </div>

          <div className="clock-top">
            <div className="mini-seg" role="group" aria-label="AM or PM">
              {(['AM', 'PM'] as const).map(p => (
                <button
                  key={p}
                  type="button"
                  aria-pressed={clockAmPm === p}
                  onClick={() => {
                    setClockAmPm(p)
                    const matching = openTimes.filter(t => (t >= 720 ? 'PM' : 'AM') === p)
                    if (matching.length > 0 && !matching.includes(startMin)) {
                      setStartMin(matching[0])
                    }
                  }}
                >
                  {p}
                </button>
              ))}
            </div>
            <span className="clock-meta num">
              {fmtShortDay(day, today)}
            </span>
          </div>

          <div className="dial-wrap">
            <svg className="dial-svg" viewBox="0 0 212 212" aria-hidden="true">
              <circle cx={cx} cy={cy} r="4" fill="#1C1C1C" />
              {activePeriodMatches && (
                <line x1={cx} y1={cy} x2={hx.toFixed(1)} y2={hy.toFixed(1)} stroke="#D0AB60" strokeWidth="2.5" strokeLinecap="round" />
              )}
            </svg>
            {candidates.map((c, idx) => {
              const a = (idx * 30 - 90) * (Math.PI / 180)
              const x = cx + r * Math.cos(a)
              const y = cy + r * Math.sin(a)
              return (
                <button
                  key={c.h12}
                  type="button"
                  className="dial-hour num"
                  style={{ '--x': x.toFixed(1) + 'px', '--y': y.toFixed(1) + 'px' } as React.CSSProperties}
                  aria-pressed={c.minVal === startMin}
                  disabled={!c.allowed}
                  onClick={() => setStartMin(c.minVal)}
                >
                  {c.h12}
                </button>
              )
            })}
          </div>

          {periodHint ? <div className="clock-note">{periodHint}</div> : null}

          <div className="out-bar">
            <span className="num">{fmtMin(startMin)} – {fmtMin(endMin)}</span>
            {crossesMidnight ? <span className="overnight-tag">{nextMorningLabel(day)}</span> : <span className="clock-hrs num">{hours} hrs</span>}
          </div>

          <button type="button" className="send" onClick={() => setPopup(null)}>Done</button>
        </div>
      </div>
    )
  }

  const renderExtrasPopup = () => (
    <div className="popup-backdrop" onClick={() => setPopup(null)}>
      <div className="popup-card" role="dialog" aria-modal="true" aria-label="Room extras" onClick={e => e.stopPropagation()}>
        <div className="popup-head">
          <h4>Room extras</h4>
          <button type="button" className="popup-x" aria-label="Close" onClick={() => setPopup(null)}>×</button>
        </div>
        <div className="ext-drawer ext-drawer-pop">
          {ROOM_EXTRAS_LIST.map(item => {
            const q = extras[item.key] || 0
            const price = rates[item.rateKey]
            return (
              <div key={item.key} className={'item-row' + (q > 0 ? ' on-sleep' : '')}>
                <div className="item-l">
                  <div className="item-ic">{EXTRA_ICONS[item.key]}</div>
                  <div className="item-info">
                    <b>{item.label}</b>
                    <small className="num">{pesoWhole(price)}</small>
                  </div>
                </div>
                {q === 0 ? (
                  <button type="button" className="btn-add-sm" onClick={() => bumpExtra(item.key, 1)}>+ Add</button>
                ) : (
                  <div className="ext-step">
                    <button type="button" aria-label={`Remove ${item.label}`} onClick={() => bumpExtra(item.key, -1)}>−</button>
                    <b className="num">{q}</b>
                    <button type="button" aria-label={`Add ${item.label}`} onClick={() => bumpExtra(item.key, 1)}>+</button>
                  </div>
                )}
              </div>
            )
          })}
        </div>
        <button type="button" className="send" onClick={() => setPopup(null)}>
          {extTot > 0 ? `Done · +${pesoWhole(extTot)}` : 'Done'}
        </button>
      </div>
    </div>
  )

  return (
    <>
      <div className={'scrim' + (open ? ' open' : '')} onClick={close} />
      <div
        ref={sheetRef}
        className={'sheet sheet-center' + (open ? ' open' : '')}
        role="dialog"
        aria-modal="true"
        aria-labelledby="dw-short-sheet"
      >
        {step === 'you' && (
          <>
            <div className="a-hero">
              {photo ? <img src={photo} alt={`Room ${room.room_number}`} /> : <div className="no" />}
              <div className="a-hero-top">
                <div className="a-hrs" role="group" aria-label="Hours">
                  {([3, 6, 12] as ShortDuration[]).map(h => (
                    <button
                      key={h}
                      type="button"
                      aria-pressed={hours === h}
                      disabled={!shortStayRate(room, h)}
                      onClick={() => pickDuration(h)}
                    >
                      {h}h
                    </button>
                  ))}
                </div>
                <button type="button" className="a-x" aria-label="Close" onClick={close}>×</button>
              </div>
              <div className="a-hero-bot">
                <div>
                  <h3 id="dw-short-sheet">Room {room.room_number}</h3>
                  <small>{room.name}</small>
                </div>
              </div>
            </div>

            <div className="a-canvas">
              {renderSteps(1)}

              <div className="a-card">
                <div className="a-dt">
                  <button
                    type="button"
                    className="picker-btn num"
                    aria-expanded={popup === 'date'}
                    onClick={() => setPopup('date')}
                  >
                    <span className="picker-l">{CAL_IC}<span>{fmtShortDay(day, today)}</span></span>
                    {CHEV_IC}
                  </button>
                  <button
                    type="button"
                    className="picker-btn num"
                    aria-expanded={popup === 'time'}
                    onClick={() => {
                      setClockAmPm(startMin >= 720 ? 'PM' : 'AM')
                      setPopup('time')
                    }}
                  >
                    <span className="picker-l">{CLOCK_IC}<span>{openTimes.length ? fmtMin(startMin) : 'No times'}</span></span>
                    {CHEV_IC}
                  </button>
                </div>
                <div className="a-out num">
                  <span>
                    {openTimes.length
                      ? `Check-out by ${fmtMin(endMin)}${day === today ? ' · same-day 2h buffer' : ''}`
                      : 'No open check-in times on this day'}
                  </span>
                  {openTimes.length > 0 && crossesMidnight ? (
                    <span className="overnight-tag">{nextMorningLabel(day)}</span>
                  ) : null}
                </div>
              </div>

              <div className="a-grouped">
                <div className="a-g-row">
                  <label htmlFor="dw-ss-nm">Your name</label>
                  <input
                    id="dw-ss-nm"
                    type="text"
                    placeholder="e.g. Maria Santos"
                    autoComplete="name"
                    value={name}
                    onChange={e => setName(e.target.value)}
                  />
                </div>
                <div className="a-g-row">
                  <label htmlFor="dw-ss-ph">Mobile number</label>
                  <input
                    id="dw-ss-ph"
                    type="tel"
                    inputMode="tel"
                    placeholder="e.g. 0917 482 3361"
                    autoComplete="tel"
                    value={phone}
                    onChange={e => setPhone(e.target.value)}
                  />
                </div>
              </div>

              {1 + extraGuests > room.capacity && extras.extraFoamCount === 0 && (
                <div className="nudge">
                  <div className="nudge-l">
                    <div className="nudge-ic">{EXTRA_ICONS.extraFoamCount}</div>
                    <div>
                      <b>{1 + extraGuests} people, beds for {room.capacity}</b>
                      <span>Add an extra foam for {pesoWhole(rates.foamRate)}</span>
                    </div>
                  </div>
                  <button type="button" onClick={() => bumpExtra('extraFoamCount', 1)}>+ Add foam</button>
                </div>
              )}

              <div className="a-opt-list">
                <div className="a-opt-row a-opt-stack">
                  <div className="a-opt-head">
                    <div>
                      <b>Extra guests</b>
                      <small>Not counting you · beds for {room.capacity}</small>
                    </div>
                    <div className="step">
                      <button
                        type="button"
                        aria-label="One fewer extra guest"
                        aria-disabled={extraGuests <= 0}
                        onClick={() => extraGuests > 0 && setGuestCount(extraGuests - 1)}
                      >
                        −
                      </button>
                      <b className="num">{extraGuests}</b>
                      <button
                        type="button"
                        aria-label="One more extra guest"
                        aria-disabled={extraGuests >= room.capacity + 1}
                        onClick={() => extraGuests < room.capacity + 1 && setGuestCount(extraGuests + 1)}
                      >
                        +
                      </button>
                    </div>
                  </div>
                  {extraGuests > 0 && (
                    <div className="comp-list">
                      {companions.map((cname, idx) => (
                        <input
                          key={idx}
                          type="text"
                          placeholder={`Extra guest ${idx + 1} name (optional)`}
                          value={cname}
                          onChange={e => {
                            const v = e.target.value
                            setCompanions(prev => prev.map((x, j) => (j === idx ? v : x)))
                          }}
                        />
                      ))}
                    </div>
                  )}
                </div>

                <div className="a-opt-row">
                  <button
                    type="button"
                    className="a-opt-trigger"
                    aria-expanded={popup === 'extras'}
                    onClick={() => setPopup('extras')}
                  >
                    <div>
                      <b>Room extras</b>
                      <small>{pickedExtrasSummary || formatExtraRatesHint(rates)}</small>
                    </div>
                    <span className={'num a-opt-val' + (extTot > 0 ? ' has' : '')}>
                      {extTot > 0 ? `+${pesoWhole(extTot)}` : 'Add'}
                    </span>
                  </button>
                </div>
              </div>

              {formErr ? <span className="err">{formErr}</span> : null}
            </div>

            <div className="a-foot">
              <div className="a-tot">
                <div>
                  <b className="num">{pesoWhole(grandTotal)}</b>
                  <span>{extTot > 0 ? `Room ${room.room_number} (${pesoWhole(roomPrice)}) + extras (${pesoWhole(extTot)}) · paid in full` : 'Paid in full to hold your room'}</span>
                </div>
                <button type="button" className="a-go" onClick={toPayStep}>Continue</button>
              </div>
            </div>
          </>
        )}

        {step === 'pay' && way && (
          <>
            <div className="a-hero">
              {photo ? <img src={photo} alt={`Room ${room.room_number}`} /> : <div className="no" />}
              <div className="a-hero-top">
                <span className="a-hero-pill">
                  {fmtShortDay(day, today)} · {fmtMin(startMin)}
                </span>
                <button type="button" className="a-x" aria-label="Close" onClick={close}>×</button>
              </div>
              <div className="a-hero-bot">
                <div>
                  <h3 id="dw-short-sheet">Pay in full</h3>
                  <small>Room {room.room_number} · {hours} hrs</small>
                </div>
                <span className="a-hero-price num">{pesoWhole(grandTotal)}</span>
              </div>
            </div>

            <div className="sbody">
              {renderSteps(2)}
              <form className="form" noValidate onSubmit={send}>
                {folded && shot ? (
                  <div className="paid">
                    <img src={shot.url} alt="" />
                    <div><b>Sent by {way.label}</b><span className="num">{pesoWhole(grandTotal)}</span></div>
                    <button type="button" onClick={() => setFolded(false)}>Change</button>
                  </div>
                ) : (
                  <>
                    <div>
                      <div className="lab lab-sp">Send it by</div>
                      <div className="pseg" role="group" aria-label="Send it by">
                        {ways.map(w => (
                          <button key={w.k} type="button" aria-pressed={w.k === way.k} onClick={() => setWayK(w.k)}>
                            {w.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {way.k === 'gcash' ? (
                      <div className="acct qr" key={way.k}>
                        <button type="button" className="qrb" onClick={() => setPopup('bigQr')} aria-label="Show the GCash QR code big">
                          <img src="/website/gcash-qr.svg" alt="" />
                        </button>
                        <div className="who">
                          <span>{way.name}</span>
                          <b className="num">{way.number}</b>
                          <span className="num">Send exactly {pesoWhole(grandTotal)}</span>
                          <div className="acts">
                            <CopyButton text={way.number.replace(/\D/g, '')} />
                            <a className="copy" href="/website/gcash-qr.png" download="Daweez GCash QR.png">Save QR</a>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="acct" key={way.k}>
                        <div>
                          <span>{way.name}</span>
                          <b className="num">{way.number}</b>
                          <span className="num">Send exactly {pesoWhole(grandTotal)}</span>
                        </div>
                        <CopyButton text={way.number.replace(/\D/g, '')} />
                      </div>
                    )}

                    <div className="f">
                      <label className={'drop' + (shot ? ' has' : '')}>
                        <input type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" onChange={e => addShot(e.target.files?.[0])} />
                        {shot ? (
                          <><img src={shot.url} alt="" /><div><b>Screenshot added</b><span>Tap to change it</span></div></>
                        ) : (
                          <><div className="ic" aria-hidden="true">⤒</div><div><b>Add the screenshot</b><span>The {way.label} receipt, after you send</span></div></>
                        )}
                      </label>
                      {payErrs.shot ? <span className="err">{payErrs.shot}</span> : null}
                    </div>
                  </>
                )}

                <div className="f">
                  <label htmlFor="dw-ss-rf">
                    Reference no.
                    {reading === 'done' && <span className="readtag">✓ Read from your screenshot</span>}
                  </label>
                  <input
                    id="dw-ss-rf"
                    type="text"
                    className={'num' + (reading === 'reading' ? ' reading' : '')}
                    inputMode="numeric"
                    placeholder={reading === 'reading' ? 'Reading your screenshot…' : 'e.g. 9012 345 678 901'}
                    value={refNo}
                    onChange={e => {
                      typedRef.current = true
                      setReading('')
                      setRefNo(e.target.value)
                    }}
                  />
                  {payErrs.ref ? <span className="err">{payErrs.ref}</span> : null}
                </div>

                {payErrs.form ? <p className="err">{payErrs.form}</p> : null}

                <button className="send" type="submit">Send payment</button>
                <button className="back" type="button" onClick={() => { setPayErrs({}); setStep('you') }}>Back</button>
              </form>
            </div>
          </>
        )}

        {step === 'sent' && (
          <div className="sbody done-box">
            {renderSteps(3)}
            <svg className="tick" viewBox="0 0 72 72">
              <circle cx="36" cy="36" r="36" />
              <path d="M22 37l10 10 19-21" />
            </svg>
            <h3>Payment sent</h3>
          </div>
        )}
      </div>

      {popup === 'date' && (
        <ShortStayCalendarPopup
          selectedDate={day}
          minDate={today}
          onPick={pickDay}
          onClose={() => setPopup(null)}
        />
      )}
      {popup === 'time' && renderClockPopup()}
      {popup === 'extras' && renderExtrasPopup()}
      {popup === 'bigQr' && way && (
        <div className="bigqr" onClick={() => setPopup(null)}>
          <div className="card" onClick={e => e.stopPropagation()}>
            <img src="/website/gcash-qr.svg" alt="The hotel's GCash QR code" />
            <b>{way.name}</b>
            <span className="num">Send exactly {pesoWhole(grandTotal)}</span>
            <div className="acts">
              <a className="copy" href="/website/gcash-qr.png" download="Daweez GCash QR.png">Save QR</a>
              <button type="button" className="copy" onClick={() => setPopup(null)}>Close</button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
