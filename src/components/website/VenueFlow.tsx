import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Booking, Venue } from '../../types/booking'
import { isVenueRangeAvailable } from '../../utils/availability'
import { addDays, normalizeVenueId, parseDay, pesoWhole } from '../../utils/helpers'
import { getPaymentAccounts } from '../../utils/paymentAccounts'
import { calculatePricing } from '../../utils/pricing'
import { getRateConfig } from '../../utils/rateConfig'
import {
  fmtMin,
  fmtShortDay,
  manilaNow,
  minToHHMM,
  nextMorningLabel,
} from '../../utils/shortStayAvailability'
import { supabase } from '../../utils/supabaseClient'
import {
  EMPTY_VENUE_EXTRAS,
  isHourlyVenue,
  openVenueTimes,
  VENUE_ADDONS_LIST,
  VENUE_EQUIPMENT_LIST,
  VenueAddonKey,
  VenueDayStatus,
  VenueEquipmentKey,
  VenueExtrasSelection,
  VenueHourOption,
  venueDayStatus,
  venueExtrasSummary,
  venueExtrasTotal,
  venueHourOptions,
  venueShortFits,
} from '../../utils/venueAvailability'
import { ShortStayCalendarPopup } from './ShortStayFlow'

const PHONE = '0981 358 5500'

const ic = (d: React.ReactNode, cls = 'ic') => (
  <svg className={cls} viewBox="0 0 24 24" aria-hidden="true">{d}</svg>
)

const PICS_IC = ic(<><rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="9" cy="10" r="2" /><path d="M21 16l-5-5-8 8" /></>)
const USERS_IC = (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
    <circle cx="9" cy="7" r="4" />
    <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
    <path d="M16 3.13a4 4 0 0 1 0 7.75" />
  </svg>
)

interface Way {
  k: 'gcash' | 'bank' | 'bank2'
  label: string
  name: string
  number: string
  method: 'GCash' | 'Bank transfer'
}

const shortBank = (n: string) => (/land ?bank/i.test(n) ? 'Landbank' : n.match(/\(([^)]+)\)/)?.[1] || n)

const longDay = (d: string) =>
  parseDay(d).toLocaleDateString('en-PH', { weekday: 'short', month: 'short', day: 'numeric' })

const nightsOf = (a: string, b: string) =>
  Math.max(1, Math.round((parseDay(b).getTime() - parseDay(a).getTime()) / 864e5))

const REFUSED: Record<string, string> = {
  ROOM_UNAVAILABLE: 'Someone already has this venue for those dates or hours. Pick another time or date.',
  TOO_MANY_REQUESTS: 'You already have requests waiting. The desk will call you soon.',
  BAD_DATES: 'Those dates can no longer be booked. Pick dates from today on.',
  BAD_SHORT_STAY: 'Pick a start time at least 2 hours from now between 6 AM and 10 PM.',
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

interface VhTier {
  key: string
  label: string
  note: string
  price: number
}

function vhTiersOf(venue: Venue): VhTier[] {
  return [
    { key: '', label: 'House', note: 'The house', price: venue.base_price },
    ...(venue.details?.types || []).map(t => ({
      key: t.key,
      label: t.label.replace('Vacation House & ', '+ '),
      note: t.key === 'ground' ? 'House & garden' : t.note || 'All included',
      price: Number(t.price),
    })),
  ]
}

function venueTagsOf(venue: Venue): string[] {
  const id = normalizeVenueId(venue.id)
  if (id === 'venue-vacation') return ['3 bedrooms', 'Kitchen & dining', 'Living hall']
  const list: string[] = []
  if (venue.details?.chairs) list.push(`${venue.details.chairs} chairs`)
  if (venue.details?.tables) list.push(`${venue.details.tables} tables`)
  if (venue.details?.extras?.length) list.push(...venue.details.extras)
  if (list.length > 0) return list
  return id === 'venue-gazebo' ? ['Dining hall', 'Covered', 'Tables & chairs'] : ['Open lawn', 'Palms & hut', 'Outdoor events']
}

function statusPill(st: VenueDayStatus) {
  const dot = st.kind === 'ok' ? 'ok' : st.kind === 'warn' ? 'warn' : 'busy'
  return (
    <span className={`vn-st-pill ${st.kind}`}>
      <span className={`vn-st-dot ${dot}`} aria-hidden="true" />
      {st.label}
    </span>
  )
}

export function VenuesTab({
  venues,
  taken,
  date,
  vhTier,
  gazeboOpt,
  onPickVhTier,
  onPickGazeboOpt,
  onJumpDate,
  onReserve,
  onOpenGallery,
  photosOfVenue,
}: {
  venues: Venue[]
  taken: Booking[]
  date: string
  vhTier: number
  gazeboOpt: number
  onPickVhTier: (i: number) => void
  onPickGazeboOpt: (i: number) => void
  onJumpDate: (iso: string) => void
  onReserve: (venue: Venue) => void
  onOpenGallery: (title: string, photos: string[], at: number, from: DOMRect) => void
  photosOfVenue: (id: string) => string[]
}) {
  const rates = getRateConfig()
  const nowInfo = manilaNow()
  const [photoIdx, setPhotoIdx] = useState<Record<string, number>>({})
  const [mobIdx, setMobIdx] = useState<Record<string, number>>({})

  const ordered = useMemo(() => {
    const order = ['venue-vacation', 'venue-gazebo', 'venue-garden']
    return order
      .map(id => venues.find(v => normalizeVenueId(v.id) === id))
      .filter((v): v is Venue => !!v)
  }, [venues])

  const stepPhoto = (id: string, delta: number, total: number) => {
    setPhotoIdx(prev => ({
      ...prev,
      [id]: ((prev[id] || 0) + delta + total) % total,
    }))
  }

  return (
    <div className="vn-tab-wrap">
      {ordered.map(v => {
        const id = normalizeVenueId(v.id) || v.id
        const isVh = id === 'venue-vacation'
        const isGz = id === 'venue-gazebo'
        const hourly = isHourlyVenue(id)
        const pics = photosOfVenue(id)
        const hourOpts: VenueHourOption[] = hourly ? venueHourOptions(v, rates) : []
        const activeGzIdx = Math.min(gazeboOpt, Math.max(0, hourOpts.length - 1))
        const activeHour = hourOpts[activeGzIdx]
        const tiers = isVh ? vhTiersOf(v) : []
        const activeTierIdx = Math.min(vhTier, Math.max(0, tiers.length - 1))
        const activeTier = tiers[activeTierIdx]

        const st = venueDayStatus(v, date, taken, nowInfo, activeHour?.hours, rates)
        const curIdx = (photoIdx[id] || 0) % Math.max(1, pics.length)
        const side1 = (curIdx + 1) % Math.max(1, pics.length)
        const side2 = (curIdx + 2) % Math.max(1, pics.length)
        const tags = venueTagsOf(v)

        const subtitle = isVh
          ? 'Overnight stay · 2 PM – 12 NN'
          : isGz && hourOpts.some(o => o.aircon)
            ? 'Event rental · 6 hrs or 4 hrs w/ aircon'
            : `Event rental · ${activeHour?.shortLabel || '6 hrs'}`

        const price = isVh ? (activeTier?.price ?? v.base_price) : (activeHour?.price ?? v.base_price)
        const unpriced = !isVh && price <= 0
        const unitLabel = isVh ? '/ night' : `/ ${activeHour?.shortLabel || '6 hrs'}`
        const jumpLabel = st.till ? `Jump to ${parseDay(st.till).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' })}` : ''

        return (
          <section key={v.id} className={'vn-row' + (st.kind === 'busy' ? ' is-busy' : '')}>
            {/* Desktop A · 3-Photo Architectural Mosaic */}
            <div className="vn-mosaic">
              <div className="vn-mosaic-hero">
                {pics.length > 0 ? (
                  <img src={`/website/${pics[curIdx]}.webp`} alt={v.name} loading="lazy" />
                ) : (
                  <div className="no"><span>{v.name[0]}</span></div>
                )}
                <div className="vn-mosaic-status">{statusPill(st)}</div>
                {pics.length > 0 && (
                  <div className="vn-gal-controls">
                    <button
                      type="button"
                      className="vn-gal-pill num"
                      aria-label={`See all ${pics.length} photos of ${v.name}`}
                      onClick={e => onOpenGallery(v.name, pics, curIdx, e.currentTarget.getBoundingClientRect())}
                    >
                      {PICS_IC}
                      {(mobIdx[id] ?? curIdx) + 1} / {pics.length}
                    </button>
                    {pics.length > 1 && (
                      <>
                        <button
                          type="button"
                          className="vn-gal-arr"
                          aria-label="Previous photo"
                          onClick={() => stepPhoto(id, -1, pics.length)}
                        >
                          ‹
                        </button>
                        <button
                          type="button"
                          className="vn-gal-arr"
                          aria-label="Next photo"
                          onClick={() => stepPhoto(id, 1, pics.length)}
                        >
                          ›
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
              {pics.length > 1 && (
                <>
                  <button
                    type="button"
                    className="vn-mosaic-side"
                    aria-label={`Show photo ${side1 + 1} of ${v.name}`}
                    onClick={() => setPhotoIdx(prev => ({ ...prev, [id]: side1 }))}
                  >
                    <img src={`/website/${pics[side1]}.webp`} alt="" loading="lazy" />
                  </button>
                  <button
                    type="button"
                    className="vn-mosaic-side"
                    aria-label={`Show photo ${side2 + 1} of ${v.name}`}
                    onClick={() => setPhotoIdx(prev => ({ ...prev, [id]: side2 }))}
                  >
                    <img src={`/website/${pics[side2]}.webp`} alt="" loading="lazy" />
                  </button>
                </>
              )}
            </div>

            {/* Mobile Option 1 · Full-width Swipeable Photo Track */}
            <div className="vn-mob-gal">
              <div
                className="vn-mob-track"
                onScroll={e => {
                  const t = e.currentTarget
                  const next = Math.round(t.scrollLeft / Math.max(1, t.clientWidth))
                  if ((mobIdx[id] ?? 0) !== next) setMobIdx(prev => ({ ...prev, [id]: next }))
                }}
              >
                {pics.map(p => (
                  <img key={p} src={`/website/${p}.webp`} alt={v.name} loading="lazy" />
                ))}
              </div>
              <div className="vn-mosaic-status">{statusPill(st)}</div>
              {pics.length > 0 && (
                <button
                  type="button"
                  className="vn-mob-count num"
                  aria-label={`See all ${pics.length} photos of ${v.name}`}
                  onClick={e => onOpenGallery(v.name, pics, mobIdx[id] ?? 0, e.currentTarget.getBoundingClientRect())}
                >
                  {(mobIdx[id] ?? 0) + 1} / {pics.length}
                </button>
              )}
            </div>

            {/* Right / Below Details Column */}
            <div className="vn-info">
              <div className="vn-head">
                <div className="bk-title-row">
                  <h2>{v.name}</h2>
                  <span className="cap-badge num">{USERS_IC}<span>Up to {v.capacity}</span></span>
                </div>
                <p className="vn-sub">{subtitle}</p>
              </div>

              <div className="vn-tags">
                {tags.map(t => <span key={t}>{t}</span>)}
              </div>

              {isVh && tiers.length > 1 && (
                <>
                  <div className="vn-pkg-list">
                    {tiers.map((t, idx) => (
                      <button
                        key={t.label}
                        type="button"
                        className="vn-pkg-row"
                        aria-pressed={activeTierIdx === idx}
                        onClick={() => onPickVhTier(idx)}
                      >
                        <span><b>{t.label}</b><small>{t.note}</small></span>
                        <em className="num">{pesoWhole(t.price)}</em>
                      </button>
                    ))}
                  </div>
                  <div className="vn-tier-strip">
                    {tiers.map((t, idx) => (
                      <button
                        key={t.label}
                        type="button"
                        className="vn-tier-chip"
                        aria-pressed={activeTierIdx === idx}
                        onClick={() => onPickVhTier(idx)}
                      >
                        <b>{t.label} · <span className="num">{pesoWhole(t.price)}</span></b>
                        <span>{t.note}</span>
                      </button>
                    ))}
                  </div>
                  <div className="vn-deposit">₱2,000 refundable security deposit collected at check-in.</div>
                </>
              )}

              {isGz && hourOpts.length > 0 && (
                <>
                  <div className="vn-pkg-list">
                    {hourOpts.map((h, idx) => (
                      <button
                        key={h.label}
                        type="button"
                        className="vn-pkg-row"
                        aria-pressed={activeGzIdx === idx}
                        onClick={() => onPickGazeboOpt(idx)}
                      >
                        <span><b>{h.label}</b><small>{h.note}</small></span>
                        <em className="num">{h.price > 0 ? pesoWhole(h.price) : 'Ask desk'}</em>
                      </button>
                    ))}
                  </div>
                  <div className="vn-tier-strip">
                    {hourOpts.map((h, idx) => (
                      <button
                        key={h.label}
                        type="button"
                        className="vn-tier-chip"
                        aria-pressed={activeGzIdx === idx}
                        onClick={() => onPickGazeboOpt(idx)}
                      >
                        <b>{h.label} · <span className="num">{h.price > 0 ? pesoWhole(h.price) : 'Ask desk'}</span></b>
                        <span>{h.note}</span>
                      </button>
                    ))}
                  </div>
                </>
              )}

              {!isVh && !isGz && activeHour && (
                <div className="vn-pkg-list vn-desktop-only">
                  <div className="vn-pkg-row is-static">
                    <span><b>{activeHour.label}</b><small>{activeHour.note}</small></span>
                    <em className="num">{pesoWhole(activeHour.price)}</em>
                  </div>
                </div>
              )}

              <div className="vn-foot">
                <div className="vn-price num">
                  {unpriced ? (
                    <><b>Ask desk</b> <span>{unitLabel}</span></>
                  ) : (
                    <><b>{pesoWhole(price)}</b> <span>{unitLabel}</span></>
                  )}
                </div>
                {st.kind === 'busy' && st.till ? (
                  <button type="button" className="vn-btn-jump" onClick={() => onJumpDate(st.till!)}>
                    {jumpLabel}
                  </button>
                ) : unpriced ? (
                  <a className="vn-btn-pri" href={'tel:' + PHONE.replace(/\s/g, '')}>
                    Call desk
                  </a>
                ) : (
                  <button
                    type="button"
                    className="vn-btn-pri"
                    disabled={st.kind === 'busy'}
                    onClick={() => onReserve(v)}
                  >
                    Reserve
                  </button>
                )}
              </div>
            </div>
          </section>
        )
      })}
    </div>
  )
}

export function VenueSheet({
  venue,
  initialDate,
  initialVhTier,
  initialGazeboOpt,
  taken,
  photosOfVenue,
  onClose,
}: {
  venue: Venue
  initialDate: string
  initialVhTier: number
  initialGazeboOpt: number
  taken: Booking[]
  photosOfVenue: (id: string) => string[]
  onClose: () => void
}) {
  const id = normalizeVenueId(venue.id) || venue.id
  const isVh = id === 'venue-vacation'
  const hourly = isHourlyVenue(id)
  const rates = getRateConfig()
  const nowInfo = manilaNow()
  const today = nowInfo.today

  const tiers = useMemo(() => (isVh ? vhTiersOf(venue) : []), [isVh, venue])
  const hourOpts = useMemo(() => (hourly ? venueHourOptions(venue, rates) : []), [hourly, venue, rates])

  const [open, setOpen] = useState(false)
  const [step, setStep] = useState<'you' | 'pay' | 'sent'>('you')
  const [tierIdx, setTierIdx] = useState(() => Math.min(initialVhTier, Math.max(0, tiers.length - 1)))
  const [hourIdx, setHourIdx] = useState(() => Math.min(initialGazeboOpt, Math.max(0, hourOpts.length - 1)))

  const [day, setDay] = useState(initialDate < today ? today : initialDate)
  const [outDay, setOutDay] = useState(() => addDays(initialDate < today ? today : initialDate, 1))

  const activeHours = hourly ? (hourOpts[hourIdx]?.hours ?? 6) : 0
  const [startMin, setStartMin] = useState<number>(() => {
    if (!hourly) return 780
    const times = openVenueTimes(venue, initialDate < today ? today : initialDate, activeHours, taken, nowInfo)
    return times[0] ?? 780
  })
  const [clockAmPm, setClockAmPm] = useState<'AM' | 'PM'>(() => (startMin >= 720 ? 'PM' : 'AM'))
  const [popup, setPopup] = useState<null | 'day' | 'outDay' | 'time' | 'extras' | 'bigQr'>(null)

  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [note, setNote] = useState('')
  const [extras, setExtras] = useState<VenueExtrasSelection>({ ...EMPTY_VENUE_EXTRAS })
  const [youErr, setYouErr] = useState('')

  const [later, setLater] = useState(false)
  const [half, setHalf] = useState(true)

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
  const [payErrs, setPayErrs] = useState<{ shot?: string; ref?: string; day?: string; form?: string }>({})
  const uploadRef = useRef<Promise<boolean> | null>(null)
  const latestShotRef = useRef('')
  const typedRef = useRef(false)
  const bodyRef = useRef<HTMLDivElement>(null)

  const close = () => {
    setPopup(null)
    setOpen(false)
    setTimeout(onClose, 240)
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
    bodyRef.current?.scrollTo({ top: 0 })
  }, [step])

  const openTimes = useMemo(
    () => (hourly ? openVenueTimes(venue, day, activeHours, taken, manilaNow()) : []),
    [hourly, venue, day, activeHours, taken],
  )
  const validStart = !hourly || openTimes.includes(startMin)
  const vhRangeAvailable = !isVh || (outDay > day && isVenueRangeAvailable(venue.id, day, outDay, taken))

  const syncValidTime = (nextDay: string, nextHrs: number) => {
    if (!hourly) return
    const times = openVenueTimes(venue, nextDay, nextHrs, taken, manilaNow())
    if (times.length > 0 && !times.includes(startMin)) {
      setStartMin(times[0])
      setClockAmPm(times[0] >= 720 ? 'PM' : 'AM')
    }
  }

  const pickHourOption = (idx: number) => {
    setHourIdx(idx)
    const hrs = hourOpts[idx]?.hours ?? 6
    syncValidTime(day, hrs)
  }

  const pickDay = (nextIso: string) => {
    setDay(nextIso)
    if (isVh && outDay <= nextIso) setOutDay(addDays(nextIso, 1))
    setPopup(null)
    if (hourly) syncValidTime(nextIso, activeHours)
  }

  const pickOutDay = (nextIso: string) => {
    setOutDay(nextIso)
    setPopup(null)
  }

  const bumpEquip = (key: VenueEquipmentKey, delta: number) => {
    setExtras(prev => ({
      ...prev,
      [key]: Math.max(0, Math.min(200, (prev[key] || 0) + delta)),
    }))
  }
  const toggleAddon = (key: VenueAddonKey) => {
    setExtras(prev => ({ ...prev, [key]: !prev[key] }))
  }

  const days = isVh ? nightsOf(day, outDay) : 1
  const selectedTier = isVh ? tiers[tierIdx] : undefined
  const selectedHourOpt = hourly ? hourOpts[hourIdx] : undefined
  const venueSub = useMemo(() => {
    if (hourly && selectedHourOpt) {
      return calculatePricing({
        venueId: venue.id,
        checkIn: day,
        checkOut: addDays(day, 1),
        guestEmail: '',
        shortStayHours: selectedHourOpt.hours,
        venues: [venue],
        rates,
      }).grandTotal
    }
    return calculatePricing({
      venueId: venue.id,
      checkIn: day,
      checkOut: outDay,
      guestEmail: '',
      eventAddons: selectedTier?.key ? { venue_type: selectedTier.key } : undefined,
      venues: [venue],
      rates,
    }).grandTotal
  }, [hourly, selectedHourOpt, selectedTier, venue, day, outDay, rates])

  const extTot = venueExtrasTotal(extras, rates)
  const grandTotal = venueSub + extTot
  const deposit = Math.round(grandTotal / 2)
  const payAmt = half ? deposit : grandTotal
  const endMin = startMin + activeHours * 60
  const crossesMidnight = endMin >= 1440
  const exSummary = venueExtrasSummary(extras)
  const pics = photosOfVenue(id)
  const heroPhoto = pics[0] ? `/website/${pics[0]}.webp` : '/website/vacation-house.webp'
  const whatLabel = isVh
    ? `${venue.name}${selectedTier?.key ? ` · ${selectedTier.label}` : ''}`
    : `${venue.name} · ${selectedHourOpt?.shortLabel || '6 hrs'}`

  const lastVisitDay = [addDays(today, 30), addDays(day, -1)].sort()[0]
  const visitDays = useMemo(() => {
    const out: string[] = []
    for (let d = today; d <= lastVisitDay; d = addDays(d, 1)) out.push(d)
    return out
  }, [today, lastVisitDay])
  const [payOn, setPayOn] = useState(() => visitDays[Math.min(1, visitDays.length - 1)] || '')
  const activePayOn = visitDays.includes(payOn) ? payOn : (visitDays[Math.min(1, visitDays.length - 1)] || '')

  const toPayStep = () => {
    if (hourly && selectedHourOpt && selectedHourOpt.price <= 0) {
      setYouErr(`Call the front desk on ${PHONE} for the ${selectedHourOpt.label} rate, or pick 6 hours.`)
      return
    }
    if (hourly && (openTimes.length === 0 || !validStart)) {
      setYouErr('No start times are open on that day. Choose another day.')
      return
    }
    if (isVh && !vhRangeAvailable) {
      setYouErr('Vacation House is booked on some of those dates. Pick free dates.')
      return
    }
    if (!name.trim()) {
      setYouErr('Write your name so the desk knows who to look for.')
      return
    }
    if (phone.replace(/\D/g, '').length < 10) {
      setYouErr('Write a mobile number we can call, like 0917 482 3361.')
      return
    }
    setYouErr('')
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

  const send = async () => {
    const paying = !later
    const next: { shot?: string; ref?: string; day?: string; form?: string } = paying
      ? {
          shot: shot ? undefined : `Add the screenshot of the ${way?.label || 'payment'} receipt.`,
          ref: refNo.replace(/\D/g, '').length >= 6 ? undefined : 'Write the reference number on your receipt.',
        }
      : { day: activePayOn ? undefined : 'Pick the day you can come by.' }

    setPayErrs(next)
    if (Object.values(next).some(Boolean) || (paying && (!way || !shot))) return

    setStep('sent')
    const back = (msg: string, field?: 'shot') => {
      setStep('pay')
      setPayErrs(field ? { shot: msg } : { form: msg })
    }
    if (paying && !(await uploadRef.current)) {
      return back('The screenshot did not go through. Add it again.', 'shot')
    }

    const cleanExtras: Record<string, number | boolean> = {}
    for (const item of VENUE_EQUIPMENT_LIST) {
      if (extras[item.key] > 0) cleanExtras[item.key] = extras[item.key]
    }
    for (const addon of VENUE_ADDONS_LIST) {
      if (extras[addon.key]) cleanExtras[addon.key] = true
    }

    const { data, error } = await supabase.rpc('request_venue_booking', {
      p_venue_id: venue.id,
      p_check_in: day,
      p_check_out: isVh ? outDay : addDays(day, 1),
      p_venue_type: isVh && selectedTier?.key ? selectedTier.key : null,
      p_stay_hours: hourly ? activeHours : null,
      p_stay_start: hourly ? minToHHMM(startMin) : null,
      p_guest_name: name.trim(),
      p_phone: phone.trim(),
      p_note: note.trim() || null,
      p_extras: cleanExtras,
      p_quoted_total: grandTotal,
      ...(paying
        ? {
            p_pay_amount: payAmt,
            p_pay_method: way!.method,
            p_pay_account: way!.k,
            p_pay_reference: refNo.trim(),
            p_pay_shot: shot!.path,
            p_pay_read: readOut,
            p_pay_on: null,
          }
        : {
            p_pay_amount: null,
            p_pay_method: null,
            p_pay_account: null,
            p_pay_reference: null,
            p_pay_shot: null,
            p_pay_read: null,
            p_pay_on: activePayOn,
          }),
      p_arrival: hourly ? fmtMin(startMin) : null,
    })

    if (error) {
      const code = Object.keys(REFUSED).find(k => error.message?.includes(k))
      back(
        code === 'NEED_PAYMENT' && !paying
          ? 'Pick a day from today, before your event.'
          : code
            ? REFUSED[code]
            : `It didn't go through. Check your connection and try again, or call ${PHONE}.`,
      )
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
      const allowed = venueShortFits(venue, day, minVal, activeHours, taken, nowSnap)
      return { h12, minVal, allowed }
    })
    const anyAllowed = candidates.some(c => c.allowed)
    const activeH24 = Math.floor(startMin / 60)
    const activeH12 = activeH24 % 12 === 0 ? 12 : activeH24 % 12
    const activeMatch = (activeH24 >= 12 ? 'PM' : 'AM') === clockAmPm
    const rad = ((activeH12 % 12) * 30 - 90) * (Math.PI / 180)
    const hx = cx + (r - 18) * Math.cos(rad)
    const hy = cy + (r - 18) * Math.sin(rad)
    const daySt = venueDayStatus(venue, day, taken, nowSnap, activeHours, rates)

    let periodHint = ''
    if (!anyAllowed) {
      if (day === nowSnap.today && clockAmPm === 'AM' && nowSnap.minutes + 120 >= 720) {
        periodHint = `Same-day rentals start from ${fmtMin(Math.ceil((nowSnap.minutes + 120) / 60) * 60)}.`
      } else {
        periodHint = daySt.kind === 'warn' ? `${venue.name} is ${daySt.label.toLowerCase()}.` : `No open ${clockAmPm} times on this day.`
      }
    }

    return (
      <div className="popup-backdrop" onClick={() => setPopup(null)}>
        <div className="popup-card" role="dialog" aria-modal="true" aria-label="Start time" onClick={e => e.stopPropagation()}>
          <div className="popup-head">
            <h4>Start time</h4>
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
                    if (matching.length > 0 && !matching.includes(startMin)) setStartMin(matching[0])
                  }}
                >
                  {p}
                </button>
              ))}
            </div>
            <span className="clock-meta num">{fmtShortDay(day, today)}</span>
          </div>
          <div className="dial-wrap">
            <svg className="dial-svg" viewBox="0 0 212 212" aria-hidden="true">
              <circle cx={cx} cy={cy} r="4" fill="#1C1C1C" />
              {activeMatch && (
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
          <div className="out-bar num">
            <span>{fmtMin(startMin)} – {fmtMin(endMin)}</span>
            {crossesMidnight ? <span className="overnight-tag">{nextMorningLabel(day)}</span> : <span className="clock-hrs">{activeHours} hrs</span>}
          </div>
          <button type="button" className="send" onClick={() => setPopup(null)}>Done</button>
        </div>
      </div>
    )
  }

  const renderExtrasPopup = () => (
    <div className="popup-backdrop" onClick={() => setPopup(null)}>
      <div className="popup-card" role="dialog" aria-modal="true" aria-label="Event extras" onClick={e => e.stopPropagation()}>
        <div className="popup-head">
          <h4>Event extras</h4>
          <button type="button" className="popup-x" aria-label="Close" onClick={() => setPopup(null)}>×</button>
        </div>
        <div className="vn-ext-group">
          <div className="vn-ext-label">Equipment</div>
          {VENUE_EQUIPMENT_LIST.map(item => {
            const q = extras[item.key] || 0
            const price = rates[item.rateKey]
            return (
              <div key={item.key} className={'item-row' + (q > 0 ? ' on-sleep' : '')}>
                <div className="item-info">
                  <b>{item.label}</b>
                  <small className="num">{pesoWhole(price)} each</small>
                </div>
                {q === 0 ? (
                  <button type="button" className="btn-add-sm" onClick={() => bumpEquip(item.key, 1)}>+ Add</button>
                ) : (
                  <div className="ext-step">
                    <button type="button" aria-label={`Remove ${item.label}`} onClick={() => bumpEquip(item.key, -1)}>−</button>
                    <b className="num">{q}</b>
                    <button type="button" aria-label={`Add ${item.label}`} onClick={() => bumpEquip(item.key, 1)}>+</button>
                  </div>
                )}
              </div>
            )
          })}
        </div>
        <div className="vn-ext-group">
          <div className="vn-ext-label">Event add-ons</div>
          {VENUE_ADDONS_LIST.map(addon => {
            const on = !!extras[addon.key]
            return (
              <div key={addon.key} className={'item-row' + (on ? ' on-sleep' : '')}>
                <div className="item-info">
                  <b>{addon.label}</b>
                  <small className="num">{pesoWhole(addon.price)}</small>
                </div>
                <button
                  type="button"
                  className={'btn-add-sm' + (on ? ' on' : '')}
                  aria-pressed={on}
                  onClick={() => toggleAddon(addon.key)}
                >
                  {on ? '✓ Added' : '+ Add'}
                </button>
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

  const whenSummary = hourly
    ? `${fmtShortDay(day, today)} · ${fmtMin(startMin)} – ${fmtMin(endMin)}`
    : `${longDay(day)} → ${longDay(outDay)} · ${days} night${days > 1 ? 's' : ''}`

  return (
    <>
      <div className={'scrim vn-scrim' + (open ? ' open' : '')} onClick={close} />
      <div
        className={'vn-modal' + (open ? ' open' : '')}
        role="dialog"
        aria-modal="true"
        aria-labelledby="dw-venue-sheet"
      >
        <aside className="vn-modal-left">
          <img src={heroPhoto} alt={venue.name} />
          <div>
            <h3>{whatLabel}</h3>
            <p className="vn-modal-when num">{whenSummary}</p>
          </div>
          {exSummary && <p className="vn-modal-ex"><b>Extras:</b> {exSummary}</p>}
          <div className="sum num vn-modal-sum">
            <div>
              <span>{whatLabel}{isVh && days > 1 ? ` × ${days}` : ''}</span>
              <span>{pesoWhole(venueSub)}</span>
            </div>
            {extTot > 0 && (
              <div>
                <span>Event extras</span>
                <span>{pesoWhole(extTot)}</span>
              </div>
            )}
            <div className="tot">
              <span>
                Total
                <small>Half now: {pesoWhole(deposit)}</small>
              </span>
              <b>{pesoWhole(grandTotal)}</b>
            </div>
          </div>
        </aside>

        <div className="vn-modal-right">
          <div className="vn-bsheet-handle" aria-hidden="true" />
          <div className="vn-modal-head">
            <div>
              <h3 id="dw-venue-sheet">
                {step === 'you' ? whatLabel : step === 'pay' ? 'Keep your venue' : 'Confirmation'}
              </h3>
              <span className="vn-modal-head-sub num">{whenSummary}</span>
            </div>
            <button type="button" className="vn-modal-x" aria-label="Close" onClick={close}>×</button>
          </div>

          <div className="vn-modal-body" ref={bodyRef}>
            {step === 'you' && (
              <>
                {renderSteps(1)}

                {isVh && tiers.length > 1 && (
                  <div className="vn-seg" role="group" aria-label="Package">
                    {tiers.map((t, idx) => (
                      <button
                        key={t.label}
                        type="button"
                        aria-pressed={tierIdx === idx}
                        onClick={() => setTierIdx(idx)}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>
                )}

                {id === 'venue-gazebo' && hourOpts.length > 1 && (
                  <div className="vn-seg" role="group" aria-label="Duration">
                    {hourOpts.map((h, idx) => (
                      <button
                        key={h.label}
                        type="button"
                        aria-pressed={hourIdx === idx}
                        onClick={() => pickHourOption(idx)}
                      >
                        {h.shortLabel} · {h.price > 0 ? pesoWhole(h.price) : 'Ask desk'}
                      </button>
                    ))}
                  </div>
                )}

                {hourly ? (
                  <div className="vn-dt-wrap">
                    <div className="vn-dt-grid">
                      <button type="button" className="vn-dt-btn num" onClick={() => setPopup('day')}>
                        <small>Event day</small>
                        <b>{fmtShortDay(day, today)}</b>
                      </button>
                      <button
                        type="button"
                        className="vn-dt-btn num"
                        onClick={() => {
                          setClockAmPm(startMin >= 720 ? 'PM' : 'AM')
                          setPopup('time')
                        }}
                      >
                        <small>Start time ({activeHours} hrs)</small>
                        <b>{openTimes.length ? fmtMin(startMin) : 'No times'}</b>
                      </button>
                    </div>
                    <div className="out-bar num">
                      <span>
                        {openTimes.length
                          ? `Ends by ${fmtMin(endMin)}${day === today ? ' · same-day 2h buffer' : ''}`
                          : 'No open start times on this day'}
                      </span>
                      {openTimes.length > 0 && crossesMidnight ? (
                        <span className="overnight-tag">{nextMorningLabel(day)}</span>
                      ) : null}
                    </div>
                  </div>
                ) : (
                  <div className="vn-dt-wrap">
                    <div className="vn-dt-grid">
                      <button type="button" className="vn-dt-btn num" onClick={() => setPopup('day')}>
                        <small>Check-in (2 PM)</small>
                        <b>{fmtShortDay(day, today)}</b>
                      </button>
                      <button type="button" className="vn-dt-btn num" onClick={() => setPopup('outDay')}>
                        <small>Check-out (12 NN)</small>
                        <b>{fmtShortDay(outDay, today)}</b>
                      </button>
                    </div>
                    <div className="vn-dt-note num">
                      {vhRangeAvailable
                        ? `${days} night${days > 1 ? 's' : ''} · ₱2,000 refundable deposit at check-in`
                        : 'Vacation House is booked on some of these dates'}
                    </div>
                  </div>
                )}

                <div className="vn-grouped">
                  <div className="vn-g-row">
                    <label htmlFor="dw-vn-nm">Your name</label>
                    <input
                      id="dw-vn-nm"
                      type="text"
                      placeholder="e.g. Maria Santos"
                      autoComplete="name"
                      value={name}
                      onChange={e => setName(e.target.value)}
                    />
                  </div>
                  <div className="vn-g-row">
                    <label htmlFor="dw-vn-ph">Mobile no.</label>
                    <input
                      id="dw-vn-ph"
                      type="tel"
                      inputMode="tel"
                      placeholder="e.g. 0917 482 3361"
                      autoComplete="tel"
                      value={phone}
                      onChange={e => setPhone(e.target.value)}
                    />
                  </div>
                  <div className="vn-g-row">
                    <label htmlFor="dw-vn-nt">Event note</label>
                    <input
                      id="dw-vn-nt"
                      type="text"
                      placeholder="Birthday, wedding (optional)"
                      value={note}
                      onChange={e => setNote(e.target.value)}
                    />
                  </div>
                </div>
                {youErr && <span className="err">{youErr}</span>}

                <button
                  type="button"
                  className="vn-extras-row"
                  aria-expanded={popup === 'extras'}
                  onClick={() => setPopup('extras')}
                >
                  <div>
                    <b>Event extras</b>
                    <small>{exSummary || 'Tables, chairs, tents, stage, band & lights, LED wall'}</small>
                  </div>
                  <span className={'vn-extras-val num' + (extTot > 0 ? ' has' : '')}>
                    {extTot > 0 ? `+${pesoWhole(extTot)}` : '+ Add'}
                  </span>
                </button>

                <div className="sum num vn-mob-only-sum">
                  <div>
                    <span>{whatLabel}{isVh && days > 1 ? ` × ${days} nights` : ''}</span>
                    <span>{pesoWhole(venueSub)}</span>
                  </div>
                  {extTot > 0 && <div><span>Event extras</span><span>{pesoWhole(extTot)}</span></div>}
                  <div className="tot"><span>Total</span><b>{pesoWhole(grandTotal)}</b></div>
                </div>
              </>
            )}

            {step === 'pay' && (
              <>
                {renderSteps(2)}

                <button
                  type="button"
                  className={'opt' + (later ? '' : ' on')}
                  aria-pressed={!later}
                  onClick={() => { setLater(false); setPayErrs({}) }}
                >
                  <i />
                  <div>
                    <b>Pay half now <span className="num">{pesoWhole(deposit)}</span></b>
                    <span className="sure">✓ The venue is yours</span>
                  </div>
                </button>

                {visitDays.length > 0 && (
                  <button
                    type="button"
                    className={'opt' + (later ? ' on' : '')}
                    aria-pressed={later}
                    onClick={() => { setLater(true); setPayErrs({}) }}
                  >
                    <i />
                    <div>
                      <b>Pay at the hotel</b>
                      <span className="risk">Until it's paid, someone else can take the date</span>
                    </div>
                  </button>
                )}

                {later ? (
                  <div className="grow" key="later">
                    <div className="f">
                      <div className="lab">When can you come by?</div>
                      <div className="vdays">
                        {visitDays.map((d, k) => {
                          const t = parseDay(d)
                          return (
                            <button
                              key={d}
                              type="button"
                              aria-pressed={activePayOn === d}
                              onClick={() => { setPayOn(d); setPayErrs({}) }}
                            >
                              <small>{k ? t.toLocaleDateString('en-PH', { weekday: 'short' }) : 'Today'}</small>
                              <b className="num">{t.getDate()}</b>
                              <small>{t.toLocaleDateString('en-PH', { month: 'short' })}</small>
                            </button>
                          )
                        })}
                      </div>
                      <span className="faint small">Up to a month from today, and before your event.</span>
                      {payErrs.day && <span className="err">{payErrs.day}</span>}
                    </div>
                    {activePayOn && (
                      <div className="hold" key={activePayOn}>
                        <span className="faint">Pay the half at the front desk</span>
                        <b className="num">{pesoWhole(deposit)} on {longDay(activePayOn)}</b>
                        <span className="faint">We'll text you to confirm.</span>
                      </div>
                    )}
                  </div>
                ) : way && (
                  <div className="grow" key="now">
                    <div className="vn-seg" role="group" aria-label="How much">
                      <button type="button" aria-pressed={half} onClick={() => setHalf(true)}>
                        Half · <span className="num">{pesoWhole(deposit)}</span>
                      </button>
                      <button type="button" aria-pressed={!half} onClick={() => setHalf(false)}>
                        All · <span className="num">{pesoWhole(grandTotal)}</span>
                      </button>
                    </div>

                    {folded && shot ? (
                      <div className="paid">
                        <img src={shot.url} alt="" />
                        <div><b>Sent by {way.label}</b><span className="num">{pesoWhole(payAmt)}</span></div>
                        <button type="button" onClick={() => setFolded(false)}>Change</button>
                      </div>
                    ) : (
                      <>
                        <div>
                          <div className="lab lab-sp">Send it by</div>
                          <div className="vn-seg" role="group" aria-label="Send it by">
                            {ways.map(w => (
                              <button key={w.k} type="button" aria-pressed={w.k === way.k} onClick={() => setWayK(w.k)}>
                                {w.label}
                              </button>
                            ))}
                          </div>
                        </div>

                        {way.k === 'gcash' ? (
                          <div className="acct qr">
                            <button
                              type="button"
                              className="qrb"
                              aria-label="Show the GCash QR code big"
                              onClick={() => setPopup('bigQr')}
                            >
                              <img src="/website/gcash-qr.svg" alt="" />
                            </button>
                            <div className="who">
                              <span>{way.name}</span>
                              <b className="num">{way.number}</b>
                              <span className="num">Send exactly {pesoWhole(payAmt)}</span>
                              <div className="acts">
                                <CopyButton text={way.number.replace(/\D/g, '')} />
                                <a className="copy" href="/website/gcash-qr.png" download="Daweez GCash QR.png">Save QR</a>
                              </div>
                            </div>
                          </div>
                        ) : (
                          <div className="acct">
                            <div>
                              <span>{way.name}</span>
                              <b className="num">{way.number}</b>
                              <span className="num">Send exactly {pesoWhole(payAmt)}</span>
                            </div>
                            <CopyButton text={way.number.replace(/\D/g, '')} />
                          </div>
                        )}

                        <div className="f">
                          <label className={'drop' + (shot ? ' has' : '')}>
                            <input
                              type="file"
                              accept="image/jpeg,image/png,image/webp,image/heic,image/heif"
                              onChange={e => addShot(e.target.files?.[0])}
                            />
                            {shot ? (
                              <>
                                <img src={shot.url} alt="" />
                                <div><b>Screenshot added</b><span>Tap to change it</span></div>
                              </>
                            ) : (
                              <>
                                <div className="ic" aria-hidden="true">⤒</div>
                                <div><b>Add the screenshot</b><span>The {way.label} receipt, after you send</span></div>
                              </>
                            )}
                          </label>
                          {payErrs.shot && <span className="err">{payErrs.shot}</span>}
                        </div>
                      </>
                    )}

                    <div className="f">
                      <label htmlFor="dw-vn-rf">
                        Reference no.{reading === 'done' && <span className="readtag">✓ Read from your screenshot</span>}
                      </label>
                      <input
                        id="dw-vn-rf"
                        className={'num' + (reading === 'reading' ? ' reading' : '')}
                        inputMode="numeric"
                        placeholder={reading === 'reading' ? 'Reading your screenshot…' : 'e.g. 9012 345 678 901'}
                        value={refNo}
                        onChange={e => { typedRef.current = true; setReading(''); setRefNo(e.target.value) }}
                      />
                      {payErrs.ref && <span className="err">{payErrs.ref}</span>}
                    </div>
                  </div>
                )}

                {payErrs.form && <p className="err">{payErrs.form}</p>}
              </>
            )}

            {step === 'sent' && (
              <div className="done-box">
                {renderSteps(3)}
                <svg className="tick" viewBox="0 0 72 72"><circle cx="36" cy="36" r="36" /><path d="M22 37l10 10 19-21" /></svg>
                <h3>{later ? 'Request sent' : 'Payment sent'}</h3>
              </div>
            )}
          </div>

          {step !== 'sent' && (
            <div className="vn-modal-foot">
              {step === 'you' ? (
                <button type="button" className="send" onClick={toPayStep}>Next · Choose payment</button>
              ) : (
                <>
                  <button type="button" className="send" onClick={send}>Send request</button>
                  <button type="button" className="back" onClick={() => { setPayErrs({}); setStep('you') }}>Back</button>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="vn-pop-wrap">
        {popup === 'day' && (
          <ShortStayCalendarPopup
            selectedDate={day}
            minDate={today}
            onPick={pickDay}
            onClose={() => setPopup(null)}
          />
        )}
        {popup === 'outDay' && (
          <ShortStayCalendarPopup
            selectedDate={outDay}
            minDate={addDays(day, 1)}
            onPick={pickOutDay}
            onClose={() => setPopup(null)}
          />
        )}
        {popup === 'time' && renderClockPopup()}
        {popup === 'extras' && renderExtrasPopup()}
      </div>
      {popup === 'bigQr' && way && (
        <div className="bigqr" onClick={() => setPopup(null)}>
          <div className="card" onClick={e => e.stopPropagation()}>
            <img src="/website/gcash-qr.svg" alt="The hotel's GCash QR code" />
            <b>{way.name}</b>
            <span className="num">Send exactly {pesoWhole(payAmt)}</span>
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
