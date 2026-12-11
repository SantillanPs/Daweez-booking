import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Booking, EquipmentRental, Room, Venue } from '../../types/booking'
import { getRooms, getTakenStays, getVenues } from '../../utils/db'
import { exclusiveCovers, isExclusive, isRoomAvailable, isVenueRangeAvailable } from '../../utils/availability'
import { calculatePricing } from '../../utils/pricing'
import { getEffectiveNightlyPrice } from '../../utils/promoMode'
import { addDays, dateToString, normalizeVenueId, parseDay, pesoWhole } from '../../utils/helpers'
import { getPaymentAccounts } from '../../utils/paymentAccounts'
import { supabase } from '../../utils/supabaseClient'
import {
  ShortDuration,
  extrasSummary,
  fmtMin,
  fmtShortDay,
  hhmmToMin,
  manilaNow,
  roomShortStatus,
  shortStayHoursOf,
} from '../../utils/shortStayAvailability'
import {
  VenueExtrasSelection,
  venueDayStatus,
  venueExtrasSummary,
  venueHourOptions,
} from '../../utils/venueAvailability'
import { getRateConfig } from '../../utils/rateConfig'
import { ShortStayCalendarPopup, ShortStaySheet, ShortStayTab } from './ShortStayFlow'
import { VenueSheet, VenuesTab } from './VenueFlow'
import { DateRangePopup } from './DateRangePopup'
import logo from '../../assets/logo.png'
import './website.css'

/* The guests' website (/reserve). The photo-first design (Sebastian, 2026-11-17: "apply the new website
   design", mock v8): the hotel's own photos lead, Pension House Exclusive has a stage of its own. A guest
   never books: they leave a request through `request_booking`, the same way the chat bot does, and the
   desk turns it into a booking. Rooms and venues are both asked for that way; a short stay is not, since
   a request holds whole days, so it sends the guest to the desk. */

const PHONE = '0981 358 5500' // Sebastian, 2026-11-17 (the posters' number)
const EMAIL = 'daweezpensionhouse@gmail.com'
const PLACE = 'Purok Kanipaan, San Agustin Sur, City of Tandag, 8300 Surigao del Sur'
const TOWN = 'Tandag City, Surigao del Sur'
const MAP_Q = 'Daweez Pension House, Tandag City, Surigao del Sur'
// the hotel's Facebook page (Sebastian, 2026-11-17: facebook.com/daweeztandag); m.me opens a chat with it
const MESSENGER = 'https://m.me/daweeztandag'

// The hotel's own photos, resized into public/website. Every room's photo and the Gazebo's are the ones on
// its Airbnb listing (Sebastian, 2026-11-19: "airbnb has the gazebo photos you needed"); the Gazebo is the
// dining hall. A room type shows the photo of its first room that has one.
const ROOM_PHOTOS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
const photoOf = (rooms: Room[]) => {
  const n = rooms.map(r => r.room_number).find(n => ROOM_PHOTOS.includes(n))
  return n ? `/website/room-${n}.webp` : undefined
}
const LOOK = [['a', 'look-bar', 'The bar'], ['b', 'look-hall', 'Hallway'], ['c', 'look-bed-2', 'Bedroom'], ['d', 'look-bed-1', 'Bedroom']]
// The new photos (Sebastian, 2026-11-17): the Vacation House and the Garden open a gallery, and "Held here" shows
// real parties. The first two sets were cut out of the hotel's Facebook posters, without their frame or label.
const VH_PICS = ['vacation-house', 'vh-morning', 'vh-night', 'vh-living', 'vh-dining-1', 'vh-kitchen-1', 'vh-kitchen-1b', 'vh-bar', 'vh-pantry', 'vh-kitchen-2', 'vh-dining-2', 'vh-master', 'vh-master-bath', 'vh-upstairs-1', 'vh-upstairs-2']
const GARDEN_PICS = ['garden', 'garden-palms', 'garden-lawn', 'garden-hut']
const GAZEBO_PICS = ['gazebo', 'gazebo-1', 'gazebo-2', 'gazebo-3', 'gazebo-4', 'gazebo-5', 'gazebo-6']
const VENUE_PICS: Record<string, string[]> = { 'venue-garden': GARDEN_PICS, 'venue-gazebo': GAZEBO_PICS }
const HELD: [string, string][] = [['ev-wedding', 'wide'], ['ev-80th', 'land'], ['ev-arch', 'tall'], ['ev-kids', 'land'], ['ev-canopies', 'wide'], ['ev-long-table', 'tall'], ['ev-hall-party', 'land'], ['ev-round-tables', 'tall'], ['ev-dinner', 'tall']]
type Gal = { title: string; photos: string[]; at: number; from: DOMRect; ask?: (e: React.MouseEvent) => void }
const longDay = (d: string) => parseDay(d).toLocaleDateString('en-PH', { weekday: 'short', month: 'short', day: 'numeric' })
const nightsOf = (a: string, b: string) => Math.max(0, Math.round((parseDay(b).getTime() - parseDay(a).getTime()) / 864e5))
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches
const USERS_IC = (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
    <circle cx="9" cy="7" r="4" />
    <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
    <path d="M16 3.13a4 4 0 0 1 0 7.75" />
  </svg>
)

/** What a request is for: the rooms picked on Reserve, or a venue with the venue's kind when one was picked. */
interface Ask { id: string; rooms?: string[]; title: string; photo?: string; price: number; venue: boolean; kind?: string; from: DOMRect }
interface Kind { key?: string; label: string; price: number }

/** The day the guest now in that room or venue leaves: the latest check-out of what holds it on those dates
 * (Sebastian, 2026-12-01: a taken room "should at least say taken until when"). */
function occupiedTill(id: string, venue: boolean, from: string, to: string, list: Booking[]): string | null {
  const unit = venue ? { venue_id: id } : { room_id: id }
  let till: string | null = null
  for (const b of list) {
    if (b.status === 'cancelled' || b.check_in >= to || b.check_out <= from) continue
    const holds = venue ? normalizeVenueId(b.venue_id) === normalizeVenueId(id) : b.room_id === id
    if (holds || (isExclusive(b) && exclusiveCovers(b, unit))) if (!till || b.check_out > till) till = b.check_out
  }
  return till
}

/** A peso figure that counts to its new value. Written straight to the text, so counting re-renders nothing. */
function Count({ value }: { value: number }) {
  const ref = useRef<HTMLSpanElement>(null)
  const shown = useRef(value)
  useLayoutEffect(() => {
    const el = ref.current!, a = shown.current, t0 = performance.now()
    let raf = 0
    const step = (now: number) => {
      const k = reduceMotion() ? 1 : Math.min(1, (now - t0) / 450)
      shown.current = Math.round(a + (value - a) * (1 - (1 - k) ** 3))
      el.textContent = pesoWhole(shown.current)
      if (k < 1) raf = requestAnimationFrame(step)
    }
    el.textContent = pesoWhole(a)
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [value])
  return <span ref={ref} className="num" />
}

const ic = (d: React.ReactNode) => <svg className="ic" viewBox="0 0 24 24" aria-hidden="true">{d}</svg>
const BED = ic(<path d="M2 20v-8a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v8M2 16h20M6 10V6h5v4M13 10V6h5v4" />)
const TENT = ic(<path d="M3 20 12 4l9 16ZM12 4v16M8 20l4-6 4 6" />)
const STAR = ic(<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9Z" />)
const CLOCK = ic(<><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>)
const PLUS = ic(<path d="M12 5v14M5 12h14" />)
const CHECK = ic(<path d="M20 6 9 17l-5-5" />)
const XMARK = ic(<path d="M18 6 6 18M6 6l12 12" />)
const LEFT = ic(<path d="m15 18-6-6 6-6" />)
const MSG_IC = <svg className="msg-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2C6.48 2 2 6.14 2 11.25c0 2.91 1.45 5.5 3.72 7.2V22l3.4-1.87c.91.25 1.88.39 2.88.39 5.52 0 10-4.14 10-9.27C22 6.14 17.52 2 12 2zm1 12.46-2.55-2.72-4.97 2.72 5.47-5.8 2.61 2.72 4.91-2.72-5.47 5.8z" /></svg>
const A2_FAQ: [string, string][] = [
  ['Short stay hours?', 'Choose 3, 6, or 12 hours (arrive 6 AM–10 PM), paid in full ahead so your room is ready.'],
  ['Cancellation policy?', 'Deposits are non-refundable, but can move to other free dates with advance notice.'],
  ['Breakfast?', 'Optional — add it on the Reserve page or order from our menu when you arrive.'],
  ['Vacation House deposit?', '₱2,000 refundable security deposit collected at check-in.'],
]

export function Website() {
  useEffect(() => {
    document.title = 'Daweez Pension House, Tandag City'
    const link = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: 'https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,500;12..96,700;12..96,800&family=Figtree:wght@400;500;600;700&display=swap' })
    document.head.appendChild(link)
    return () => link.remove()
  }, [])
  // ?r= is the guest's own page after paying. A query, not a path, since the guest host sends every path to the front page.
  const r = new URLSearchParams(location.search).get('r')
  return r ? <RequestStatus id={r} /> : <Site />
}

type Status = {
  status: 'open' | 'booked' | 'declined'
  pay_confirmed?: boolean
  place: string
  check_in: string
  check_out: string
  stay_hours?: number | null
  stay_start?: string | null
  venue_type?: string | null
  extras?: (Partial<EquipmentRental> & Partial<VenueExtrasSelection>) | null
  pay_amount: number | null
  pay_method: string
  pay_reference: string
  pay_on: string | null
  quoted_total: number | null
} | null

/* The page a guest lands on after paying (Sebastian, 2026-11-19, the Quiet mock): one line, the money, and
   "If we can't reserve it, we'll call you." It says nothing about the desk checking, only what comes next.
   It asks again every 30 seconds and whenever the guest comes back to it. */
function RequestStatus({ id }: { id: string }) {
  const { data, isPending } = useQuery({
    queryKey: ['request-status', id],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('request_status', { p_id: id })
      if (error) throw error
      return data as Status
    },
    refetchInterval: 30_000,
    retry: 1,
  })
  const s = data?.status
  const day = (d: string) => parseDay(d).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' })
  const way = data?.pay_method === 'GCash' ? 'GCash' : 'bank transfer'
  const shortHours = Number(data?.stay_hours || 0)
  const shortStartMin = data?.stay_start ? hhmmToMin(data.stay_start) : null
  const shortEndMin = shortHours && shortStartMin !== null ? shortStartMin + shortHours * 60 : null
  const shortCrossesMidnight = shortEndMin !== null && shortEndMin >= 1440
  const combinedExtras = [extrasSummary(data?.extras), venueExtrasSummary(data?.extras)].filter(Boolean).join(', ')
  const displayPlace = data?.venue_type && data.place.startsWith('Vacation House')
    ? (data.venue_type === 'ground' ? 'Vacation House & Ground' : data.venue_type === 'exclusive' ? 'Vacation House · Exclusive' : data.place)
    : data?.place || ''
  // Paying at the hotel (2026-11-26): the page says the day and the half, and that the room is not held till then.
  const toPay = !data?.pay_amount && data?.pay_on ? Math.round((data.quoted_total || 0) / 2) : 0
  return (
    <div className="dw rs">
      <header><a href="/"><img src={logo} alt="" />Daweez Pension House</a></header>
      {isPending ? null : !data ? <main key="none">
        <h1>We can't find this link</h1>
        <p className="sub">Call us and we'll look it up.</p>
        <div className="btns"><a className="btn dark" href={'tel:' + PHONE.replace(/\s/g, '')}>Call us · {PHONE}</a></div>
      </main> : <main key={s}>
        <div className={'ring' + (s === 'open' ? '' : ' full') + (s === 'declined' ? ' no' : '')}>
          <svg viewBox="0 0 84 84"><circle className="bg" cx="42" cy="42" r="38" /><circle className="fg" cx="42" cy="42" r="38" /></svg>
          <i>{s === 'open' ? '½' : s === 'booked' ? '✓' : '!'}</i>
        </div>
        <h1>{s === 'open' && toPay ? 'Request sent' : s === 'open' ? (data.pay_confirmed ? 'Payment confirmed' : 'Payment received') : s === 'booked' ? "You're booked" : "We couldn't reserve it"}</h1>
        <p className="sub">{s === 'open' && toPay ? `Come to the front desk on ${longDay(data.pay_on!)} to pay the half. Until it's paid, someone else can take ${displayPlace.startsWith('Rooms') ? 'the rooms' : displayPlace.startsWith('Room') ? 'the room' : 'the day'}.`
          : s === 'open' ? `We'll text you as soon as ${displayPlace} is reserved for ${day(data.check_in)}${shortHours ? ` (${shortHours} hours)` : ''}.`
          : s === 'booked' ? displayPlace
          : data.pay_amount ? `We'll call you about your ${pesoWhole(data.pay_amount)}. You can call us too.` : 'Call us and we can find you other dates.'}</p>
        {/* When to come leads once booked (Sebastian, 2026-11-19: "highlight more of when they should go to the hotel
            and at what time", mock A). */}
        {s === 'booked' && <div className="arrive">
          <div className="day">{longDay(data.check_in)}</div>
          {shortHours ? <>
            <div className="time">{shortStartMin !== null ? `Check in at ${fmtMin(shortStartMin)}` : `${shortHours} hours`}</div>
            {shortEndMin !== null && <div className="out">Check out {shortCrossesMidnight ? `${longDay(addDays(data.check_in, 1))} ` : ''}by {fmtMin(shortEndMin)}</div>}
          </> : (displayPlace.startsWith('Room') || displayPlace.startsWith('Vacation House')) ? <>
            <div className="time">Check in from 2 PM</div>
            <div className="out">Check out {longDay(data.check_out)} by 12 noon</div>
          </> : <div className="out">to {longDay(data.check_out)}</div>}
        </div>}
        {data.pay_amount ? <dl className="amt num">
          <dt>Paid</dt><dd>{pesoWhole(data.pay_amount)} by {way}</dd>
          {combinedExtras && <><dt>Extras</dt><dd>{combinedExtras}</dd></>}
          <dt>Ref no.</dt><dd>{data.pay_reference}</dd>
        </dl> : toPay > 0 && s === 'open' && <dl className="amt num">
          <dt>To pay</dt><dd>{pesoWhole(toPay)} at the front desk</dd>
          {combinedExtras && <><dt>Extras</dt><dd>{combinedExtras}</dd></>}
          <dt>By</dt><dd>{longDay(data.pay_on!)}</dd>
        </dl>}
        {s === 'open' && !toPay && <p className="promise">If we can't reserve it, we'll call you.</p>}
        <div className="btns">
          {s === 'booked' ? <a className="btn soft" href={`https://www.google.com/maps/search/${encodeURIComponent(MAP_Q)}`} target="_blank" rel="noopener">Get directions</a>
            : <a className="btn soft" href={MESSENGER} target="_blank" rel="noopener">Message us</a>}
          <a className="btn dark" href={'tel:' + PHONE.replace(/\s/g, '')}>Call us · {PHONE}</a>
        </div>
      </main>}
    </div>
  )
}

/* Two pages (Sebastian, 2026-12-02: "the landing page should be for advertising or letting them get to know the
   hotel. then if they want to reserve a room or venue, then they should be led to a page dedicated for
   reservations"). Reserve is `?book=<tab>`, a query like `?r=`, since the guest host sends every path to the front
   page; the browser's Back leaves it. Rooms, venues, short stays and the whole house are different kinds of
   reservation, so each has its own colour and icon, on the landing strip and on Reserve's tabs alike. */
type Tab = 'rooms' | 'venues' | 'short' | 'exclusive'
const TABS: { k: Tab; t: string; per: string; ic: React.ReactNode }[] = [
  { k: 'rooms', t: 'Rooms', per: 'stay the night', ic: BED },
  { k: 'venues', t: 'Venues', per: 'for your event · a day', ic: TENT },
  { k: 'short', t: 'Short stay', per: 'a few hours', ic: CLOCK },
  { k: 'exclusive', t: 'Exclusive', per: 'the whole house', ic: STAR },
]
const readBook = () => { const b = new URLSearchParams(location.search).get('book'); return TABS.some(t => t.k === b) ? b as Tab : null }
const venuePhoto = (id: string) => id === 'venue-vacation' ? '/website/vacation-house.webp' : id === 'venue-exclusive' ? '/website/hero.webp'
  : VENUE_PICS[id] ? `/website/${VENUE_PICS[id][0]}.webp` : undefined
const EX_NOTE = ['Every room and the Gazebo', 'Every room and every venue']

/** What the guest has picked on Reserve: rooms, or one venue (its kind is the one shown on its card). */
interface Basket { rooms: string[]; venue?: string }

function Site() {
  useEffect(() => {
    // The top links glide to their section instead of jumping (Sebastian, 2026-11-17). Set on <html>, since that is
    // what scrolls, and only while the website is open so the staff app keeps its own scrolling.
    const html = document.documentElement
    if (!reduceMotion()) html.style.scrollBehavior = 'smooth'
    return () => { html.style.scrollBehavior = '' }
  }, [])

  const today = manilaNow().today
  const [checkIn, setCheckIn] = useState(today)
  const [checkOut, setCheckOut] = useState(addDays(today, 1))
  const [rangePopup, setRangePopup] = useState(false)
  const [kind, setKind] = useState(0)
  const [exOn, setExOn] = useState(0)
  const [shortDate, setShortDate] = useState(today)
  const [shortHours, setShortHours] = useState<ShortDuration>(6)
  const [shortDatePopup, setShortDatePopup] = useState(false)
  const [shortAsk, setShortAsk] = useState<{ room: Room; hours: ShortDuration } | null>(null)
  const [venueDate, setVenueDate] = useState(today)
  const [venueDatePopup, setVenueDatePopup] = useState(false)
  const [gazeboOpt, setGazeboOpt] = useState(0)
  const [venueAsk, setVenueAsk] = useState<Venue | null>(null)
  const [ask, setAsk] = useState<Ask | null>(null)
  const [look, setLook] = useState<{ src: string; from: DOMRect } | null>(null)
  const [gal, setGal] = useState<Gal | null>(null)
  const [solid, setSolid] = useState(false)
  const [book, setBook] = useState<Tab | null>(readBook)
  const [pick, setPick] = useState<Basket>({ rooms: [] })
  const [activePanel, setActivePanel] = useState(0)
  const [openFaq, setOpenFaq] = useState<number | null>(null)
  const [showMobBar, setShowMobBar] = useState(false)
  const heroRef = useRef<HTMLElement>(null)
  const exclRef = useRef<HTMLElement>(null)
  const nights = nightsOf(checkIn, checkOut)

  useEffect(() => {
    const back = () => setBook(readBook())
    addEventListener('popstate', back)
    return () => removeEventListener('popstate', back)
  }, [])
  // Opening Reserve is a step the browser's Back undoes; a tab is not, so Back always leaves Reserve.
  const openBook = (t: Tab | null, e?: React.MouseEvent) => {
    e?.preventDefault()
    if (!t && history.state?.dwBook) { history.back(); return }
    const u = new URL(location.href)
    if (t) u.searchParams.set('book', t); else u.searchParams.delete('book')
    if (t && !book) history.pushState({ dwBook: true }, '', u); else history.replaceState(t ? history.state : null, '', u)
    scrollTo({ top: 0, behavior: 'instant' })
    setBook(t)
  }

  // The top bar is clear over the photo and turns white once the photo has scrolled under it.
  useEffect(() => {
    if (!heroRef.current) return
    const io = new IntersectionObserver(([e]) => setSolid(!e.isIntersecting), { rootMargin: '-64px 0px 0px 0px' })
    io.observe(heroRef.current)
    return () => io.disconnect()
  }, [book])

  useEffect(() => {
    if (book) return
    let raf = 0
    const update = () => {
      raf = 0
      const y = scrollY
      const vh = innerHeight || 800
      const heroEl = heroRef.current
      if (heroEl) {
        heroEl.style.setProperty('--sy', Math.min(240, y) + 'px')
        setShowMobBar(y > heroEl.offsetHeight - 40)
      }
      const exEl = exclRef.current
      if (exEl) {
        const r = exEl.getBoundingClientRect()
        const p = Math.max(0, Math.min(1, (vh - r.top) / (vh + r.height)))
        exEl.style.setProperty('--ex-p', p.toFixed(4))
      }
    }
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(update) }
    raf = requestAnimationFrame(update)
    addEventListener('scroll', onScroll, { passive: true })
    return () => { removeEventListener('scroll', onScroll); if (raf) cancelAnimationFrame(raf) }
  }, [book])

  const rooms = useQuery<Room[]>({ queryKey: ['rooms'], queryFn: getRooms, staleTime: 5 * 60_000 })
  const venues = useQuery<Venue[]>({ queryKey: ['venues'], queryFn: getVenues, staleTime: 5 * 60_000 })
  const bookings = useQuery<Booking[]>({ queryKey: ['taken-stays'], queryFn: getTakenStays, staleTime: 30_000 })

  const roomList = useMemo(() => [...(rooms.data || [])].sort((a, b) => a.room_number - b.room_number), [rooms.data])
  const nightly = (r: Room) => getEffectiveNightlyPrice(r.base_price, r.promo_price)
  const cheapest = roomList.length ? Math.min(...roomList.map(nightly)) : 0

  // Short stays: for each length any room sells, the cheapest price and the rooms that sell it.
  const short = useMemo(() => ([[3, 'hour3_price'], [6, 'hour6_price'], [12, 'hour12_price']] as const).map(([h, k]) => {
    const sell = roomList.filter(r => r[k])
    return { h, k, price: Math.min(...sell.map(r => r[k]!)), sell, photo: photoOf(sell) }
  }).filter(s => s.sell.length), [roomList])
  const cheapestShort = short.length ? Math.min(...short.map(s => s.price)) : 0
  const shortRooms = useMemo(() => roomList.filter(r => shortStayHoursOf(r).length > 0), [roomList])

  const venue = (id: string) => venues.data?.find(v => v.id === id)
  const vh = venue('venue-vacation'), gazebo = venue('venue-gazebo'), garden = venue('venue-garden'), whole = venue('venue-exclusive')
  const venuePrices = [vh, gazebo, garden].filter(Boolean).map(v => v!.base_price)
  const cheapestVenue = venuePrices.length ? Math.min(...venuePrices) : 4500

  // The bar says which part the guest is in (Sebastian, 2026-11-17): one gold line slides under that part's link.
  const links = useRef<HTMLDivElement>(null)
  const [here, setHere] = useState('')
  useEffect(() => {
    // the part whose top has passed 40% of the screen; at the very bottom the last part, which is too short to get there
    const pick = () => {
      const parts = [...document.querySelectorAll<HTMLElement>('.dw section[id]')]
      const atEnd = innerHeight + scrollY >= document.documentElement.scrollHeight - 2
      setHere((atEnd ? parts.at(-1) : parts.filter(s => s.getBoundingClientRect().top <= innerHeight * .4).at(-1))?.id ?? '')
    }
    pick()
    addEventListener('scroll', pick, { passive: true })
    return () => removeEventListener('scroll', pick)
  }, [whole, book])
  useLayoutEffect(() => {
    const box = links.current
    if (!box) return
    const place = () => {
      const a = box.querySelector<HTMLElement>(`a[href="#${here}"]:not(.cta)`)
      if (a) { box.style.setProperty('--mx', a.offsetLeft + 'px'); box.style.setProperty('--mw', String(a.offsetWidth)) }
    }
    place()
    const ro = new ResizeObserver(place) // the fonts arrive late and move the links
    ro.observe(box)
    return () => ro.disconnect()
  }, [here, whole, book])
  const vhKinds: Kind[] = vh ? [{ label: 'House', price: vh.base_price }, ...(vh.details?.types || []).map(t => ({ key: t.key, label: t.label.replace('Vacation House & ', '+ '), price: t.price }))] : []
  const vhKind = vhKinds[Math.min(kind, vhKinds.length - 1)]
  const grounds = whole?.details?.types?.[0]
  const exKinds: Kind[] = whole ? [{ label: 'Rooms + Gazebo', price: whole.base_price }, ...(grounds ? [{ key: grounds.key, label: 'Everything', price: grounds.price }] : [])] : []
  const exKind = exKinds[Math.min(exOn, exKinds.length - 1)]
  /** A venue's kind as picked on its card, and what the request calls it. */
  const kindOf = (v: Venue) => v.id === vh?.id ? vhKind : v.id === whole?.id ? exKind : undefined
  const titleOf = (v: Venue) => {
    const k = kindOf(v)
    if (v.id === whole?.id) return k?.key ? `${v.name}, everything` : v.name
    return k?.key ? `${v.name} ${k.label.replace('+ ', '& ')}` : v.name
  }

  const taken = bookings.data || []
  const shortOpenCount = useMemo(
    () => shortRooms.filter(r => roomShortStatus(r, shortDate, shortHours, taken, manilaNow()).times.length > 0).length,
    [shortRooms, shortDate, shortHours, taken],
  )
  const venueList = [vh, gazebo, garden].filter((v): v is Venue => !!v)
  const venueOpenCount = (() => {
    const rates = getRateConfig()
    const now = manilaNow()
    return venueList.filter(v => {
      const opts = venueHourOptions(v, rates)
      const hrs = v.id === 'venue-gazebo' ? opts[Math.min(gazeboOpt, Math.max(0, opts.length - 1))]?.hours : opts[0]?.hours
      return venueDayStatus(v, venueDate, taken, now, hrs, rates).kind !== 'busy'
    }).length
  })()
  const roomFree = (r: Room) => !bookings.data || !nights || isRoomAvailable(r.id, checkIn, checkOut, taken)
  const venueFree = (v: Venue) => !bookings.data || !nights || isVenueRangeAvailable(v.id, checkIn, checkOut, taken)
  const freeRooms = roomList.filter(roomFree)
  // On the landing page Exclusive's Ask puts it in Your stay and opens Exclusive; other venues open Venues.
  const askVenue = (v: Venue, e: React.MouseEvent) => {
    if (v.id === whole?.id) { setPick({ rooms: [], venue: v.id }); openBook('exclusive', e) }
    else { setPick({ rooms: [] }); openBook('venues', e) }
  }
  const askVh = (e: React.MouseEvent) => { if (vh) askVenue(vh, e) }

  // Your stay: rooms, or one venue; picking one kind of reservation puts the other back.
  const picked = pick.venue ? [venue(pick.venue)].filter(Boolean) as Venue[] : []
  const pickedRooms = roomList.filter(r => pick.rooms.includes(r.id) && roomFree(r))
  const lines = [
    ...pickedRooms.map(r => ({ id: r.id, photo: roomPhoto(r), name: `Room ${r.room_number} · ${r.name}`, each: nightly(r), per: 'night',
      total: calculatePricing({ roomId: r.id, checkIn, checkOut, guestEmail: '', source: 'website', rooms: roomList, venues: venues.data || [] }).grandTotal })),
    ...picked.filter(venueFree).map(v => ({ id: v.id, photo: venuePhoto(v.id), name: titleOf(v), each: kindOf(v)?.price ?? v.base_price, per: 'day',
      total: calculatePricing({ venueId: v.id, eventAddons: { venue_type: kindOf(v)?.key }, checkIn, checkOut, guestEmail: '', source: 'website', rooms: roomList, venues: venues.data || [] }).grandTotal })),
  ]
  const total = lines.reduce((s, l) => s + l.total, 0)
  const toggleRoom = (id: string) => setPick(p => ({ rooms: p.rooms.includes(id) ? p.rooms.filter(x => x !== id) : [...p.rooms, id] }))
  const toggleVenue = (id: string) => setPick(p => p.venue === id ? { rooms: [] } : { rooms: [], venue: id })
  const drop = (id: string) => setPick(p => ({ rooms: p.rooms.filter(x => x !== id), venue: p.venue === id ? undefined : p.venue }))
  const goOn = (e: React.MouseEvent) => {
    if (!lines.length || !nights) return
    const from = e.currentTarget.getBoundingClientRect()
    const v = picked[0]
    if (v) setAsk({ id: v.id, title: titleOf(v), photo: venuePhoto(v.id), price: kindOf(v)?.price ?? v.base_price, venue: true, kind: kindOf(v)?.key, from })
    else setAsk({ id: pickedRooms[0].id, rooms: pickedRooms.map(r => r.id), title: '', price: 0, venue: false, from })
  }
  // A taken room offers the same nights from the day it is free again.
  const moveTo = (day: string) => { const n = Math.max(1, nights); setCheckIn(day); setCheckOut(addDays(day, n)) }

  // a venue is had by the day; with nothing picked yet, the tab says which
  const byDay = lines.some(l => l.per === 'day') || (!lines.length && (book === 'venues' || book === 'exclusive'))
  const nightWord = `${nights} ${byDay ? 'day' : 'night'}${nights === 1 ? '' : 's'}`
  const addBtn = (on: boolean, act: () => void, label: string) => (
    <button type="button" className={'bk-add' + (on ? ' on' : '')} aria-pressed={on} aria-label={(on ? 'Take off ' : 'Add ') + label} onClick={act}>
      {on ? <>{CHECK}Added</> : <>{PLUS}Add</>}</button>
  )
  const takenTag = (till: string | null) => <span className="bk-st">{till ? `Booked till ${parseDay(till).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' })}` : 'Booked'}</span>
  const moveBtn = (till: string | null) => till && <button type="button" className="bk-move" onClick={() => moveTo(till)}>Free from {longDay(till)}<span>Move my dates →</span></button>

  const reserve = book && (
    <div className="bk" key="bk">
      <div className={'bk-top' + (book === 'venues' ? ' is-venues' : '')}>
        <div className="wrap bk-nav">
          <a className="brand" href="/" onClick={e => openBook(null, e)}><img src={logo} alt="" />Daweez</a>
          <h1>Reserve</h1>
          <button type="button" className="bk-back" onClick={() => openBook(null)}>{LEFT}Back to the hotel</button>
        </div>
        <div className="wrap bk-dates">
          {book === 'short' ? (
            <button type="button" className="dr-pill" onClick={() => setShortDatePopup(true)} aria-label="Choose day">
              <span className="dr-pill-l">
                <span className="dr-pill-ic">
                  <svg className="ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></svg>
                </span>
                <span>
                  <b className="num">{fmtShortDay(shortDate, today)}</b>
                  <small>Tap to change day</small>
                </span>
              </span>
              {bookings.data && shortRooms.length > 0 && (
                <span className="dr-pill-tag num">{shortOpenCount} of {shortRooms.length} open</span>
              )}
            </button>
          ) : book === 'venues' ? (
            <button type="button" className="dr-pill" onClick={() => setVenueDatePopup(true)} aria-label="Choose event day">
              <span className="dr-pill-l">
                <span className="dr-pill-ic">
                  <svg className="ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></svg>
                </span>
                <span>
                  <b className="num">{fmtShortDay(venueDate, today)}</b>
                  <small>Tap to change event date</small>
                </span>
              </span>
              {bookings.data && venueList.length > 0 && (
                <span className="dr-pill-tag num">{venueOpenCount} of {venueList.length} open</span>
              )}
            </button>
          ) : (
            <button type="button" className="dr-pill" onClick={() => setRangePopup(true)} aria-label="Change stay dates">
              <span className="dr-pill-l">
                <span className="dr-pill-ic">
                  <svg className="ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></svg>
                </span>
                <span>
                  <b className="num">{longDay(checkIn)} → {longDay(checkOut)}</b>
                  <small>Tap to change dates</small>
                </span>
              </span>
              <span className="dr-pill-tag num">{nightWord}</span>
            </button>
          )}
        </div>
        <div className="wrap bk-tabs" role="tablist">
          {TABS.filter(t => t.k === 'short' ? short.length : t.k === 'exclusive' ? whole : true).map(t => (
            <button key={t.k} type="button" role="tab" className={'bk-tab k-' + t.k} aria-selected={book === t.k} onClick={() => openBook(t.k)}>
              {t.ic}{t.t}
              {t.k === 'rooms' && bookings.data && nights > 0 && <small className="num">{freeRooms.length} open</small>}
              {t.k === 'venues' && bookings.data && venueList.length > 0 && <small className="num">{venueOpenCount} open</small>}
              {t.k === 'short' && bookings.data && shortRooms.length > 0 && <small className="num">{shortOpenCount} open</small>}
            </button>
          ))}
        </div>
      </div>

      <div className={'wrap bk-body' + (book === 'short' || book === 'venues' ? ' short-mode' : '') + (book === 'venues' ? ' venues-mode' : '')}>
        <div className={'bk-list k-' + book} key={book}>
          {(rooms.isLoading || venues.isLoading) && <div className="bk-grid">{[0, 1, 2].map(i => <div key={i} className="skel" />)}</div>}
          {rooms.isError && <p className="empty">The rooms can't be shown right now. Call us on {PHONE} and we'll tell you what's free.</p>}

          {book === 'rooms' && rooms.data && (
            <div className="bk-grid">
              {roomList.map((r, i) => {
                const free = roomFree(r), on = free && pick.rooms.includes(r.id)
                const till = free ? null : occupiedTill(r.id, false, checkIn, checkOut, taken)
                return (
                  <div key={r.id} className={'bk-card' + (free ? '' : ' taken') + (on ? ' picked' : '')} style={{ animationDelay: i * 40 + 'ms' }}>
                    <div className="bk-ph">
                      {roomPhoto(r) ? <img src={roomPhoto(r)} alt={`Room ${r.room_number}`} loading="lazy" /> : <div className="no"><span>{r.room_number}</span></div>}
                      <span className="bk-no">Room {r.room_number}</span>
                      {bookings.data && nights > 0 && (free ? <span className="bk-st avail"><span className="bk-st-dot" aria-hidden="true" />Available</span> : takenTag(till))}
                    </div>
                    <div className="bk-title-row">
                      <h3>{r.name}</h3>
                      <span className="cap-badge num">{USERS_IC}<span>{r.capacity} guests</span></span>
                    </div>
                    <div className="bk-foot"><div className="bk-pr num"><b>{pesoWhole(nightly(r))}</b> <span>/ night</span></div>
                      {free ? addBtn(on, () => toggleRoom(r.id), `Room ${r.room_number}`) : moveBtn(till)}</div>
                  </div>
                )
              })}
            </div>
          )}

          {book === 'venues' && venues.data && (
            <VenuesTab
              venues={venues.data}
              taken={taken}
              date={venueDate}
              vhTier={kind}
              gazeboOpt={gazeboOpt}
              onPickVhTier={setKind}
              onPickGazeboOpt={setGazeboOpt}
              onJumpDate={iso => setVenueDate(iso)}
              onReserve={v => setVenueAsk(v)}
              onOpenGallery={(title, photos, at, from) => setGal({ title, photos, at, from })}
              photosOfVenue={id => id === 'venue-vacation' ? VH_PICS : (VENUE_PICS[id] || [])}
            />
          )}

          {book === 'short' && rooms.data && (
            <ShortStayTab
              rooms={roomList}
              taken={taken}
              date={shortDate}
              hours={shortHours}
              onPickHours={setShortHours}
              onReserve={(room, effectiveHrs) => setShortAsk({ room, hours: effectiveHrs })}
              photoOfRoom={roomPhoto}
            />
          )}

          {book === 'exclusive' && whole && exKind && (() => {
            const free = venueFree(whole), on = free && pick.venue === whole.id
            const till = free ? null : occupiedTill(whole.id, true, checkIn, checkOut, taken)
            return (
              <div className={'bk-whole' + (on ? ' picked' : '')}>
                <div className="bk-ph"><img src="/website/hero.webp" alt={whole.name} />{bookings.data && nights > 0 && (free ? <span className="bk-st avail"><span className="bk-st-dot" aria-hidden="true" />Available</span> : takenTag(till))}</div>
                <div>
                  <div className="bk-seal">{STAR}The whole house</div>
                  <div className="bk-title-row">
                    <h3>{whole.name}</h3>
                    <span className="cap-badge num">{USERS_IC}<span>Whole grounds</span></span>
                  </div>
                  <p className="faint">Only your group on the grounds. Pick how much of it:</p>
                  <div className="bk-kinds">{exKinds.map((x, j) => (
                    <button type="button" key={x.label} className="bk-kind" aria-pressed={x === exKind} onClick={() => setExOn(j)}>
                      <span><b>{x.label}</b><small>{EX_NOTE[j] || ''}</small></span><em className="num">{pesoWhole(x.price)}</em></button>))}</div>
                  <div className="bk-foot"><div className="bk-pr num"><b><Count value={exKind.price} /></b> <span>/ day</span></div>
                    {free ? addBtn(on, () => toggleVenue(whole.id), whole.name) : moveBtn(till)}</div>
                </div>
              </div>
            )
          })()}
        </div>

        {book !== 'short' && book !== 'venues' && <aside className="bk-stay" aria-label="Your stay">
          <h3>Your stay</h3>
          <div className="bk-when num">{nights > 0 ? `${longDay(checkIn)} to ${longDay(checkOut)} · ${nightWord}` : 'Pick your dates'}</div>
          {lines.length ? <>
            <ul>{lines.map(l => <li key={l.id}>
              {l.photo ? <img src={l.photo} alt="" /> : <span className="bk-ph0" />}
              <div><b>{l.name}</b><small className="num">{pesoWhole(l.each)} a {l.per} × {nights}</small></div>
              <button type="button" aria-label={`Take ${l.name} off`} onClick={() => drop(l.id)}>{XMARK}</button></li>)}</ul>
            <div className="bk-tot"><span>Total<small className="num">Pay half now: {pesoWhole(Math.round(total / 2))}</small></span><b><Count value={total} /></b></div>
            <button type="button" className="bk-go" onClick={goOn}>Continue</button>
          </> : <div className="bk-nothing">Nothing picked yet.<br />Tap Add on a room or venue.</div>}
          <div className="bk-steps"><span className="now">Pick</span><span>Your details</span><span>Pay</span><span>Done</span></div>
        </aside>}
      </div>

      {book !== 'short' && book !== 'venues' && <div className={'bk-dock' + (lines.length ? ' on' : '')} aria-hidden={!lines.length}>
        <div className="num">{lines.length} picked · {nightWord}<b><Count value={total} /></b></div>
        <button type="button" tabIndex={lines.length ? 0 : -1} onClick={goOn}>Continue</button>
      </div>}
    </div>
  )

  return (
    <div className="dw">
      {reserve || <>
      <nav className={solid ? 'solid' : ''}>
        <div className="wrap">
          <a className="brand" href="#top"><img src={logo} alt="" />Daweez</a>
          <div className={'links' + (solid && here ? ' marked' : '')} ref={links}>
            <span className="mark" aria-hidden="true" />
            <a href="#stays">Spaces</a><a href="#look">Inside</a><a href="#events">Events</a>
            <a href="#faq">FAQ</a><a href="#find">Find us</a>
            <a className="cta" href="?book=rooms" onClick={e => openBook('rooms', e)}>Reserve</a>
          </div>
        </div>
      </nav>

      <header className="a-hero" id="top" ref={heroRef}>
        <div className="a-hero-frame">
          <img src="/website/hero.webp" alt="Daweez Pension House at dusk" />
        </div>
        <div className="wrap">
          <div className="a-loc"><span>Tandag City, Surigao del Sur</span></div>
          <h1 className="a-h1">
            <span className="a-mask"><span>Where comfort</span></span>
            <span className="a-mask a-hv"><span>feels like <span className="a-home">home.<svg viewBox="0 0 200 12" preserveAspectRatio="none" aria-hidden="true"><path d="M3 8 C 50 2, 120 2, 197 7" /></svg></span></span></span>
          </h1>
          <div className="a-hero-sub">
            <div className="a-hero-sub-in">
              <a className="btn-gold" href="?book=rooms" onClick={e => openBook('rooms', e)}>Reserve a stay</a>
              <a className="btn-ghost-dark" href={MESSENGER} target="_blank" rel="noopener">{MSG_IC}Message us</a>
            </div>
          </div>
        </div>
      </header>

      <div className="orient-bar">
        <div className="wrap c2-orient">
          <span className="c2-orient-chip"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>24/7 Desk</span>
          <span className="c2-orient-chip"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" /><circle cx="12" cy="10" r="3" /></svg>San Agustin Sur, Tandag</span>
          <span className="c2-orient-chip"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.55a11 11 0 0 1 14.08 0M1.42 9a16 16 0 0 1 21.16 0M8.53 16.11a6 6 0 0 1 6.95 0M12 20h.01" /></svg>Free Parking &amp; Wi-Fi</span>
          <a className="c2-orient-chip num" href={`tel:${PHONE.replace(/\D/g, '')}`}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z" /></svg>{PHONE}</a>
        </div>
      </div>

      <section className="a-sec" id="stays">
        <div className="wrap">
          <div className="a-sec-head">
            <h2>Stay &amp; gather</h2>
          </div>
          <div className="a-panels">
            <div className={'a-panel' + (activePanel === 0 ? ' is-on' : '')} onMouseEnter={() => setActivePanel(0)}>
              <img src={photoOf(roomList.filter(r => r.room_number === 5)) || photoOf(roomList) || '/website/room-5.webp'} alt="10 Rooms" />
              <div className="a-panel-in">
                <span className="a-panel-tag">Overnight · Short stay</span>
                <div className="a-panel-bot">
                  <h3>{roomList.length || 10} Rooms</h3>
                  <p className="num">
                    {cheapest > 0 ? `${pesoWhole(cheapest)}/night` : ''}
                    {cheapest > 0 && cheapestShort > 0 ? ' · ' : ''}
                    {cheapestShort > 0 ? `${pesoWhole(cheapestShort)} short stay` : ''}
                  </p>
                  <div className="a-panel-acts">
                    <button type="button" onClick={e => openBook('rooms', e)}>Overnight</button>
                    {short.length > 0 && <button type="button" className="sec" onClick={e => openBook('short', e)}>Short stay</button>}
                  </div>
                </div>
              </div>
            </div>

            {(vh || gazebo || garden) && (
              <div className={'a-panel' + (activePanel === 1 ? ' is-on' : '')} onMouseEnter={() => setActivePanel(1)}>
                <img src="/website/garden.webp" alt="Event Venues" />
                <div className="a-panel-in">
                  <span className="a-panel-tag">Celebrations</span>
                  <div className="a-panel-bot">
                    <h3>Event Venues</h3>
                    <p className="num">From {pesoWhole(cheapestVenue)} a day</p>
                    <div className="a-panel-acts">
                      <button type="button" onClick={e => openBook('venues', e)}>Check dates</button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {whole && (
              <div className={'a-panel' + (activePanel === 2 ? ' is-on' : '')} onMouseEnter={() => setActivePanel(2)}>
                <img src="/website/hero.webp" alt="Whole House" />
                <div className="a-panel-in">
                  <span className="a-panel-tag">Exclusive</span>
                  <div className="a-panel-bot">
                    <h3>Whole House</h3>
                    <p className="num">From {pesoWhole(whole.base_price)} a day</p>
                    <div className="a-panel-acts">
                      <button type="button" onClick={e => openBook('exclusive', e)}>Reserve</button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      <section className="a-sec a-sec-tight" id="look">
        <div className="wrap">
          <div className="a-sec-head">
            <h2>Inside</h2>
          </div>
          <div className="a-look">
            {LOOK.map(([c, f, label], i) => (
              <button key={c} type="button" className={'a-look-tile' + (c === 'a' ? ' tall-l' : c === 'd' ? ' tall-r' : '')}
                onClick={e => setGal({ title: 'Inside Daweez', photos: LOOK.map(l => l[1]), at: i, from: e.currentTarget.getBoundingClientRect() })}>
                <img src={`/website/${f}.webp`} alt={label} loading="lazy" /><small>{label}</small>
              </button>
            ))}
          </div>
        </div>
      </section>

      {(vh || gazebo || garden) && (
        <section className="a-events" id="events">
          <div className="wrap">
            <div className="a-sec-head">
              <h2>Events</h2>
            </div>
            <div className="c2-ev-cards">
              {vh && vhKind && (
                <div className="c2-ev-card">
                  <img src="/website/vacation-house.webp" alt={vh.name} loading="lazy" />
                  <button type="button" className="c2-ev-open" aria-label={`See ${VH_PICS.length} photos of the ${vh.name}`}
                    onClick={e => setGal({ title: vh.name, photos: VH_PICS, at: 0, from: e.currentTarget.getBoundingClientRect(), ask: askVh })} />
                  <div className="c2-ev-in">
                    <h3>{vh.name}</h3>
                    {vhKinds.length > 1 && (
                      <div className="a2-tiers" role="group" aria-label="Vacation house package">
                        {vhKinds.map((k, j) => (
                          <button key={k.label} type="button" aria-pressed={vhKinds.indexOf(vhKind) === j} onClick={() => setKind(j)}>
                            {k.label}
                          </button>
                        ))}
                      </div>
                    )}
                    <div className="c2-ev-foot">
                      <b><Count value={vhKind.price} /></b>
                      <button type="button" className="btn-gold btn-sm" onClick={askVh}>Check dates</button>
                    </div>
                  </div>
                </div>
              )}

              {[garden, gazebo].map(v => v && (() => {
                const pics = VENUE_PICS[v.id]
                const cover = pics ? `/website/${pics[0]}.webp` : '/website/garden.webp'
                return (
                  <div key={v.id} className="c2-ev-card">
                    <img src={cover} alt={v.name} loading="lazy" />
                    <button type="button" className="c2-ev-open" aria-label={`See photos of ${v.name}`}
                      onClick={e => pics
                        ? setGal({ title: v.name, photos: pics, at: 0, from: e.currentTarget.getBoundingClientRect(), ask: e2 => askVenue(v, e2) })
                        : askVenue(v, e)} />
                    <div className="c2-ev-in">
                      <h3>{v.name}</h3>
                      <div className="c2-ev-foot">
                        <b className="num">{pesoWhole(v.base_price)}</b>
                        <button type="button" className="btn-gold btn-sm" onClick={e => askVenue(v, e)}>Check dates</button>
                      </div>
                    </div>
                  </div>
                )
              })())}
            </div>

            <div className="a-marquee-head">
              <h3>Held here</h3>
            </div>
            <div className="a-marquee">
              <div className="a-marquee-track">
                {[...HELD, ...HELD].map(([p, shape], idx) => (
                  <button key={`${p}-${idx}`} type="button" className={'a-marquee-item' + (shape === 'wide' ? ' wide' : '')}
                    aria-label={`Party photo ${(idx % HELD.length) + 1}`}
                    onClick={e => setGal({ title: 'Held here', photos: HELD.map(h => h[0]), at: idx % HELD.length, from: e.currentTarget.getBoundingClientRect() })}>
                    <img src={`/website/${p}.webp`} alt="" loading="lazy" />
                  </button>
                ))}
              </div>
            </div>
          </div>
        </section>
      )}

      {whole && exKind && (
        <section className="a-excl" id="exclusive" ref={exclRef}>
          <img src="/website/hero.webp" alt={whole.name} loading="lazy" />
          <div className="a-excl-frame" aria-hidden="true" />
          <div className="wrap">
            <h2>Have Daweez all to yourselves.</h2>
            <p className="a-excl-sub">Only your group on the grounds — every room and the Gazebo, or the entire property including the Vacation House and Garden.</p>
            {exKinds.length > 1 && (
              <div className="a-tier-row" role="group" aria-label="Exclusive package">
                {exKinds.map((k, j) => (
                  <button key={k.label} type="button" aria-pressed={exKinds.indexOf(exKind) === j} onClick={() => setExOn(j)}>
                    {k.label}
                  </button>
                ))}
              </div>
            )}
            <div className="a-excl-foot">
              <b><Count value={exKind.price} /></b>
              <span>a day · {EX_NOTE[exOn] || 'Every room and the Gazebo'}</span>
              <button type="button" className="btn-gold" onClick={e => askVenue(whole, e)}>Check availability</button>
            </div>
          </div>
        </section>
      )}

      <section className="a-sec" id="faq">
        <div className="wrap">
          <div className="a-sec-head"><h2>Good to know</h2></div>
          <div className="c2-glance">
            <div className="c2-glance-chip">
              <small>Check-in &amp; Check-out</small>
              <b className="num">Check in from 2:00 PM · Check out by 12:00 noon</b>
              <span className="glance-note">Early check-in or late check-out is ₱100/hr</span>
            </div>
            <div className="c2-glance-chip">
              <small>How to reserve</small>
              <b>Pay half to hold your room, pay the rest at check-in</b>
            </div>
            <div className="c2-glance-chip">
              <small>Ways to pay</small>
              <b>Cash at the desk, GCash, BPI, or Landbank</b>
            </div>
            <div className="c2-glance-chip">
              <small>Changing your dates</small>
              <b>Move your booking to another free date for free</b>
            </div>
          </div>
          <div className="faq-grid">
            {A2_FAQ.map(([q, a], idx) => {
              const isOpen = openFaq === idx
              return (
                <div key={q} className="faq-item" data-open={isOpen}>
                  <button type="button" className="faq-q" aria-expanded={isOpen} onClick={() => setOpenFaq(isOpen ? null : idx)}>
                    <span>{q}</span>
                    <span className="plus" aria-hidden="true">+</span>
                  </button>
                  <div className="faq-a"><div><p>{a}</p></div></div>
                </div>
              )
            })}
          </div>
        </div>
      </section>

      <section className="a-sec a-sec-tight" id="find">
        <div className="wrap">
          <div className="a-sec-head"><h2>Come over</h2></div>
          <div className="find-grid">
            <div className="find-map">
              <iframe title="Map" loading="lazy" referrerPolicy="no-referrer-when-downgrade" src={`https://www.google.com/maps?q=${encodeURIComponent(MAP_Q)}&output=embed`} />
              <div className="find-map-card">
                <div><b>Daweez Pension House</b><small>San Agustin Sur · Open 24 hours</small></div>
                <a href={`https://www.google.com/maps/search/${encodeURIComponent(MAP_Q)}`} target="_blank" rel="noopener">Directions</a>
              </div>
            </div>
            <div className="find-card-list">
              <div className="find-row">
                <div className="find-ic"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" /><circle cx="12" cy="10" r="3" /></svg></div>
                <div className="find-val"><small>Address</small><b>{PLACE}</b></div>
                <Copy text={PLACE} />
              </div>
              <div className="find-row">
                <div className="find-ic"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z" /></svg></div>
                <div className="find-val"><small>Phone</small><a className="num" href={`tel:${PHONE.replace(/\D/g, '')}`}>{PHONE}</a></div>
                <Copy text={PHONE} />
              </div>
              <div className="find-row">
                <div className="find-ic"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="4" width="20" height="16" rx="2" /><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" /></svg></div>
                <div className="find-val"><small>Email</small><a href={`mailto:${EMAIL}`}>{EMAIL}</a></div>
                <Copy text={EMAIL} />
              </div>
              <div className="find-row">
                <div className="find-ic">{MSG_IC}</div>
                <div className="find-val"><small>Messenger</small><b>Daweez Pension House</b></div>
                <a className="msg-pill" href={MESSENGER} target="_blank" rel="noopener">{MSG_IC}Message us</a>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="a-sec a-sec-tight">
        <div className="wrap">
          <div className="closing-band">
            <div>
              <h2>Ready when you are</h2>
              <p>Pick your dates, short-stay hours, or event venue on our Reserve page.</p>
            </div>
            <div className="closing-acts">
              <button type="button" className="btn-dark" onClick={e => openBook('rooms', e)}>Book overnight</button>
              {short.length > 0 && <button type="button" className="btn-line" onClick={e => openBook('short', e)}>Short stay</button>}
              {(vh || gazebo || garden) && <button type="button" className="btn-line" onClick={e => openBook('venues', e)}>Check venues</button>}
            </div>
          </div>
        </div>
      </section>

      <footer><div className="wrap"><a className="brand" href="#top"><img src={logo} alt="" />Daweez Pension House</a><span>Open 24 hours. {TOWN}.</span></div>
      </footer>

      <div className={'mob-bar' + (showMobBar ? ' on' : '')}>
        <button type="button" className="pri" onClick={e => openBook('rooms', e)}>Book overnight</button>
        {short.length > 0 && <button type="button" className="sec" onClick={e => openBook('short', e)}>Short stay</button>}
      </div>
      </>}

      {ask && <RequestSheet ask={ask} checkIn={checkIn} checkOut={checkOut}
        rooms={roomList} venues={venues.data || []}
        free={freeRooms} onClose={() => setAsk(null)} />}
      {shortDatePopup && (
        <ShortStayCalendarPopup
          selectedDate={shortDate}
          minDate={today}
          onPick={iso => { setShortDate(iso); setShortDatePopup(false) }}
          onClose={() => setShortDatePopup(false)}
        />
      )}
      {shortAsk && (
        <ShortStaySheet
          room={shortAsk.room}
          initialHours={shortAsk.hours}
          initialDate={shortDate}
          taken={taken}
          photoOfRoom={roomPhoto}
          onClose={() => setShortAsk(null)}
        />
      )}
      {rangePopup && (
        <DateRangePopup
          selectedIn={checkIn}
          selectedOut={checkOut}
          minDate={today}
          unit={byDay ? 'day' : 'night'}
          onChange={(inIso, outIso) => { setCheckIn(inIso); setCheckOut(outIso) }}
          onClose={() => setRangePopup(false)}
        />
      )}
      {venueDatePopup && (
        <ShortStayCalendarPopup
          selectedDate={venueDate}
          minDate={today}
          onPick={iso => { setVenueDate(iso); setVenueDatePopup(false) }}
          onClose={() => setVenueDatePopup(false)}
        />
      )}
      {venueAsk && (
        <VenueSheet
          venue={venueAsk}
          initialDate={venueDate}
          initialVhTier={kind}
          initialGazeboOpt={gazeboOpt}
          taken={taken}
          photosOfVenue={id => id === 'venue-vacation' ? VH_PICS : (VENUE_PICS[id] || [])}
          onClose={() => setVenueAsk(null)}
        />
      )}
      {look && <Lightbox {...look} onClose={() => setLook(null)} />}
      {gal && <Gallery {...gal} onClose={() => setGal(null)} />}
    </div>
  )
}

/** The tapped photo grows from its tile to fill the screen, and shrinks back to it on close. */
function Lightbox({ src, from, onClose }: { src: string; from: DOMRect; onClose: () => void }) {
  const img = useRef<HTMLImageElement>(null)
  const [on, setOn] = useState(false)
  const toTile = () => {
    const el = img.current!, f = el.getBoundingClientRect()
    el.style.transform = `translate(${from.left + from.width / 2 - (f.left + f.width / 2)}px,${from.top + from.height / 2 - (f.top + f.height / 2)}px) scale(${from.width / f.width})`
  }
  const close = () => { img.current!.style.transform = 'none'; toTile(); setOn(false); setTimeout(onClose, reduceMotion() ? 0 : 400) }
  const grow = () => {
    const el = img.current!
    el.style.transition = 'none'
    toTile()
    requestAnimationFrame(() => requestAnimationFrame(() => { el.style.transition = ''; el.style.transform = 'none'; setOn(true) }))
  }
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && close()
    document.addEventListener('keydown', esc)
    return () => document.removeEventListener('keydown', esc)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return <>
    <div className={'scrim lbs' + (on ? ' open' : '')} />
    <div className={'lb' + (on ? ' on' : '')} onClick={close}><img ref={img} src={src} alt="" onLoad={grow} /></div>
  </>
}

/** A set of photos that grows from what was tapped and swipes like a phone's photos: one photo a screen, arrows on a
 * computer, small photos along the bottom to jump. A venue's set has Ask, which opens its request. */
function Gallery({ title, photos, at, from, ask, onClose }: Gal & { onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null), track = useRef<HTMLDivElement>(null), thumbs = useRef<HTMLDivElement>(null)
  const [on, setOn] = useState(false)
  const [cur, setCur] = useState(at)
  const close = () => { setOn(false); setTimeout(onClose, 300) }
  const go = (i: number) => {
    const t = track.current!
    t.scrollTo({ left: Math.max(0, Math.min(photos.length - 1, i)) * t.clientWidth, behavior: reduceMotion() ? 'auto' : 'smooth' })
  }

  useLayoutEffect(() => {
    box.current!.style.setProperty('--ox', from.left + from.width / 2 + 'px')
    box.current!.style.setProperty('--oy', from.top + from.height / 2 + 'px')
    track.current!.scrollLeft = at * track.current!.clientWidth
    requestAnimationFrame(() => setOn(true))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    thumbs.current?.children[cur]?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: reduceMotion() ? 'auto' : 'smooth' })
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
      if (e.key === 'ArrowRight') go(cur + 1)
      if (e.key === 'ArrowLeft') go(cur - 1)
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cur])

  return <>
    <div className={'scrim dark' + (on ? ' open' : '')} onClick={close} />
    <div ref={box} className={'gal' + (on ? ' open' : '')} role="dialog" aria-modal="true" aria-label={title}>
      <div className="gbar">
        <h3>{title}</h3><span className="gn num">{cur + 1} / {photos.length}</span>
        {ask && <button className="ask" onClick={e => { ask(e); onClose() }}>Ask</button>}
        <button className="gx" aria-label="Close" onClick={close}>×</button>
      </div>
      <div className="gmid">
        <div className="gtrack" ref={track} onScroll={e => { const t = e.currentTarget, i = Math.round(t.scrollLeft / t.clientWidth); if (i !== cur) setCur(i) }}>
          {photos.map((p, i) => <figure key={p}><img src={`/website/${p}.webp`} alt="" loading={i === at ? 'eager' : 'lazy'} /></figure>)}
        </div>
        <button className="garr l" aria-label="Previous photo" disabled={cur === 0} onClick={() => go(cur - 1)}>←</button>
        <button className="garr r" aria-label="Next photo" disabled={cur === photos.length - 1} onClick={() => go(cur + 1)}>→</button>
      </div>
      <div className="thumbs" ref={thumbs}>
        {photos.map((p, i) => <button key={p} aria-label={`Photo ${i + 1}`} aria-current={i === cur} onClick={() => go(i)}><img src={`/website/${p}.webp`} alt="" loading="lazy" /></button>)}
      </div>
    </div>
  </>
}

function Copy({ text }: { text: string }) {
  const [done, setDone] = useState(false)
  return <button className={'copy' + (done ? ' done' : '')} onClick={async () => {
    try { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1600) } catch { /* the text stays on screen to copy by hand */ }
  }}>{done ? 'Copied' : 'Copy'}</button>
}

const REFUSED: Record<string, string> = {
  ROOM_UNAVAILABLE: 'Someone already has it for those dates. Pick other dates, or another room.',
  TOO_MANY_REQUESTS: 'You already have requests waiting. The desk will call you soon.',
  BAD_DATES: 'Those dates can no longer be booked. Pick dates from today on.',
  BAD_DETAILS: 'Check your name and number, then send again.',
  NEED_PAYMENT: 'Add the screenshot and the reference number, then send again.',
}

interface Way { k: 'gcash' | 'bank' | 'bank2'; label: string; name: string; number: string; method: 'GCash' | 'Bank transfer' }
// "Bank of the Philippine Islands (BPI)" is BPI on a button.
// "Land Bank of the Philippines (LB)" is Landbank: nobody calls it LB.
const shortBank = (n: string) => /land ?bank/i.test(n) ? 'Landbank' : n.match(/\(([^)]+)\)/)?.[1] || n

/** A row of choices with a white knob that slides to the one picked. */
function Seg<T extends string>({ items, value, onPick, label }: { items: { k: T; t: string; s?: string }[]; value: T; onPick: (k: T) => void; label: string }) {
  const box = useRef<HTMLDivElement>(null), knob = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const b = box.current?.querySelector<HTMLElement>('[aria-pressed="true"]'), k = knob.current
    if (b && k) { k.style.left = b.offsetLeft + 'px'; k.style.width = b.offsetWidth + 'px' }
  })
  return <div className="pseg" ref={box} role="group" aria-label={label}><span className="knob" ref={knob} />
    {items.map(i => <button key={i.k} type="button" aria-pressed={i.k === value} onClick={() => onPick(i.k)}>{i.t}{i.s && <small className="num">{i.s}</small>}</button>)}
  </div>
}

/**
 * **Keep your room** (Sebastian, 2026-11-26, the reserve-flow mock). Guests used the site only to check prices: it
 * took one room per request, every companion's name, and the money before anything. Now the guest lists the rooms
 * they want (one or several), how many are coming and roughly when they arrive, then either pays half now — the
 * room is theirs — or picks a day, up to a month from today and before the stay, to pay at the front desk; until
 * then someone else can take the room ("give an incentive to the guest that they should pay the downpayment").
 * Paying now is as before (2026-11-17): half or all, by GCash or a bank, the screenshot read for its reference
 * (`read-payment-shot`), typing over it always wins. A request still holds nothing: the desk books it.
 */
const ARRIVE = ['2 PM', '5 PM', 'Evening', 'Not sure']
const roomPhoto = (r: Room) => ROOM_PHOTOS.includes(r.room_number) ? `/website/room-${r.room_number}.webp` : undefined

function RequestSheet({ ask, checkIn, checkOut, rooms, venues, free, onClose }: {
  ask: Ask; checkIn: string; checkOut: string; rooms: Room[]; venues: Venue[]
  /** every room free on those dates, for "+ Add a room" */
  free: Room[]; onClose: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [stay, setStay] = useState<Room[]>(() => ask.venue ? [] : rooms.filter(r => (ask.rooms || [ask.id]).includes(r.id)))
  const [adding, setAdding] = useState(false)
  // How many are coming is asked here (Sebastian, 2026-11-23), up to what the rooms picked sleep.
  const most = stay.reduce((n, r) => n + r.capacity, 0) || 1
  const [people, setPeople] = useState(Math.min(2, most))
  const party = Math.min(people, most)
  const [arrive, setArrive] = useState('')
  const photo = ask.venue ? ask.photo : (stay[0] && roomPhoto(stay[0])) || ask.photo
  // The sheet's photo opens whole (Sebastian, 2026-11-17: "these should be able to view the full image").
  const [look, setLook] = useState<DOMRect | null>(null)
  const [breakfast, setBreakfast] = useState(false)
  const [errs, setErrs] = useState<{ room?: string; name?: string; phone?: string; shot?: string; ref?: string; day?: string; form?: string }>({})
  const [step, setStep] = useState<'you' | 'pay' | 'sent'>('you')
  const [later, setLater] = useState(false)
  const [half, setHalf] = useState(true)
  const [shot, setShot] = useState<{ path: string; url: string } | null>(null)
  const [reading, setReading] = useState<'' | 'reading' | 'done'>('')
  const [readOut, setReadOut] = useState<Record<string, unknown> | null>(null)
  const [refNo, setRefNo] = useState('')
  // Once the screenshot is read, the ways to pay, the account and the screenshot fold into one line: the guest
  // has paid, so only the reference is left to check (Sebastian, 2026-11-19). "Change" opens them again.
  const [folded, setFolded] = useState(false)
  const [bigQr, setBigQr] = useState(false)
  const upload = useRef<Promise<boolean> | null>(null)
  const latest = useRef('')
  const typed = useRef(false)
  const days = nightsOf(checkIn, checkOut)
  const unit = ask.venue ? 'day' : 'night'

  const priced = stay.map(r => ({
    r, nightly: getEffectiveNightlyPrice(r.base_price, r.promo_price),
    total: calculatePricing({ roomId: r.id, checkIn, checkOut, guestEmail: '', source: 'website', breakfastEnabled: breakfast, rooms, venues }).grandTotal,
  }))
  const total = ask.venue
    ? calculatePricing({ venueId: ask.id, eventAddons: { venue_type: ask.kind }, checkIn, checkOut, guestEmail: '', source: 'website', rooms, venues }).grandTotal
    : priced.reduce((s, p) => s + p.total, 0)
  const nightsOnly = priced.reduce((s, p) => s + p.nightly * days, 0)
  const bfPrices = [...new Set(stay.map(r => r.breakfast_price).filter(Boolean))] as number[]
  const deposit = Math.round(total / 2)
  const amount = half ? deposit : total
  const others = free.filter(r => !stay.some(s => s.id === r.id)).sort((a, b) => a.room_number - b.room_number)
  const what = ask.venue ? ask.title : stay.map(r => 'Room ' + r.room_number).join(' + ')
  const thing = ask.venue ? 'day' : stay.length > 1 ? 'rooms' : 'room'

  // The days the guest can come by to pay: today up to a month from today, and before the stay begins.
  const today = dateToString(new Date())
  const lastDay = [addDays(today, 30), addDays(checkIn, -1)].sort()[0]
  const visitDays = useMemo(() => {
    const out: string[] = []
    for (let d = today; d <= lastDay; d = addDays(d, 1)) out.push(d)
    return out
  }, [today, lastDay])
  const [payOn, setPayOn] = useState(visitDays[Math.min(1, visitDays.length - 1)] || '')

  const pay = getPaymentAccounts()
  const ways = ([
    pay.gcashNumber && { k: 'gcash', label: 'GCash', name: pay.gcashName, number: pay.gcashNumber, method: 'GCash' },
    pay.bankAccountNumber && { k: 'bank', label: shortBank(pay.bankName), name: pay.bankAccountName, number: pay.bankAccountNumber, method: 'Bank transfer' },
    pay.bank2AccountNumber && { k: 'bank2', label: shortBank(pay.bank2Name), name: pay.bank2AccountName, number: pay.bank2AccountNumber, method: 'Bank transfer' },
  ].filter(Boolean)) as Way[]
  const [wayK, setWayK] = useState<Way['k']>(ways[0]?.k || 'gcash')
  const way = ways.find(w => w.k === wayK) || ways[0]

  const close = () => { setOpen(false); setTimeout(onClose, 300) }

  // The sheet grows from what was tapped.
  useLayoutEffect(() => {
    const el = ref.current!, from = ask.from
    const left = innerWidth - 16 - el.offsetWidth, top = innerHeight - 16 - el.offsetHeight
    el.style.setProperty('--ox', from.left + from.width / 2 - left + 'px')
    el.style.setProperty('--oy', from.top + from.height / 2 - top + 'px')
    requestAnimationFrame(() => setOpen(true))
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && !document.querySelector('.lb') && close() // Escape on the open photo closes only the photo
    document.addEventListener('keydown', esc)
    return () => document.removeEventListener('keydown', esc)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => { ref.current?.scrollTo({ top: 0 }) }, [step])

  const toPay = (e: React.FormEvent) => {
    e.preventDefault()
    const next = {
      room: ask.venue || stay.length ? undefined : 'Add the room you want.',
      name: name.trim() ? undefined : 'Write your name so the desk knows who to look for.',
      phone: phone.replace(/\D/g, '').length >= 10 ? undefined : 'Write a number we can call, like 0917 482 3361.',
    }
    setErrs(next)
    if (!next.room && !next.name && !next.phone) setStep('pay')
  }

  // The screenshot goes up the moment it is picked, and is read for its reference behind it.
  const addShot = (file: File | undefined) => {
    if (!file) return
    if (!/^image\/(jpeg|png|webp|heic|heif)$/.test(file.type)) { setErrs({ shot: 'Add a picture of the receipt, like a screenshot.' }); return }
    if (file.size > 6 * 1024 * 1024) { setErrs({ shot: 'That picture is too big. Take a screenshot of the receipt instead.' }); return }
    const path = crypto.randomUUID() + '.' + file.type.split('/')[1].replace('jpeg', 'jpg')
    latest.current = path
    setShot({ path, url: URL.createObjectURL(file) })
    setErrs({}); setReadOut(null)
    setReading(typed.current && refNo ? '' : 'reading')
    upload.current = (async () => {
      const { error } = await supabase.storage.from('payment-shots').upload(path, file, { contentType: file.type })
      if (error) { if (latest.current === path) setReading(''); return false }
      try {
        // On live the read once never answered and the box sat on "Reading…" (2026-11-19): after 15 seconds (a cold start once took 10) the
        // guest just types it.
        const { data } = await Promise.race([
          supabase.functions.invoke('read-payment-shot', { body: { path } }),
          new Promise<{ data: null }>(res => setTimeout(() => res({ data: null }), 15_000)),
        ])
        if (latest.current === path) {
          setReadOut(data && typeof data === 'object' ? data : null)
          const got = typeof data?.reference === 'string' ? data.reference : ''
          if (got && !typed.current) { setRefNo(got); setReading('done'); setFolded(true) } else setReading('')
        }
      } catch { if (latest.current === path) setReading('') }
      return true
    })()
  }

  const send = async (e: React.FormEvent) => {
    e.preventDefault()
    const paying = !later
    const next = paying ? {
      shot: shot ? undefined : `Add the screenshot of the ${way?.label || 'payment'} receipt.`,
      ref: refNo.replace(/\D/g, '').length >= 6 ? undefined : 'Write the reference number on your receipt.',
    } : { day: payOn ? undefined : 'Pick the day you can come by.' }
    setErrs(next)
    if (Object.values(next).some(Boolean) || (paying && (!way || !shot))) return
    // Shown at once and taken back if the database refuses (the app's rule: buttons never wait).
    setStep('sent')
    const back = (form: string, field?: 'shot') => { setStep('pay'); setErrs(field ? { shot: form } : { form }) }
    if (paying && !(await upload.current)) return back('The screenshot did not go through. Add it again.', 'shot')
    const note = ask.venue ? (ask.kind ? `Wants ${ask.title}` : null) : breakfast ? 'Wants breakfast' : null
    const { data, error } = await supabase.rpc('request_booking', {
      p_source: 'website', p_room_id: ask.venue ? ask.id : stay[0].id, p_more_rooms: stay.slice(1).map(r => r.id),
      p_check_in: checkIn, p_check_out: checkOut,
      p_guest_name: name.trim(), p_phone: phone.trim(), p_guests: ask.venue ? null : party, p_note: note,
      p_quoted_total: total, p_language: 'en', p_arrival: ask.venue || arrive === 'Not sure' ? null : arrive || null,
      ...(paying
        ? { p_pay_amount: amount, p_pay_method: way!.method, p_pay_account: way!.k, p_pay_reference: refNo.trim(), p_pay_shot: shot!.path, p_pay_read: readOut }
        : { p_pay_on: payOn }),
    })
    if (error) {
      const code = Object.keys(REFUSED).find(k => error.message?.includes(k))
      back(code === 'NEED_PAYMENT' && !paying ? 'Pick a day from today, before your stay.' : code ? REFUSED[code] : `It didn't go through. Check your connection and try again, or call ${PHONE}.`)
    } else location.assign('?r=' + data) // the guest's own page, which they can keep (Sebastian, 2026-11-19)
  }

  const steps = () => {
    const n = step === 'you' ? 1 : step === 'pay' ? 2 : 3
    const c = (i: number) => n > i ? 'ok' : n === i ? 'on' : ''
    return <div className="psteps" aria-hidden="true"><i className={c(1)}>{n > 1 ? '✓' : 1}</i>You<hr /><i className={c(2)}>{n > 2 ? '✓' : 2}</i>Pay<hr /><i className={c(3)}>3</i>Done</div>
  }

  const payNow = way && <>
    <Seg label="How much" value={half ? 'half' : 'all'} onPick={k => setHalf(k === 'half')}
      items={[{ k: 'half', t: 'Half', s: pesoWhole(deposit) }, { k: 'all', t: 'All', s: pesoWhole(total) }]} />
    {folded && shot ? <div className="paid"><img src={shot.url} alt="" /><div><b>Sent by {way.label}</b><span className="num">{pesoWhole(amount)}</span></div>
      <button type="button" onClick={() => setFolded(false)}>Change</button></div> : <>
    <div><div className="lab">Send it by</div>
      <Seg label="Send it by" value={way.k} onPick={setWayK} items={ways.map(w => ({ k: w.k, t: w.label }))} /></div>
    {way.k === 'gcash'
      // The hotel's GCash QR, redrawn from the card at the desk (Sebastian, 2026-11-21, the mock's "A · Beside").
      // A guest paying on this same phone can't scan its own screen, so Save QR hands GCash's "Upload QR" the
      // image; tapping the code opens it big for a second phone. The image is for the account in the settings
      // on that day: a new GCash account needs a new gcash-qr.png / .svg.
      ? <div className="acct qr" key={way.k}>
          <button type="button" className="qrb" onClick={() => setBigQr(true)} aria-label="Show the GCash QR code big"><img src="/website/gcash-qr.svg" alt="" /></button>
          <div className="who"><span>{way.name}</span><b className="num">{way.number}</b><span className="num">Send exactly {pesoWhole(amount)}</span>
            <div className="acts"><Copy text={way.number.replace(/\D/g, '')} /><a className="copy" href="/website/gcash-qr.png" download="Daweez GCash QR.png">Save QR</a></div></div>
        </div>
      : <div className="acct" key={way.k}><div><span>{way.name}</span><b className="num">{way.number}</b><span className="num">Send exactly {pesoWhole(amount)}</span></div><Copy text={way.number.replace(/\D/g, '')} /></div>}
    {bigQr && <div className="bigqr" onClick={() => setBigQr(false)}>
      <div className="card" onClick={e => e.stopPropagation()}><img src="/website/gcash-qr.svg" alt="The hotel's GCash QR code" />
        <b>{way.name}</b><span className="num">Send exactly {pesoWhole(amount)}</span>
        <div className="acts"><a className="copy" href="/website/gcash-qr.png" download="Daweez GCash QR.png">Save QR</a><button type="button" className="copy" onClick={() => setBigQr(false)}>Close</button></div></div>
    </div>}
    <div className="f">
      <label className={'drop' + (shot ? ' has' : '')}>
        <input type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" onChange={e => addShot(e.target.files?.[0])} />
        {shot ? <><img src={shot.url} alt="" /><div><b>Screenshot added</b><span>Tap to change it</span></div></>
          : <><div className="ic" aria-hidden="true">⤒</div><div><b>Add the screenshot</b><span>The {way.label} receipt, after you send</span></div></>}
      </label>
      {errs.shot && <span className="err">{errs.shot}</span>}
    </div></>}
    <div className="f"><label htmlFor="dw-rf">Reference no.{reading === 'done' && <span className="readtag">✓ Read from your screenshot</span>}</label>
      <input id="dw-rf" className={'num' + (reading === 'reading' ? ' reading' : '')} inputMode="numeric"
        placeholder={reading === 'reading' ? 'Reading your screenshot…' : 'e.g. 9012 345 678 901'} value={refNo}
        onChange={e => { typed.current = true; setReading(''); setRefNo(e.target.value) }} />
      {errs.ref && <span className="err">{errs.ref}</span>}</div>
  </>

  return <>
    <div className={'scrim' + (open ? ' open' : '')} onClick={close} />
    <div ref={ref} className={'sheet' + (open ? ' open' : '')} role="dialog" aria-modal="true" aria-labelledby="dw-sheet">
      <div className="sph">
        {photo ? <button className="see" aria-label="See the whole photo" onClick={e => setLook(e.currentTarget.getBoundingClientRect())}><img key={photo} src={photo} alt="" /></button> : <div className="no" />}
        <button className="x" aria-label="Close" onClick={close}>×</button>
      </div>
      {step === 'you' && <div className="sbody">
        {steps()}
        <h3 id="dw-sheet">{ask.venue ? ask.title : 'Your stay'}</h3>
        <p className="when num">{longDay(checkIn)} to {longDay(checkOut)} · {days} {unit}{days > 1 ? 's' : ''}</p>
        <form className="form" noValidate onSubmit={toPay}>
          {!ask.venue && <div className="f"><div className="stay">
            {priced.map(({ r, nightly }) => <div className="r" key={r.id}>
              {roomPhoto(r) ? <img src={roomPhoto(r)} alt="" /> : <span className="ph" />}
              <div><b>Room {r.room_number}</b><span className="num">{r.name} · {pesoWhole(nightly)}</span></div>
              {stay.length > 1 && <button type="button" className="rm" aria-label={`Take Room ${r.room_number} off`} onClick={() => setStay(s => s.filter(x => x.id !== r.id))}>×</button>}
            </div>)}
            {others.length > 0 && <>
              <button type="button" className="add" aria-expanded={adding} onClick={() => setAdding(a => !a)}>{adding ? 'Close' : stay.length ? '+ Add a room' : '+ Pick a room'}</button>
              <div className={'pick' + (adding ? ' open' : '')}><div><div className="rchips">
                {others.map(r => <button type="button" key={r.id} tabIndex={adding ? 0 : -1}
                  onClick={() => { setStay(s => [...s, r]); setAdding(false); setErrs(e => ({ ...e, room: undefined })) }}>
                  Room {r.room_number} <small className="num">{pesoWhole(getEffectiveNightlyPrice(r.base_price, r.promo_price))}</small></button>)}
              </div></div></div></>}
          </div>{errs.room && <span className="err">{errs.room}</span>}</div>}
          {!ask.venue && <div className="count"><span>Guests</span><div className="step">
            <button type="button" aria-label="One fewer" aria-disabled={party <= 1} onClick={() => party > 1 && setPeople(party - 1)}>−</button>
            <b key={party} className="num">{party}</b>
            <button type="button" aria-label="One more" aria-disabled={party >= most} onClick={() => party < most && setPeople(party + 1)}>+</button></div></div>}
          <div className="f"><label htmlFor="dw-nm">Your name</label><input id="dw-nm" placeholder="e.g. Maria Santos" autoComplete="name" value={name} onChange={e => setName(e.target.value)} />{errs.name && <span className="err">{errs.name}</span>}</div>
          <div className="f"><label htmlFor="dw-ph">Mobile number</label><input id="dw-ph" inputMode="tel" placeholder="e.g. 0917 482 3361" autoComplete="tel" value={phone} onChange={e => setPhone(e.target.value)} />{errs.phone && <span className="err">{errs.phone}</span>}</div>
          {!ask.venue && <div className="f"><div className="lab">Arriving around</div><div className="rchips">
            {ARRIVE.map(t => <button type="button" key={t} aria-pressed={arrive === t} onClick={() => setArrive(a => a === t ? '' : t)}>{t}</button>)}
          </div></div>}
          {bfPrices.length > 0 && <div className="switch"><span>Breakfast {bfPrices.length === 1 && <span className="num faint">{pesoWhole(bfPrices[0])} a room</span>}</span>
            <button type="button" aria-pressed={breakfast} aria-label="Breakfast" onClick={() => setBreakfast(b => !b)} /></div>}
          <div className="sum num">
            {ask.venue
              ? <div><span>{pesoWhole(ask.price)} × {days} {unit}{days > 1 ? 's' : ''}</span><span>{pesoWhole(ask.price * days)}</span></div>
              : priced.map(({ r, nightly }) => <div key={r.id}><span>Room {r.room_number}{days > 1 ? ` × ${days} nights` : ''}</span><span>{pesoWhole(nightly * days)}</span></div>)}
            {!ask.venue && total > nightsOnly && <div><span>Breakfast</span><span>{pesoWhole(total - nightsOnly)}</span></div>}
            <div className="tot"><span>Total</span><Count value={total} /></div>
          </div>
          <button className="send" type="submit">Next</button>
        </form>
      </div>}
      {step === 'pay' && <div className="sbody">
        {steps()}
        <h3 id="dw-sheet">Keep your {thing}</h3>
        <p className="when num">{what} · {pesoWhole(total)}</p>
        <form className="form" noValidate onSubmit={send}>
          <button type="button" className={'opt' + (later ? '' : ' on')} aria-pressed={!later} onClick={() => { setLater(false); setErrs({}) }}>
            <i /><div><b>Pay half now <span className="num">{pesoWhole(deposit)}</span></b><span className="sure">✓ The {thing} {stay.length > 1 ? 'are' : 'is'} yours</span></div></button>
          {visitDays.length > 0 && <button type="button" className={'opt' + (later ? ' on' : '')} aria-pressed={later} onClick={() => { setLater(true); setErrs({}) }}>
            <i /><div><b>Pay at the hotel</b><span className="risk">Until it's paid, someone else can take the {thing}</span></div></button>}
          {later
            ? <div className="grow" key="later">
                <div className="f"><div className="lab">When can you come by?</div>
                  <div className="vdays">{visitDays.map((d, k) => {
                    const t = parseDay(d)
                    return <button type="button" key={d} aria-pressed={payOn === d} onClick={() => { setPayOn(d); setErrs({}) }}>
                      <small>{k ? t.toLocaleDateString('en-PH', { weekday: 'short' }) : 'Today'}</small><b className="num">{t.getDate()}</b><small>{t.toLocaleDateString('en-PH', { month: 'short' })}</small></button>
                  })}</div>
                  <span className="faint small">Up to a month from today, and before your stay.</span>
                  {errs.day && <span className="err">{errs.day}</span>}</div>
                {payOn && <div className="hold" key={payOn}><span className="faint">Pay the half at the front desk</span><b className="num">{pesoWhole(deposit)} on {longDay(payOn)}</b><span className="faint">We'll text you to confirm.</span></div>}
              </div>
            : <div className="grow" key="now">{payNow}</div>}
          {errs.form && <p className="err">{errs.form}</p>}
          <button className="send" type="submit">Send request</button>
          <button className="back" type="button" onClick={() => { setErrs({}); setStep('you') }}>Back</button>
        </form>
      </div>}
      {step === 'sent' && <div className="sbody done-box">
        {steps()}
        <svg className="tick" viewBox="0 0 72 72"><circle cx="36" cy="36" r="36" /><path d="M22 37l10 10 19-21" /></svg>
        <h3>{later ? 'Request sent' : 'Payment sent'}</h3>
      </div>}
    </div>
    {look && photo && <Lightbox src={photo} from={look} onClose={() => setLook(null)} />}
  </>
}
