import { Booking, EquipmentRental, RateConfig, Room } from '../types/booking'
import { isRoomAvailable } from './availability'
import { bookingHalves, dayHalf } from './halfDays'
import { addDays, parseDay, pesoWhole } from './helpers'

export type ShortDuration = 3 | 6 | 12

export interface ManilaNow {
  today: string
  minutes: number
}

export interface RoomExtrasCounts {
  extraFoamCount: number
  extraPillowCount: number
  extraBlanketCount: number
  extraTowelCount: number
}

export const EMPTY_ROOM_EXTRAS: RoomExtrasCounts = {
  extraFoamCount: 0,
  extraPillowCount: 0,
  extraBlanketCount: 0,
  extraTowelCount: 0,
}

export const ROOM_EXTRAS_LIST: {
  key: keyof RoomExtrasCounts
  rateKey: keyof Pick<RateConfig, 'foamRate' | 'pillowRate' | 'blanketRate' | 'towelRate'>
  label: string
  shortLabel: string
}[] = [
  { key: 'extraFoamCount', rateKey: 'foamRate', label: 'Extra foam', shortLabel: 'Foam' },
  { key: 'extraPillowCount', rateKey: 'pillowRate', label: 'Extra pillow', shortLabel: 'Pillow' },
  { key: 'extraBlanketCount', rateKey: 'blanketRate', label: 'Extra blanket', shortLabel: 'Blanket' },
  { key: 'extraTowelCount', rateKey: 'towelRate', label: 'Extra towel', shortLabel: 'Towel' },
]

/** Current date and minute-of-day in Asia/Manila so the 2-hour same-day buffer matches Postgres. */
export function manilaNow(now: Date = new Date()): ManilaNow {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now)
  const get = (t: string) => parts.find(p => p.type === t)?.value || '00'
  return {
    today: `${get('year')}-${get('month')}-${get('day')}`,
    minutes: Number(get('hour')) * 60 + Number(get('minute')),
  }
}

export function minToHHMM(min: number): string {
  const m = ((min % 1440) + 1440) % 1440
  const h = Math.floor(m / 60)
  const mm = m % 60
  return String(h).padStart(2, '0') + ':' + String(mm).padStart(2, '0')
}

export function hhmmToMin(hhmm: string): number {
  const [h, m] = hhmm.slice(0, 5).split(':').map(Number)
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0)
}

export function fmtMin(totalMin: number): string {
  const m = ((totalMin % 1440) + 1440) % 1440
  const h24 = Math.floor(m / 60)
  const mins = m % 60
  const suffix = h24 >= 12 ? 'PM' : 'AM'
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12
  return `${h12}:${String(mins).padStart(2, '0')} ${suffix}`
}

export function fmtFriendlyMin(totalMin: number): string {
  const m = ((totalMin % 1440) + 1440) % 1440
  return m === 720 ? '12 noon' : fmtMin(totalMin)
}

export function fmtShortDay(iso: string, today: string): string {
  const d = parseDay(iso)
  if (iso === today) {
    return 'Today, ' + d.toLocaleDateString('en-PH', { month: 'short', day: 'numeric' })
  }
  return d.toLocaleDateString('en-PH', { weekday: 'short', month: 'short', day: 'numeric' })
}

export function nextMorningLabel(iso: string): string {
  return parseDay(addDays(iso, 1)).toLocaleDateString('en-PH', { weekday: 'short' }) + ' morning'
}

export function shortStayRate(room: Room, hours: ShortDuration): number {
  const p = hours === 3 ? room.hour3_price : hours === 6 ? room.hour6_price : room.hour12_price
  return p && p > 0 ? Number(p) : 0
}

export function shortStayHoursOf(room: Room): ShortDuration[] {
  return ([3, 6, 12] as ShortDuration[]).filter(h => shortStayRate(room, h) > 0)
}

export function effectiveShortHours(room: Room, preferred: ShortDuration): ShortDuration {
  if (shortStayRate(room, preferred) > 0) return preferred
  const avail = shortStayHoursOf(room)
  return avail[avail.length - 1] ?? preferred
}

export function shortStayFits(
  room: Room,
  isoDate: string,
  startMin: number,
  hours: ShortDuration,
  taken: Booking[],
  nowInfo: ManilaNow = manilaNow(),
): boolean {
  if (!shortStayRate(room, hours)) return false
  if (startMin < 360 || startMin > 1320) return false
  if (isoDate < nowInfo.today) return false
  if (isoDate === nowInfo.today && startMin < nowInfo.minutes + 120) return false
  return isRoomAvailable(room.id, isoDate, addDays(isoDate, 1), taken, undefined, {
    stay_hours: hours,
    stay_half: startMin >= 720 ? 1 : 0,
    stay_start: minToHHMM(startMin),
  })
}

export function openShortTimes(
  room: Room,
  isoDate: string,
  hours: ShortDuration,
  taken: Booking[],
  nowInfo: ManilaNow = manilaNow(),
): number[] {
  const out: number[] = []
  for (let m = 360; m <= 1320; m += 60) {
    if (shortStayFits(room, isoDate, m, hours, taken, nowInfo)) out.push(m)
  }
  return out
}

export interface RoomShortStatus {
  kind: 'open' | 'partial' | 'full'
  label: string
  note: string
  times: number[]
  hours: ShortDuration
}

export function roomShortStatus(
  room: Room,
  isoDate: string,
  preferredHours: ShortDuration,
  taken: Booking[],
  nowInfo: ManilaNow = manilaNow(),
): RoomShortStatus {
  const hours = effectiveShortHours(room, preferredHours)
  const times = openShortTimes(room, isoDate, hours, taken, nowInfo)
  if (times.length === 0) {
    return { kind: 'full', label: 'Taken all day', note: '', times, hours }
  }
  const morningHalf = dayHalf(isoDate)
  const afternoonHalf = morningHalf + 1
  let morningBusy = false
  let afternoonBusy = false
  for (const b of taken) {
    if (b.status === 'cancelled') continue
    if (b.room_id !== room.id && b.venue_id !== 'venue-exclusive') continue
    const [s, e] = bookingHalves(b)
    if (morningHalf < e && morningHalf + 1 > s) morningBusy = true
    if (afternoonHalf < e && afternoonHalf + 1 > s) afternoonBusy = true
  }
  if (morningBusy && !afternoonBusy) {
    return {
      kind: 'partial',
      label: 'Free from 12 noon',
      note: 'Occupied until 12 noon',
      times,
      hours,
    }
  }
  if (!morningBusy && afternoonBusy) {
    return {
      kind: 'partial',
      label: 'Free till 12 noon',
      note: 'Booked from 12 noon',
      times,
      hours,
    }
  }
  return { kind: 'open', label: 'Free', note: '', times, hours }
}

export function extrasTotal(extras: Partial<EquipmentRental> | null | undefined, rates: RateConfig): number {
  if (!extras) return 0
  return ROOM_EXTRAS_LIST.reduce((sum, item) => sum + Number(extras[item.key] || 0) * Number(rates[item.rateKey] || 0), 0)
}

export function extrasSummary(extras: Partial<EquipmentRental> | null | undefined): string {
  if (!extras) return ''
  return ROOM_EXTRAS_LIST
    .filter(item => Number(extras[item.key] || 0) > 0)
    .map(item => `${item.shortLabel} ×${Number(extras[item.key])}`)
    .join(', ')
}

export function formatShortStaySummary(hours: number, startHHMM?: string | null): string {
  if (!startHHMM) return `${hours} hours`
  const startMin = hhmmToMin(startHHMM)
  return `${fmtMin(startMin)} – ${fmtMin(startMin + hours * 60)}`
}

export function formatExtraRatesHint(rates: RateConfig): string {
  return `Foam ${pesoWhole(rates.foamRate)} · pillow, blanket, towel ${pesoWhole(rates.pillowRate)}`
}
