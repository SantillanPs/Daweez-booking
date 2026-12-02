import React from 'react'
import { Ban, Coffee, FilePlus, House, LogIn, LogOut, MoreHorizontal, Plus, WifiOff, X } from 'lucide-react'
import { Booking, PartnerDeal, Room, Venue } from '../../types/booking'
import { AskCup } from './BreakfastParts'
import { isBilledToAgency } from '../../utils/bookingMoney'
import { getEffectiveNightlyPrice } from '../../utils/promoMode'
import { dueToday, getBookingStyle, roomDisplayName } from './bookingStyles'
import { dateToString, parseDay } from '../../utils/helpers'
import { TimelineCell } from './TimelineCell'
import { asBill } from '../../utils/bookingGroup'
import { stayStage } from '../../utils/stayStage'
import { leaveDay } from '../../utils/doorTimes'
import { TimelineDayInfo } from './timelineDays'
import { useDashboardData } from '../DashboardContext'
import { PriceBox } from '../PriceBox'
import { showToast } from '../../utils/toast'
import { venueHoursOf } from '../../utils/venueHours'
import { ChannelAlert } from '../../utils/channelStay'
import { ChannelMark } from './ChannelMark'
import { BookingRequest, unitsOf } from '../../utils/bookingRequests'
import { RequestMark } from './RequestBell'
import { getRateConfig, saveRateConfig } from '../../utils/rateConfig'
import { useConnection } from '../../utils/connection'
import { EXCLUSIVE_ID, GROUNDS, exclusiveCovers, underRoof } from '../../utils/availability'
import { bookingHalves } from '../../utils/halfDays'
import { ExclusiveRoof } from './ExclusiveRoof'
import { NewTag } from '../NewMark'
import { markSeen } from '../../utils/newMarks'

export type { TimelineDayInfo }

/** The three hours a room can be sold for from the action bar. 22 hours is NOT here on
 *  purpose: it is the room's own price, i.e. an ordinary overnight stay, which the desk
 *  books from a date range. */
const SHORT_STAY_HOURS = [3, 6, 12]

interface TimelineGridProps {
  rooms: Room[]
  venues: Venue[]
  daysList: TimelineDayInfo[]
  /** Who fills each half of each day, per unit id — see `timelineHalves`. */
  halves: Record<string, (Booking | null)[]>
  /** The saved agencies — a stay billed to one wears its name on the calendar. */
  partnerDeals: PartnerDeal[]
  /** One picked day: `half` is the half a short stay takes (0 the morning, 1 the afternoon),
   *  `open` which of that morning, that afternoon and the next morning are free. */
  timelineSelection: { roomId?: string; venueId?: string; checkIn: Date; half: 0 | 1; open: [boolean, boolean, boolean] } | null
  groupSelection?: Record<string, { checkIn: Date; checkOut: Date; type: 'room' | 'venue' }> | null
  handleCellClick: (id: string, type: 'room' | 'venue', date: Date, half?: 0 | 1) => void
  setSelectedExtendBooking: (booking: Booking) => void
  setExtendCheckoutDate: (date: string) => void
  setExtendError: (err: string) => void
  /**
   * The booking actions live HERE, not in the toolbar (the owner's design): they
   * appear pinned to the cell that was picked, once dates are chosen. One day offers
   * the short-stay hours, a block and an old-booking log; a range offers a normal
   * booking, the same block and the same log. There is no Corporate button any more
   * (the owner, 2026-09): the agency is a quiet mark inside the booking form itself.
   */
  onNewBooking: () => void
  /** Blocks the picked dates — opens the small pane that asks only why. */
  onBlockDates: () => void
  /** Logs an old paper booking for the picked dates. */
  onLogOldBooking: () => void
  /** A single picked day: the hours the desk tapped on the bar (3, 6 or 12). */
  onNewShortStay: (hours: number) => void
  /** Clears whatever is picked — a single day AND a finished range. */
  onClearSelection: () => void
  /** Moves a single pick to the morning or the afternoon of its day. */
  onPickHalf: (half: 0 | 1) => void
  /** The guest to ask about breakfast this morning, per room id — only the rooms that have
   *  breakfast today and have not been asked yet. */
  breakfastToAsk?: Record<string, Booking>
  /** Opens the breakfast picker for that guest. */
  onBreakfast?: (booking: Booking) => void
  /** The guest whose breakfast the kitchen has cooked and the desk has not yet brought, per room id. */
  breakfastReady?: Record<string, Booking>
  /** Short stays whose time has run out, by booking id — their pills ask for the check-out. */
  timeUp?: Record<string, boolean>
  /** The desk has brought that breakfast to the room. */
  onBreakfastServed?: (booking: Booking) => void
  /** What the calendar links are asking the desk: a stay sold twice gets a lane under its room,
   *  and a stay gone from the site says so on its pill. */
  channelAlerts?: ChannelAlert[]
  onSoldTwice?: (alert: ChannelAlert) => void
  /** Guests asking for a room: each is a dashed gold pill on its free days. */
  requests?: BookingRequest[]
  onRequest?: (r: BookingRequest) => void
}

// One room's row and one day's column, in one place: the header, the rows and the cells
// must agree on them, and the action bar measures the day column off the page.
// Narrower on a phone, where the room column was taking half the screen.
const UNIT_COL = 'w-[136px] min-w-[136px] sm:w-[184px] sm:min-w-[184px]'
// A day is two columns — its morning and its afternoon — each half as wide as the day, so
// a stay can begin at the middle of one day and end at the middle of another.
const HALF_COL = 'w-[52px] min-w-[52px]'
const UNIT_CELL_BASE = 'sticky left-0 z-20 border-r border-b border-soft pr-3.5 h-12 transition-colors group-hover:bg-gold-100 ' + UNIT_COL
const UNIT_CELL = UNIT_CELL_BASE + ' bg-card pl-3.5'
// **A room with a guest in it wears a bar down its left edge** — green since 2026-10-09,
// when the checked-in pill turned green; it was gold (Sebastian, 2026-10-08:
// the staff could not tell from the room column which rooms were occupied). The bar takes
// the place of 5px of the padding, so the room numbers stay in one line down the column.
const UNIT_CELL_OCCUPIED = UNIT_CELL_BASE + ' bg-paper-50 pl-[9px] border-l-[5px] border-l-emerald-600'

/** Which day's arrivals or departures are lit up on the grid. */
type Spot = { k: 'arrive' | 'leave'; iso: string }

function DayCount({ n, title, className, on, onTap, children }: { n: number; title: string; className: string; on: boolean; onTap: () => void; children: React.ReactNode }) {
  // The number rolls in when it changes — a check-in takes one off — never on first draw.
  const [first] = React.useState(n)
  if (n === 0) return <span className={'flex h-5 ' + className} />
  // A tap lights up the stays it counts (the arrive/leave mock, design A, Sebastian,
  // 2026-10-17: "click on this and immediately find which reservation it's referring to").
  return (
    <button type="button" data-daycount title={n + ' ' + title} aria-pressed={on} onClick={onTap}
      className={'flex h-5 items-center justify-center gap-0.5 cursor-pointer transition-[background-color,color,transform] duration-200 active:scale-90 hover:bg-gold-100 ' + className}>
      {children}<span key={n} className={n !== first ? 'fd-roll' : ''}>{n}</span>
    </button>
  )
}

type BarAnchor = { unitId: string; iso: string; outIso: string }

/**
 * The action bar, in a component of its own: placing it reads its own width back after it
 * is drawn, and while it lived in the grid every one of those reads redrew all ~400 cells
 * again — four times a click, which the desk felt as a delay on every tap (Sebastian,
 * 2026-10-16: "when I click on a cell in the calendar there's a short delay").
 */
function SelectionBar({ scrollRef, barAnchor, timelineSelection, groupSelection, selectionName, rooms, venues, barRoom, onNewBooking, onBlockDates, onLogOldBooking, onNewShortStay, onClearSelection, onPickHalf }: {
  scrollRef: React.RefObject<HTMLDivElement | null>
  barAnchor: BarAnchor | null
  timelineSelection: TimelineGridProps['timelineSelection']
  groupSelection: TimelineGridProps['groupSelection']
  selectionName: string
  rooms: Room[]
  venues: Venue[]
  barRoom: Room | null
  /** What is booked under the Exclusive being picked. */
} & Pick<TimelineGridProps, 'onNewBooking' | 'onBlockDates' | 'onLogOldBooking' | 'onNewShortStay' | 'onClearSelection' | 'onPickHalf'>) {
  // Where the bar goes: the middle of the picked dates, its row, how wide it is, and how far
  // left and right it may reach. The width is the bar's own, read back once it is on screen.
  const [barPos, setBarPos] = React.useState<{ center: number; top: number; width: number; minLeft: number; maxRight: number } | null>(null)
  const barRef = React.useRef<HTMLDivElement>(null)
  // The hours whose price is being typed in the bar (a room not yet sold for them), and for
  // which pick — picking another day or room puts the chip back.
  const [pricing, setPricing] = React.useState<{ h: number; pick: string } | null>(null)
  const pick = barAnchor ? barAnchor.unitId + barAnchor.iso : ''
  // Block and Log old booking wait behind the bar's ⋯ (the "Short stay" mock, option A, 2026-12-02:
  // "make this a bit less cluttered"). It shuts on a tap anywhere else, and on another pick.
  const [moreFor, setMoreFor] = React.useState<string | null>(null)
  const moreOpen = moreFor === pick
  const setMoreOpen = (open: boolean) => setMoreFor(open ? pick : null)
  React.useEffect(() => {
    if (!moreOpen) return
    const shut = (e: PointerEvent) => { if (!barRef.current?.contains(e.target as Node)) setMoreFor(null) }
    document.addEventListener('pointerdown', shut)
    return () => document.removeEventListener('pointerdown', shut)
  }, [moreOpen])
  const { updateRoomHourPrices } = useDashboardData()
  const placeBar = React.useCallback(() => {
    const scroller = scrollRef.current
    if (!barAnchor || !scroller) { setBarPos(null); return }
    const cellAt = (iso: string) => scroller.querySelector('[data-unit="' + barAnchor.unitId + '"][data-day="' + iso + '"]') as HTMLTableCellElement | null
    const cell = cellAt(barAnchor.iso)
    if (!cell) { setBarPos(null); return }
    const outCell = barAnchor.outIso ? cellAt(barAnchor.outIso) : null
    // ABOVE the picked row, by one bar height plus a small gap: on the row it covered
    // the very dates the desk had just chosen (the owner's catch), and flush against
    // the row above still read as touching it, so it clears both.
    // **Always above, never below** (Sebastian, 2026-10-06). It used to drop below the
    // row for the first rooms, where the sticky day header is what lies above, and then
    // sat on top of the very rooms the desk was about to pick the next day from. Now it
    // goes over the header there instead (it is drawn above it), kept inside the grid's
    // top edge so it is never cut off.
    // The bar and its gap add up to ONE ROW (48px), so above the pick it lies inside
    // the row over it and covers no more of the grid than that.
    const BAR_HEIGHT = 42
    const GAP = 6
    const above = Math.max(0, cell.offsetTop - BAR_HEIGHT - GAP)
    // **Centred on the picked dates** (Sebastian, 2026-10-06). It began two day columns to
    // the left of the first pick; it now sits in the middle of the stay, which runs from
    // the afternoon of the first day to the morning of the last — the span that is
    // highlighted (a day that is still whole is `colSpan` 2, and only its half belongs to
    // the stay). While only the first day is picked, it is centred on that day's mark.
    const startX = cell.offsetLeft + (cell.colSpan > 1 ? cell.offsetWidth / 2 : 0)
    const endX = outCell
      ? outCell.offsetLeft + (outCell.colSpan > 1 ? outCell.offsetWidth / 2 : outCell.offsetWidth)
      : cell.offsetLeft + cell.offsetWidth
    // It may not slide left over the sticky room names, nor off the right end of the grid.
    const dayHeaders = scroller.querySelectorAll('th[data-day]') as NodeListOf<HTMLElement>
    const minLeft = dayHeaders.length > 0 ? dayHeaders[0].offsetLeft : 0
    const table = scroller.querySelector('table') as HTMLElement | null
    const next = {
      center: Math.round((startX + endX) / 2),
      top: above,
      width: barRef.current?.offsetWidth ?? 0,
      minLeft,
      maxRight: table ? table.offsetWidth : scroller.scrollWidth,
    }
    setBarPos(prev => (prev && prev.center === next.center && prev.top === next.top && prev.width === next.width && prev.minLeft === next.minLeft && prev.maxRight === next.maxRight ? prev : next))
  }, [barAnchor])
  // After every render, before the screen is painted: the bar's own width is only known
  // once it is on screen, and it changes when it goes from one day to a range. Nothing
  // is set when nothing moved, so this settles at once.
  React.useLayoutEffect(() => { placeBar() })
  // The bar glides to a new pick, but only once it has arrived: its first width is
  // measured after it is on screen, and gliding that correction looked like a slide-in.
  const shown = barPos !== null
  React.useEffect(() => {
    if (!shown) return
    const id = requestAnimationFrame(() => barRef.current?.setAttribute('data-glide', ''))
    return () => cancelAnimationFrame(id)
  }, [shown])
  React.useEffect(() => {
    const scroller = scrollRef.current
    if (!scroller) return
    scroller.addEventListener('scroll', placeBar)
    window.addEventListener('resize', placeBar)
    return () => { scroller.removeEventListener('scroll', placeBar); window.removeEventListener('resize', placeBar) }
  }, [placeBar])

  if (!barAnchor || !barPos) return null
  const ranges = groupSelection ? Object.entries(groupSelection) : []
  const hasRange = ranges.length > 0
  const first = hasRange ? ranges[0][1] : null
  const from = first ? first.checkIn : timelineSelection?.checkIn
  const to = first ? first.checkOut : null
  const nights = from && to ? Math.max(1, Math.round((to.getTime() - from.getTime()) / 86400000)) : 0
  const fmt = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
  // A finished range has no single picked cell, so its name comes from the range.
  const rangeUnit = ranges.length === 1 ? ranges[0][0] : ''
  const barName = selectionName || (ranges.length > 1
    ? ranges.length + ' units'
    : rangeUnit
      ? (rooms.find(r => r.id === rangeUnit) ? roomDisplayName(rooms.find(r => r.id === rangeUnit)) : venues.find(v => v.id === rangeUnit)?.name || '')
      : '')
  // ONE DAY's short-stay hours: a room's 3h · 6h · 12h, or the Gazebo's and Garden's own
  // (Sebastian, 2026-10-20: the Gazebo is 6 hours or 4 hours w/ aircon, the Garden 6 hours).
  const barVenue = !barRoom && !hasRange && timelineSelection?.venueId ? venues.find(v => v.id === timelineSelection.venueId) : undefined
  const chips: { h: number; label: string; price: number; unitName: string; save: (p: number) => Promise<void> }[] = barRoom
    ? SHORT_STAY_HOURS.map(h => {
        const now = (n?: number | null) => Number(n || 0)
        return {
          h, label: h + 'h', unitName: roomDisplayName(barRoom),
          price: now(h === 3 ? barRoom.hour3_price : h === 6 ? barRoom.hour6_price : barRoom.hour12_price),
          save: (p: number) => updateRoomHourPrices?.(barRoom.id,
            h === 3 ? p : now(barRoom.hour3_price), h === 6 ? p : now(barRoom.hour6_price), h === 12 ? p : now(barRoom.hour12_price)) ?? Promise.resolve(),
        }
      })
    : venueHoursOf(barVenue, getRateConfig()).map(o => ({
        h: o.hours, label: o.hours + 'h' + (o.aircon ? ' w/ aircon' : ''), price: o.price, unitName: barVenue?.name || '',
        save: (p: number) => saveRateConfig({ ...getRateConfig(), [o.key]: p }),
      }))
  // A single pick: 12 hours need the half after it free too, and a night (or a block) its
  // afternoon and the next morning.
  const single = !hasRange ? timelineSelection : null
  const fitsTwo = !single || (single.half ? single.open[2] : single.open[1])
  const overnight = !single || (single.open[1] && single.open[2])
  // Centred on the dates, kept between the room names and the end of the grid.
  const left = Math.min(
    Math.max(barPos.center - barPos.width / 2, barPos.minLeft),
    Math.max(barPos.minLeft, barPos.maxRight - barPos.width),
  )
  return (
    <div ref={barRef} style={{ '--bar-left': left + 'px', '--bar-top': barPos.top + 'px' } as React.CSSProperties}
      className="absolute z-40 w-max [left:var(--bar-left)] [top:var(--bar-top)] data-[glide]:transition-[left,top] duration-[450ms] ease-[cubic-bezier(0.3,1.25,0.4,1)] motion-reduce:transition-none bg-card border border-gold-400 rounded-full pl-4 pr-1.5 py-1.5 shadow-softLg flex items-center gap-2 text-[13px] font-semibold text-main fd-bar">
      {/* `w-max`: the bar is always as wide as what is in it. Left to the browser, an
          absolute box sitting far to the right of the visible grid is squeezed to
          the little room that is left, and the buttons ended up ON the dates
          (Sebastian, 2026-10-06). */}
      <span className="flex min-w-0 items-baseline gap-1" title={barName}>
        <span className="truncate max-w-[170px] font-display font-bold text-brand-text">{barName}</span>
        <span className="shrink-0 text-muted">· {from ? fmt(from) : ''}{to && nights > 0 ? ' → ' + fmt(to) : ''}</span>
      </span>
      {/* How many nights, popping to its new figure as the pick grows (the booking
          moments mock, 2026-10-16). */}
      {hasRange && nights > 0 && (
        <span key={nights} className="bp-up shrink-0 h-5 px-2 rounded-full bg-ink-900 text-white text-[12px] font-bold leading-5 tabular-nums">
          {nights} {nights === 1 ? 'night' : 'nights'}
        </span>
      )}

      {/* A single day is HALF a day for a short stay (the free-half mock, 2026-10-25). Both
          halves are written, the picked one filled, and the fill slides to the other on a tap
          (the "Short stay" mock, option A, 2026-12-02: the one black word read as a label, and
          even Sebastian never knew it was a button). A half that is taken is struck through.
          Only where there are hours to sell: the half means nothing to a night. */}
      {single && chips.length > 0 && (
        <span role="group" aria-label="Which half of the day" className="relative shrink-0 grid grid-cols-2 p-[3px] rounded-full bg-softbg">
          <span aria-hidden="true" className={'absolute top-[3px] bottom-[3px] left-[3px] w-[calc(50%-3px)] rounded-full bg-ink-900 transition-transform duration-300 ease-[cubic-bezier(0.3,1.25,0.4,1)] motion-reduce:transition-none ' + (single.half ? 'translate-x-full' : 'translate-x-0')} />
          {([0, 1] as const).map(h => (
            <button key={h} type="button" disabled={!single.open[h]} aria-pressed={single.half === h}
              onClick={() => { markSeen('short-stay-halves'); onPickHalf(h) }}
              className={'relative h-6 px-2.5 rounded-full text-[12px] font-bold transition-colors duration-200 disabled:line-through disabled:opacity-50 enabled:cursor-pointer ' +
                (single.half === h ? 'text-white' : 'text-muted enabled:hover:text-main')}>
              {h ? 'Afternoon' : 'Morning'}
            </button>
          ))}
          <NewTag id="short-stay-halves" />
        </span>
      )}

      {hasRange ? (
        <>
          <button type="button" onClick={onNewBooking}
            className="shrink-0 inline-flex items-center gap-1 h-7 px-3.5 rounded-full bg-gold-400 hover:bg-gold-600 text-ink-900 text-[13px] font-bold transition-colors active:scale-[0.98] cursor-pointer">
            <Plus className="w-3.5 h-3.5" /> New booking
          </button>
        </>
      ) : (
        /* ONE DAY: the short-stay hours straightaway (the owner's ask) —
           the old single `Short stay` button just opened the form, which
           then asked the same question again. 22 hours is left out on
           purpose: it IS the room's own price, so it is an ordinary
           overnight stay and the desk gets it by picking a date range.
           The buttons carry the HOURS ONLY (the owner's ruling, 2026-09):
           the price of the hours is on the room and in the tooltip, so the
           bar stays short. */
        chips.length > 0 ? (
          chips.filter(({ h }) => h < 12 || fitsTwo).map(({ h, label, price, unitName, save }) => {
            const sellable = price > 0
            // A room or venue with no price for these hours asks for it right here instead of
            // being greyed out (Sebastian, 2026-10-16: "ask the staff to enter a price for that
            // room on the spot"). The price is kept, as if typed in Settings, and the short stay
            // opens at once.
            if (pricing?.h === h && pricing.pick === pick) return (
              <PriceBox key={h} label={label} className="h-8 text-[13px]"
                onBack={() => setPricing(null)}
                onSave={p => {
                  setPricing(null)
                  save(p).catch(() => showToast('The ' + label + ' price for ' + unitName + ' was not saved. Try again.', 'error'))
                  onNewShortStay(h)
                }} />
            )
            return (
              <button key={h} type="button"
                onClick={() => { if (sellable) onNewShortStay(h); else setPricing({ h, pick }) }}
                title={sellable
                  ? 'A ' + h + '-hour stay — ₱' + price.toLocaleString() + ' — takes ' + unitName + ' ' + (h >= 12 ? (single?.half ? 'into the night' : 'all day') : 'for the ' + (single?.half ? 'afternoon' : 'morning'))
                  : 'No ' + label + ' price for ' + unitName + ' yet — tap to set it'}
                className={'shrink-0 inline-flex items-center gap-1 h-7 px-3 rounded-full border text-[13px] font-bold text-brand-text hover:bg-gold-100 hover:border-gold-400 transition-[background-color,border-color,transform] duration-200 active:scale-90 cursor-pointer ' +
                  (sellable ? 'border-soft' : 'border-dashed border-gold-400')}>
                {/* "into the night" / "all day" is in the tooltip: the bar is short (option A). */}
                {label}
                {!sellable && <span className="font-semibold text-muted">· ₱?</span>}
              </button>
            )
          })
        ) : (
          /* The Vacation House and the Exclusive are never sold for hours. */
          <span className="shrink-0 text-[12px] font-medium text-muted">Tap the check-out day for a normal stay</span>
        )
      )}

      {/* Since option A of the "Short stay" mock (2026-12-02) Block and Log old booking wait
          behind one quiet ⋯, and Cancel is an ✕: the bar was too full. Block opens a small
          pane that only asks why; the room and dates come from the pick. Log old booking has
          no other entrance (the owner, 2026-09-29: the toolbar's copy was a duplicate). */}
      <span className="relative shrink-0 inline-flex">
        <button type="button" onClick={() => setMoreOpen(!moreOpen)}
          aria-label="More" aria-expanded={moreOpen} data-track="calendar bar: more"
          className={'inline-flex items-center justify-center w-7 h-7 rounded-full text-muted hover:text-main hover:bg-softbg transition-[background-color,color,transform] active:scale-90 cursor-pointer ' + (moreOpen ? 'bg-softbg text-main' : '')}>
          <MoreHorizontal className="w-4 h-4" />
        </button>
        {moreOpen && (
          <span className="bp-up absolute top-full right-0 mt-1.5 z-10 flex flex-col min-w-[180px] p-1 rounded-xl bg-card border border-soft shadow-softLg origin-top-right">
            {overnight && <button type="button" onClick={() => { setMoreOpen(false); onBlockDates() }}
              title="Block these dates — cleaning, maintenance or owner use"
              className="flex items-center gap-2 h-9 px-2.5 rounded-lg text-left text-[13px] font-semibold text-main hover:bg-softbg transition-colors cursor-pointer">
              <Ban className="w-3.5 h-3.5 text-brand-text" /> Block these dates
            </button>}
            <button type="button" onClick={() => { setMoreOpen(false); onLogOldBooking() }}
              title="Log an old paper booking for these dates"
              className="flex items-center gap-2 h-9 px-2.5 rounded-lg text-left text-[13px] font-semibold text-main hover:bg-softbg transition-colors cursor-pointer">
              <FilePlus className="w-3.5 h-3.5 text-muted" /> Log old booking
            </button>
          </span>
        )}
      </span>

      {/* Clears whatever was picked — a single day AND a finished range,
          which is why it goes through the caller: the first version only
          cleared the single day, so Cancel did nothing on a range. */}
      <button type="button" onClick={onClearSelection}
        title="Clear the selection" aria-label="Cancel"
        className="shrink-0 inline-flex items-center justify-center w-7 h-7 rounded-full text-muted hover:text-main hover:bg-softbg transition-[background-color,color,transform] active:scale-90 cursor-pointer">
        <X className="w-4 h-4" />
      </button>
    </div>
  )
}


export const TimelineGrid = React.memo(
  function TimelineGrid({
    rooms,
    venues,
    daysList,
    halves,
    partnerDeals,
    timelineSelection,
    groupSelection,
    handleCellClick,
    setSelectedExtendBooking,
    setExtendCheckoutDate,
    setExtendError,
    onNewBooking,
    onBlockDates,
    onLogOldBooking,
    onNewShortStay,
    onClearSelection,
    onPickHalf,
    breakfastToAsk,
    onBreakfast,
    breakfastReady,
    onBreakfastServed,
    timeUp,
    channelAlerts,
    onSoldTwice,
    requests,
    onRequest,
  }: TimelineGridProps) {
    const scrollRef = React.useRef<HTMLDivElement>(null)
    // Every stay, so a room booked with others can show its whole bill's money (`asBill`).
    const { bookings } = useDashboardData()
    const offline = useConnection() === 'off'

    // ── the action bar, pinned to the cell that was picked ────────────────────
    // The owner's complaint about the first build: it lined up with the DATE but sat
    // at the top of the grid, so on a room low down the list the buttons were nowhere
    // near the room. It now hangs off the picked cell itself — same row, just above
    // it — and lives INSIDE the scroller, so it travels with the grid when the desk
    // scrolls either way instead of drifting away from the selection.
    // `outIso` is the check-out day once a range is picked (empty while only the first day is).
    const barAnchor = React.useMemo(() => {
      if (timelineSelection) {
        const unitId = timelineSelection.roomId || timelineSelection.venueId
        return unitId ? { unitId, iso: dateToString(timelineSelection.checkIn), outIso: '' } : null
      }
      // It hangs off the NEWEST room picked, so it follows the desk down the grid as rooms
      // are added (the selection bar mock, Sebastian, 2026-10-17: "this should follow the
      // last cells selected"). It stayed on the first, far from where they were working.
      const picked = groupSelection ? Object.entries(groupSelection) : []
      const last = picked[picked.length - 1]
      return last ? { unitId: last[0], iso: dateToString(last[1].checkIn), outIso: dateToString(last[1].checkOut) } : null
    }, [timelineSelection, groupSelection])

    // The window is rebuilt from today on every month change (card k154), so the
    // left edge — the day the desk is working on — must never stay scrolled off.
    const windowStartIso = daysList[0]?.isoStr
    React.useEffect(() => { scrollRef.current?.scrollTo({ left: 0 }) }, [windowStartIso])

    // Crosshair: the hovered day's header lights up so the column + row read at a glance.
    // It is marked on the header itself (`data-hover`), never kept as state: as state, every
    // day column the mouse crossed redrew the whole grid.
    const hoverDay = React.useRef<string | null>(null)
    const markHoverDay = (day: string | null) => {
      if (day === hoverDay.current) return
      const scroller = scrollRef.current
      scroller?.querySelector('th[data-hover]')?.removeAttribute('data-hover')
      if (day) scroller?.querySelector('th[data-day="' + day + '"]')?.setAttribute('data-hover', '')
      hoverDay.current = day
    }
    const handleGridMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
      const t = (e.target as HTMLElement).closest('[data-day]') as HTMLElement | null
      markHoverDay(t ? t.getAttribute('data-day') : null)
    }
    const handleGridMouseLeave = () => markHoverDay(null)

    const checkInTime = React.useMemo(() => timelineSelection ? timelineSelection.checkIn.getTime() : 0, [timelineSelection])
    const selectionRanges = React.useMemo(() => {
      if (!groupSelection) return {}
      const ranges: Record<string, { start: number; end: number }> = {}
      Object.entries(groupSelection).forEach(([id, sel]) => {
        ranges[id] = { start: sel.checkIn.getTime(), end: sel.checkOut.getTime() }
      })
      return ranges
    }, [groupSelection])

    const selectionName = React.useMemo(() => {
      if (!timelineSelection) return ''
      if (timelineSelection.roomId) {
        return roomDisplayName(rooms.find(r => r.id === timelineSelection.roomId))
      }
      if (timelineSelection.venueId) {
        return venues.find(v => v.id === timelineSelection.venueId)?.name || 'Venue'
      }
      return ''
    }, [timelineSelection, rooms, venues])

    /** The room the bar is hanging off, when the pick is a room — its board prices are
     *  what the hour buttons quote, and a venue has none. */
    const barRoom = React.useMemo(
      () => (barAnchor ? rooms.find(r => r.id === barAnchor.unitId) || null : null),
      [barAnchor, rooms]
    )

    // The name an agency booking wears on its pill. `company_name` is the agency's name as it
    // was when the booking was made; the saved agency is the fallback for one that has none.
    const agencyNames = React.useMemo(() => {
      const names: Record<string, string> = {}
      partnerDeals.forEach(d => { names[d.id] = d.name })
      return names
    }, [partnerDeals])
    // Read off the rows already on screen: every stay that touches a day shown is in one.
    // `occupied` is the rooms and venues whose stay is in its dates today; the counts are, per
    // day, how many arrive and how many leave (Sebastian, 2026-10-08: "will arrive", "will
    // leave") — read from the dates, since the desk no longer checks guests in or out.
    const todayIso = dateToString(new Date())
    const { occupied, counts } = React.useMemo(() => {
      const occupied: Record<string, boolean> = {}
      // Each count keeps the stays it counts, so a tap on it can light them up.
      const counts: Record<string, { arrive: string[]; leave: string[] }> = {}
      const seen: Record<string, boolean> = {}
      const at = (iso: string) => counts[iso] || (counts[iso] = { arrive: [], leave: [] })
      Object.entries(halves).forEach(([unitId, row]) => row.forEach(b => {
        if (!b || b.status === 'blocked' || seen[b.id]) return
        seen[b.id] = true
        // The Exclusive in its dates makes every name it covers read occupied: `*`, and `**` with the Vacation House & Garden.
        if (stayStage(b, todayIso) === 'during') { occupied[unitId === EXCLUSIVE_ID ? '*' : unitId] = true; if (unitId === EXCLUSIVE_ID && b.event_addons?.venue_type === GROUNDS) occupied['**'] = true }
        at(b.check_in).arrive.push(b.id)
        at(leaveDay(b)).leave.push(b.id)
      }))
      return { occupied, counts }
    }, [halves, todayIso])

    // THE LIT STAYS. Marked straight on the pills (`data-lit`) rather than through React, so
    // a tap does not redraw every cell of the grid; the rest fade (`[data-spot]` in index.css).
    // A second tap, Escape, or a tap anywhere else lets go.
    const [spot, setSpot] = React.useState<Spot | null>(null)
    const tapCount = (k: Spot['k'], iso: string) => setSpot(s => (s && s.k === k && s.iso === iso ? null : { k, iso }))
    React.useEffect(() => {
      const scroller = scrollRef.current
      if (!scroller) return
      scroller.querySelectorAll('[data-lit]').forEach(el => { el.removeAttribute('data-lit'); (el as HTMLElement).style.removeProperty('--i') })
      const ids = spot ? counts[spot.iso]?.[spot.k] || [] : []
      if (ids.length === 0) { scroller.removeAttribute('data-spot'); return }
      scroller.setAttribute('data-spot', '')
      const lit = ids.map(id => scroller.querySelector('[data-pill="' + id + '"]') as HTMLElement | null).filter((el): el is HTMLElement => !!el)
      lit.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)
        .forEach((el, i) => { el.style.setProperty('--i', String(i)); el.setAttribute('data-lit', '') })
      lit[0]?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' })
      const away = (e: PointerEvent) => { if (!(e.target as Element).closest('[data-daycount]')) setSpot(null) }
      const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setSpot(null) }
      document.addEventListener('pointerdown', away)
      document.addEventListener('keydown', esc)
      return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc) }
    }, [spot, counts])

    // ── the Exclusive: its row goes first, its bookings hang the roof ─────────────────────
    const exclusiveVenue = venues.find(v => v.id === EXCLUSIVE_ID)
    // The Gazebo first: the Exclusive always takes it, so its roof stops on it when the Vacation House & Garden are left out.
    const otherVenues = React.useMemo(() => venues.filter(v => v.id !== EXCLUSIVE_ID).sort((a, b) => Number(b.id === 'venue-gazebo') - Number(a.id === 'venue-gazebo')), [venues])
    const roofs = React.useMemo(() => {
      const seen = new Map<string, Booking>()
      ;(halves[EXCLUSIVE_ID] || []).forEach(b => { if (b && !seen.has(b.id)) seen.set(b.id, b) })
      return [...seen.values()]
    }, [halves])
    const exPick = groupSelection?.[EXCLUSIVE_ID]
    const roofPick = React.useMemo(() => exPick ? { from: dateToString(exPick.checkIn), to: dateToString(exPick.checkOut) } : null, [exPick])
    // What stays under the pick (it comes off the price, on the bill) and under each roof.
    const under = React.useMemo(() => [
      ...(roofPick ? underRoof({}, ...bookingHalves({ check_in: roofPick.from, check_out: roofPick.to }), bookings) : []),
      ...roofs.flatMap(r => underRoof(r, ...bookingHalves(r), bookings)),
    ], [roofPick, roofs, bookings])
    const reach = React.useCallback((b: Booking | null) =>
      [...rooms.map(r => r.id), ...otherVenues.filter(v => exclusiveCovers(b || {}, { venue_id: v.id })).map(v => v.id)], [rooms, otherVenues])
    const openBooking = React.useCallback((b: Booking) => {
      setSelectedExtendBooking(b)
      setExtendCheckoutDate(b.check_out)
      setExtendError('')
    }, [setSelectedExtendBooking, setExtendCheckoutDate, setExtendError])

    const goneIds = React.useMemo(() => new Set((channelAlerts || []).filter(a => a.kind === 'gone' && a.booking_id).map(a => a.booking_id as string)), [channelAlerts])

    // **A room sold twice has a second lane** (the mock, Sebastian, 2026-10-31). The sale cannot be a
    // booking while the room is taken, so it is drawn on a row of its own under the room, on its half-days.
    const soldTwiceRows = (room: Room) => {
      const start = daysList[0]
      if (!start) return null
      const width = daysList.length * 2
      const halfOf = (iso: string) => {
        return Math.round((parseDay(iso).getTime() - start.time) / 86400000) * 2 + 1
      }
      return (channelAlerts || []).filter(a => a.kind === 'clash' && a.room_id === room.id).map(a => {
        const from = Math.max(0, halfOf(a.check_in)), to = Math.min(width, halfOf(a.check_out))
        if (to <= from) return null
        return (
          <tr key={a.id}>
            <td className={UNIT_CELL}><span className="block text-center w-6 font-display text-[15px] font-bold tabular-nums text-danger-600">{room.room_number}</span></td>
            {from > 0 && <td colSpan={from} className="h-12 border-b border-soft" />}
            <td colSpan={to - from} className="h-12 border-b border-soft p-0">
              <button type="button" onClick={() => onSoldTwice?.(a)}
                className="bw-arrive mx-0.5 w-[calc(100%-4px)] h-10 rounded-md border-[1.5px] border-dashed border-danger-500 bg-danger-50 px-1 flex flex-col items-center justify-center text-center cursor-pointer select-none transition-[filter,transform] duration-200 hover:brightness-95 hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.98]">
                <span className="flex items-center gap-1 max-w-full text-[13px] font-bold leading-4 text-main"><ChannelMark channel={a.channel} /><span className="truncate">Sold twice</span></span>
                <span className="max-w-full truncate text-[12px] font-semibold leading-4 text-danger-600">Room taken</span>
              </button>
            </td>
            {to < width && <td colSpan={width - to} className="h-12 border-b border-soft" />}
          </tr>
        )
      })
    }

    const agencyNameOf = (b: Booking) =>
      isBilledToAgency(b) ? ((b.company_name || '').trim() || agencyNames[b.partner_deal_id || ''] || '') : ''

    // A row is walked HALF a day at a time (see `timelineHalves`): a stay is one cell as
    // wide as the halves it fills, and what is left is free — a whole day where both halves
    // are, otherwise just the morning or the afternoon.
    const buildRowCells = (id: string, type: 'room' | 'venue') => {
      const cells: React.ReactNode[] = []
      const row = halves[id]
      const width = daysList.length * 2
      const todayAt = daysList.findIndex(d => d.isToday)
      const at = (k: number) => (row ? row[k] : null)
      // **A request is a ghost pill** (the mock, Sebastian, 2026-11-12: "B · Ghost pill"): dashed gold on
      // the halves it asks for, from the afternoon of its first day to the morning of its last. It holds
      // nothing: a booking made over it since simply draws in its place.
      const start = daysList[0]?.time ?? 0
      const halfAt = (iso: string) => Math.round((parseDay(iso).getTime() - start) / 86400000) * 2 + 1
      const asked = (requests || []).filter(r => unitsOf(r).includes(id)).map(r => ({ r, from: halfAt(r.check_in), to: halfAt(r.check_out) }))
      const requestAt = (k: number) => asked.find(a => k >= a.from && k < a.to)?.r
      let k = 0
      while (k < width) {
        const dayInfo = daysList[k >> 1]
        const booking = at(k)
        const req = booking ? undefined : requestAt(k)
        if (req) {
          let span = 1
          while (k + span < width && !at(k + span) && requestAt(k + span) === req) span++
          cells.push(
            <td key={k} colSpan={span} className={'p-0 h-12 border-b border-soft relative align-middle' + ((k + span) % 2 === 0 ? ' border-r' : '')}>
              <button type="button" onClick={() => onRequest?.(req)} title={req.guest_name + ' asks for these dates'}
                className="bw-arrive absolute inset-x-0.5 inset-y-1 rounded-md border-[1.5px] border-dashed border-gold-600 bg-[repeating-linear-gradient(135deg,#F5EAD1_0_6px,#FBF4E4_6px_12px)] px-1.5 flex items-center justify-center gap-1 text-[12px] font-bold text-gold-800 cursor-pointer select-none transition-[filter,transform] duration-200 hover:brightness-95 hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.98]">
                <RequestMark source={req.source} />
                <span className="truncate">{req.guest_name.split(' ')[0]}</span>
              </button>
            </td>
          )
          k += span
          continue
        }
        if (booking) {
          let span = 1
          while (k + span < width && at(k + span)?.id === booking.id) span++
          // The part of this stay that lies on today, in halves from its own left edge.
          const todayFrom = Math.max(k, todayAt * 2)
          const todayTo = todayAt < 0 ? 0 : Math.min(k + span, todayAt * 2 + 2)
          cells.push(
            <TimelineCell key={k} date={dayInfo.date} isoStr={dayInfo.isoStr} id={id} type={type} booking={booking} gone={goneIds.has(booking.id)} bill={asBill(booking, bookings)} span={span} closesDay={(k + span) % 2 === 0} isCheckIn={false} isContinuation={!!booking.check_in && booking.check_in < daysList[0].isoStr} isWeekend={dayInfo.isWeekend} isToday={dayInfo.isToday} agencyName={agencyNameOf(booking)} due={dueToday(booking, todayIso)} timeUp={!!timeUp?.[booking.id]} todayFrom={todayTo > todayFrom ? todayFrom - k : -1} todayHalves={Math.max(0, todayTo - todayFrom)} getBookingStyle={getBookingStyle} onCellClick={handleCellClick} setSelectedExtendBooking={setSelectedExtendBooking} setExtendCheckoutDate={setExtendCheckoutDate} setExtendError={setExtendError} />
          )
          k += span
          continue
        }
        const morning = k % 2 === 0
        // A request starting this afternoon keeps its half: an empty day would swallow it.
        const wholeDay = morning && !at(k + 1) && !requestAt(k + 1)
        const halfOf = wholeDay ? undefined : morning ? 'left' : 'right'
        const isDraftCheckIn = timelineSelection && ((type === 'room' && timelineSelection.roomId === id) || (type === 'venue' && timelineSelection.venueId === id)) && dayInfo.time === checkInTime
        const range = selectionRanges[id]
        const highlight = range
          ? dayInfo.time === range.start ? 'start' : dayInfo.time === range.end ? 'end' : dayInfo.time > range.start && dayInfo.time < range.end ? 'mid' : null
          : null
        cells.push(
          <TimelineCell key={k} date={dayInfo.date} isoStr={dayInfo.isoStr} id={id} type={type} booking={null} span={wholeDay ? 2 : 1} halfOf={halfOf} closesDay={!morning || wholeDay} isCheckIn={!!isDraftCheckIn} inMorning={!!isDraftCheckIn && timelineSelection?.half === 0} highlight={highlight} pickAt={range ? Math.round((dayInfo.time - range.start) / 86400000) : 0} isWeekend={dayInfo.isWeekend} isToday={dayInfo.isToday} getBookingStyle={getBookingStyle} onCellClick={handleCellClick} setSelectedExtendBooking={setSelectedExtendBooking} setExtendCheckoutDate={setExtendCheckoutDate} setExtendError={setExtendError} />
        )
        k += wholeDay ? 2 : 1
      }
      return cells
    }

    // ONE PRICE (card k128): there is only one figure per room, so the calendar
    // shows it plainly — no crossed-out second price standing beside it, which
    // only invited staff to read the old regular figure as the real one.
    const displayPriceFor = (unit: Room | Venue) => getEffectiveNightlyPrice(unit.base_price, unit.promo_price)

    return (
      // The grid is the third line of the calendar's one sheet (see `CalendarTab`), so it
      // draws no card of its own: it is the scroller and nothing round it.
      <div data-grid className="flex-1 min-h-0 min-w-0 overflow-auto relative" ref={scrollRef} onMouseMove={handleGridMouseMove} onMouseLeave={handleGridMouseLeave}>
        {/* The action bar lives INSIDE the scroller, pinned just under the cell the
            desk picked, so it is beside both the room and the date and it travels
            with the grid. */}
        <SelectionBar scrollRef={scrollRef} barAnchor={barAnchor} timelineSelection={timelineSelection} groupSelection={groupSelection}
          selectionName={selectionName} rooms={rooms} venues={venues} barRoom={barRoom} onNewBooking={onNewBooking}
          onBlockDates={onBlockDates} onLogOldBooking={onLogOldBooking} onNewShortStay={onNewShortStay} onClearSelection={onClearSelection} onPickHalf={onPickHalf} />
        <ExclusiveRoof scrollRef={scrollRef} roofs={roofs} pick={roofPick} under={under} reach={reach} onOpen={b => { markSeen('exclusive-roof'); openBooking(b) }} />

        {/* Every cell draws its own rules (`border-separate`). In a collapsed table the
            rules belong to the table, and the pinned header and room column — which
            paint over it — lost theirs on an ordinary screen. */}
        {/* While the records can't be reached, what is shown may be old, so it fades back a little
            (the band under the top bar says why). */}
        <table className={'w-full table-fixed border-separate border-spacing-0 transition-[opacity,filter] duration-500 ' + (offline ? 'opacity-80 saturate-50' : '')}>
          {/* The widths live on the columns: the day headers span two of them. */}
          <colgroup>
            <col className={UNIT_COL} />
            {daysList.map((dayInfo, i) => (
              <React.Fragment key={i}>
                <col className={HALF_COL} />
                <col className={HALF_COL} />
              </React.Fragment>
            ))}
          </colgroup>
          <thead>
            <tr>
              <th className={'sticky top-0 left-0 z-30 bg-card border-b border-r border-soft px-3.5 text-left align-bottom pb-2 text-[13px] font-medium text-muted ' + UNIT_COL}>
                {/* No "Room" here: the rooms have their own separator under the Exclusive (Sebastian, 2026-11-07). */}
              </th>
              {daysList.map((dayInfo, i) => (
                <th key={i} colSpan={2} data-day={dayInfo.isoStr} className={'sticky top-0 z-10 border-b border-soft px-0 pt-1.5 pb-0 text-center ' + (dayInfo.isToday ? 'bg-gold-100' : 'bg-card') + (dayInfo.monthLabel ? ' border-l-2 border-l-gold-300' : '') + ' data-[hover]:!bg-gold-200/70'}>
                  <div className="flex h-6 items-center justify-center gap-1.5">
                    <span className={'text-[12px] font-semibold leading-none ' + (dayInfo.isToday ? 'text-brand-text' : 'text-muted')}>{dayInfo.weekday}</span>
                    {dayInfo.isToday ? (
                      <span className="inline-flex h-6 min-w-6 px-1 items-center justify-center rounded-full bg-gold-400 text-ink-900 text-[13px] font-bold tabular-nums">{dayInfo.dayNum}</span>
                    ) : (
                      <span className="text-[13px] font-semibold tabular-nums text-main">{dayInfo.dayNum}</span>
                    )}
                    {dayInfo.monthLabel && <span className="text-[11px] font-bold text-brand-text">{dayInfo.monthLabel}</span>}
                  </div>
                  {/* How many will leave and how many will arrive that day, **each over its own
                      half of the day** (Sebastian, 2026-10-08): guests leave in the morning and
                      arrive in the afternoon, so the number stands right above the pills it
                      counts. Leaving is charcoal and arriving green, like the edges of the
                      pills, and the arriving arrow is turned round so the two mirror each
                      other. A zero is left blank. */}
                  <div className="mt-1 grid grid-cols-2 border-t border-soft text-[12px] font-bold leading-none tabular-nums">
                    <DayCount n={counts[dayInfo.isoStr]?.leave.length || 0} title="will leave" on={spot?.k === 'leave' && spot.iso === dayInfo.isoStr}
                      onTap={() => tapCount('leave', dayInfo.isoStr)}
                      className="border-r border-dashed border-soft text-ink-900 aria-pressed:bg-ink-900 aria-pressed:text-white"><LogOut className="w-3 h-3" /></DayCount>
                    <DayCount n={counts[dayInfo.isoStr]?.arrive.length || 0} title="will arrive" on={spot?.k === 'arrive' && spot.iso === dayInfo.isoStr}
                      onTap={() => tapCount('arrive', dayInfo.isoStr)}
                      className="text-emerald-700 aria-pressed:bg-emerald-600 aria-pressed:text-white"><LogIn className="w-3 h-3 -scale-x-100" /></DayCount>
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {/* The grid's own shape while the rooms are on their way, so nothing jumps
                when they land. */}
            {/* Opened with no connection: the rooms never came, so say so calmly. They fill in by
                themselves once it is back (`ConnectionBand` reads everything again). */}
            {offline && rooms.length === 0 && (
              <tr>
                <td colSpan={daysList.length * 2 + 1} className="py-16">
                  <div className="sticky left-0 mx-auto flex max-w-xs flex-col items-center gap-2.5 text-center">
                    <span className="flex h-11 w-11 items-center justify-center rounded-full bg-softbg text-muted"><WifiOff className="h-5 w-5" aria-hidden="true" /></span>
                    <b className="font-display text-[15px] text-main">Can’t reach the hotel’s records</b>
                    <span className="text-[13px] text-muted">Check the Wi-Fi. The calendar fills in by itself once it’s back.</span>
                  </div>
                </td>
              </tr>
            )}
            {!offline && rooms.length === 0 && [0, 1, 2, 3, 4, 5, 6, 7].map(i => (
              <tr key={'wait-' + i} aria-hidden="true">
                <td className={UNIT_CELL}>
                  <span className="block h-3 w-28 rounded bg-softbg animate-pulse" />
                  <span className="mt-1.5 block h-2.5 w-16 rounded bg-softbg animate-pulse" />
                </td>
                <td colSpan={daysList.length * 2} className="h-12 border-b border-soft" />
              </tr>
            ))}

            {/* PENSION HOUSE EXCLUSIVE FIRST: it is the whole house, so its row sits over every
                room and venue it covers, and its roof hangs down from there (2026-11-07). */}
            {exclusiveVenue && rooms.length > 0 && (
              <tr className="group hover:bg-paper-50/50">
                <td className={(occupied['*'] ? UNIT_CELL_OCCUPIED : UNIT_CELL) + ' !bg-gold-100'} onClick={() => markSeen('exclusive-roof')}>
                  <div className="flex items-center gap-2.5">
                    <House className="w-6 shrink-0 h-[18px] text-gold-800" aria-hidden="true" />
                    <span className="relative min-w-0 flex-1"><NewTag id="exclusive-roof" />
                      <span className="block truncate text-[13px] font-semibold leading-4 text-main">{exclusiveVenue.name}</span>
                      <span className="block text-[12px] leading-4 tabular-nums text-muted">₱{displayPriceFor(exclusiveVenue).toLocaleString()}/day</span>
                    </span>
                  </div>
                </td>
                {buildRowCells(exclusiveVenue.id, 'venue')}
              </tr>
            )}
            {/* The rooms get the same separator as the venues once the Exclusive sits over them
                (Sebastian, on the roof mock, 2026-11-07). */}
            {exclusiveVenue && rooms.length > 0 && (
              <tr>
                <td colSpan={daysList.length * 2 + 1} className="relative z-[6] border-b border-soft bg-paper-50 p-0">
                  <span className="sticky left-0 inline-flex h-8 items-center px-3.5 text-[13px] font-semibold text-main">Rooms</span>
                </td>
              </tr>
            )}

            {/* A room is its NUMBER first — it is what the desk says aloud — then its
                kind and its price. No tile behind the number: the row is the box. */}
            {rooms.map(room => (
              <React.Fragment key={room.id}>
              <tr data-row={room.id} className={'group hover:bg-paper-50/50'}>
                <td className={occupied[room.id] || occupied['*'] ? UNIT_CELL_OCCUPIED : UNIT_CELL}>
                  <div className="flex items-center gap-2.5">
                    <span className="w-6 shrink-0 text-center font-display text-[15px] font-bold tabular-nums text-main">{room.room_number}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-semibold leading-4 text-main">{roomDisplayName(room)}</span>
                      <span className="block text-[12px] leading-4 tabular-nums text-muted">₱{displayPriceFor(room).toLocaleString()}/night</span>
                    </span>
                    {/* **The breakfast cup is on the ROOM, and it is a button** (Sebastian,
                        2026-10-08). It began on the pill, where it was too small to tap and
                        did not fit any bigger. Here it can be, and a guest who has overstayed
                        — no pill on the calendar — still has a room to wear it. It is a job,
                        not a label (*"it looks more of a status than a 'this room needs
                        breakfast'"*), so it asks with the door's `?` (2026-11-01; it used to
                        hop), and it is gone once the guest has confirmed. */}
                    {breakfastToAsk?.[room.id] && (
                      <button type="button" onClick={() => onBreakfast?.(breakfastToAsk[room.id])}
                        title={'Ask room ' + room.room_number + ' what they want for breakfast'}
                        aria-label={'Ask room ' + room.room_number + ' about breakfast'}
                        className="-mr-1.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-main transition-colors hover:bg-gold-200 active:scale-95 cursor-pointer">
                        <AskCup />
                      </button>
                    )}
                    {/* The same cup in brown: the kitchen has cooked it (brown, not green, so
                        it is not read as the green of a guest in the room — Sebastian,
                        2026-10-14). One tap once it is brought to the room, and it is gone. */}
                    {breakfastReady?.[room.id] && (
                      <button type="button" onClick={() => onBreakfastServed?.(breakfastReady[room.id])}
                        title={'Breakfast is ready for room ' + room.room_number + '. Tap once it is served.'}
                        aria-label={'Breakfast is ready for room ' + room.room_number + '. Tap once it is served.'}
                        className="-mr-1.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gold-800 text-white transition-colors hover:bg-gold-900 active:scale-95 cursor-pointer">
                        <Coffee className="w-5 h-5 animate-hop" />
                      </button>
                    )}
                  </div>
                </td>
                {buildRowCells(room.id, 'room')}
              </tr>
              {soldTwiceRows(room)}
              </React.Fragment>
            ))}

            {otherVenues.length > 0 && (
              <tr>
                <td colSpan={daysList.length * 2 + 1} className="relative z-[6] border-b border-soft bg-paper-50 p-0">
                  <span className="sticky left-0 inline-flex h-8 items-center px-3.5 text-[13px] font-semibold text-main">Event venues</span>
                </td>
              </tr>
            )}

            {otherVenues.map(venue => (
              <tr key={venue.id} data-row={venue.id} className={'group hover:bg-paper-50/50'}>
                <td className={occupied[venue.id] || (occupied['*'] && exclusiveCovers({ event_addons: occupied['**'] ? { venue_type: GROUNDS } : undefined }, { venue_id: venue.id })) ? UNIT_CELL_OCCUPIED : UNIT_CELL}>
                  <span className="block truncate text-[13px] font-semibold leading-4 text-main">{venue.name}</span>
                  <span className="block text-[12px] leading-4 tabular-nums text-muted">₱{displayPriceFor(venue).toLocaleString()}/day</span>
                </td>
                {buildRowCells(venue.id, 'venue')}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )
  }
)
