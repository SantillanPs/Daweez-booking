import { Booking, EquipmentRental, EventAddons, RateConfig, Venue } from '../types/booking'
import { exclusiveCovers, isExclusive, isVenueRangeAvailable } from './availability'
import { bookingHalves, dayHalf } from './halfDays'
import { addDays, normalizeVenueId, parseDay } from './helpers'
import { ManilaNow, manilaNow, minToHHMM } from './shortStayAvailability'
import { venueHoursOf } from './venueHours'

export interface VenueExtrasSelection {
  bigTableCount: number
  smallTableCount: number
  chairCount: number
  tentCount: number
  mineralWaterCount: number
  fullBandAndLights: boolean
  stage: boolean
  ledWall: boolean
}

export const EMPTY_VENUE_EXTRAS: VenueExtrasSelection = {
  bigTableCount: 0,
  smallTableCount: 0,
  chairCount: 0,
  tentCount: 0,
  mineralWaterCount: 0,
  fullBandAndLights: false,
  stage: false,
  ledWall: false,
}

export type VenueEquipmentKey = 'bigTableCount' | 'smallTableCount' | 'chairCount' | 'tentCount' | 'mineralWaterCount'
export type VenueAddonKey = 'fullBandAndLights' | 'stage' | 'ledWall'

export const VENUE_EQUIPMENT_LIST: {
  key: VenueEquipmentKey
  rateKey: keyof Pick<RateConfig, 'bigTableRate' | 'smallTableRate' | 'chairRate' | 'tentRate' | 'mineralWaterRate'>
  label: string
}[] = [
  { key: 'bigTableCount', rateKey: 'bigTableRate', label: 'Big table' },
  { key: 'smallTableCount', rateKey: 'smallTableRate', label: 'Small table' },
  { key: 'chairCount', rateKey: 'chairRate', label: 'Chair' },
  { key: 'tentCount', rateKey: 'tentRate', label: 'Tent' },
  { key: 'mineralWaterCount', rateKey: 'mineralWaterRate', label: 'Mineral water' },
]

export const VENUE_ADDONS_LIST: {
  key: VenueAddonKey
  label: string
  price: number
}[] = [
  { key: 'fullBandAndLights', label: 'Full band & lights', price: 2000 },
  { key: 'stage', label: 'Stage', price: 2000 },
  { key: 'ledWall', label: 'LED wall', price: 5000 },
]

export function venueExtrasTotal(
  extras: Partial<VenueExtrasSelection> | null | undefined,
  rates: RateConfig,
): number {
  if (!extras) return 0
  let total = 0
  for (const item of VENUE_EQUIPMENT_LIST) {
    total += Number(extras[item.key] || 0) * Number(rates[item.rateKey] || 0)
  }
  for (const addon of VENUE_ADDONS_LIST) {
    if (extras[addon.key]) total += addon.price
  }
  return total
}

export function venueExtrasSummary(
  extras: Partial<VenueExtrasSelection> | null | undefined,
): string {
  if (!extras) return ''
  const parts: string[] = []
  for (const item of VENUE_EQUIPMENT_LIST) {
    const q = Number(extras[item.key] || 0)
    if (q > 0) parts.push(`${q}× ${item.label}`)
  }
  for (const addon of VENUE_ADDONS_LIST) {
    if (extras[addon.key]) parts.push(addon.label)
  }
  return parts.join(', ')
}

export function venueEquipmentFromExtras(
  extras: Partial<VenueExtrasSelection> | null | undefined,
): Partial<EquipmentRental> | undefined {
  if (!extras) return undefined
  const out: Partial<EquipmentRental> = {}
  let hasAny = false
  for (const item of VENUE_EQUIPMENT_LIST) {
    const q = Number(extras[item.key] || 0)
    if (q > 0) {
      out[item.key] = q
      hasAny = true
    }
  }
  return hasAny ? out : undefined
}

export function venueEventAddonsFromExtras(
  extras: Partial<VenueExtrasSelection> | null | undefined,
): Pick<EventAddons, 'fullBandAndLights' | 'stage' | 'ledWall'> | undefined {
  if (!extras) return undefined
  const out: Pick<EventAddons, 'fullBandAndLights' | 'stage' | 'ledWall'> = {}
  let hasAny = false
  for (const addon of VENUE_ADDONS_LIST) {
    if (extras[addon.key]) {
      out[addon.key] = true
      hasAny = true
    }
  }
  return hasAny ? out : undefined
}

export interface VenueHourOption {
  hours: number
  aircon: boolean
  price: number
  label: string
  shortLabel: string
  note: string
}

export function isHourlyVenue(venueId: string | undefined): boolean {
  const id = normalizeVenueId(venueId)
  return id === 'venue-gazebo' || id === 'venue-garden'
}

export function venueHourOptions(venue: Pick<Venue, 'id' | 'base_price'> | undefined, rates: RateConfig): VenueHourOption[] {
  if (!venue) return []
  const id = normalizeVenueId(venue.id)
  return venueHoursOf(venue, rates)
    .map(o => ({
      hours: o.hours,
      aircon: !!o.aircon,
      price: Number(o.price || 0),
      label: o.aircon ? `${o.hours} hrs w/ aircon` : `${o.hours} hours`,
      shortLabel: o.aircon ? `${o.hours}h w/ aircon` : `${o.hours} hrs`,
      note: o.aircon ? 'Air-conditioned' : id === 'venue-garden' ? 'Open lawn & hut' : 'Open-air hall',
    }))
}

export function venueShortFits(
  venue: Pick<Venue, 'id'>,
  isoDate: string,
  startMin: number,
  hours: number,
  taken: Booking[],
  nowInfo: ManilaNow = manilaNow(),
): boolean {
  if (!isHourlyVenue(venue.id)) return false
  if (startMin < 360 || startMin > 1320) return false
  if (isoDate < nowInfo.today) return false
  if (isoDate === nowInfo.today && startMin < nowInfo.minutes + 120) return false
  return isVenueRangeAvailable(venue.id, isoDate, addDays(isoDate, 1), taken, undefined, {
    stay_hours: hours,
    stay_half: startMin >= 720 ? 1 : 0,
    stay_start: minToHHMM(startMin),
  })
}

export function openVenueTimes(
  venue: Pick<Venue, 'id'>,
  isoDate: string,
  hours: number,
  taken: Booking[],
  nowInfo: ManilaNow = manilaNow(),
): number[] {
  const out: number[] = []
  for (let m = 360; m <= 1320; m += 60) {
    if (venueShortFits(venue, isoDate, m, hours, taken, nowInfo)) out.push(m)
  }
  return out
}

export function venueOccupiedTill(
  venueId: string,
  from: string,
  to: string,
  taken: Booking[],
): string | null {
  const norm = normalizeVenueId(venueId)
  const unit = { venue_id: norm }
  let till: string | null = null
  for (const b of taken) {
    if (b.status === 'cancelled' || b.check_in >= to || b.check_out <= from) continue
    const holds = normalizeVenueId(b.venue_id) === norm || (isExclusive(b) && exclusiveCovers(b, unit))
    if (holds && (!till || b.check_out > till)) till = b.check_out
  }
  return till
}

export interface VenueDayStatus {
  kind: 'ok' | 'warn' | 'busy'
  label: string
  note: string
  till: string | null
  times: number[]
}

const fmtMonDay = (iso: string) =>
  parseDay(iso).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' })

export function venueDayStatus(
  venue: Pick<Venue, 'id' | 'base_price'>,
  isoDate: string,
  taken: Booking[],
  nowInfo: ManilaNow = manilaNow(),
  preferredHours?: number,
  rates?: RateConfig,
): VenueDayStatus {
  const id = normalizeVenueId(venue.id) || ''
  if (!isHourlyVenue(id)) {
    const nextDay = addDays(isoDate, 1)
    if (isVenueRangeAvailable(id, isoDate, nextDay, taken)) {
      return { kind: 'ok', label: 'Available', note: '', till: null, times: [] }
    }
    const till = venueOccupiedTill(id, isoDate, nextDay, taken)
    return {
      kind: 'busy',
      label: till ? `Booked until ${fmtMonDay(till)}` : 'Booked',
      note: '',
      till,
      times: [],
    }
  }

  const opts = rates ? venueHourOptions(venue, rates) : []
  const hours = preferredHours || opts[0]?.hours || 6
  const times = openVenueTimes(venue, isoDate, hours, taken, nowInfo)

  if (times.length === 0) {
    let till: string | null = null
    for (let i = 1; i <= 30; i++) {
      const candidate = addDays(isoDate, i)
      if (openVenueTimes(venue, candidate, hours, taken, nowInfo).length > 0) {
        till = candidate
        break
      }
    }
    return { kind: 'busy', label: 'Booked all day', note: '', till, times }
  }

  const morningHalf = dayHalf(isoDate)
  const afternoonHalf = morningHalf + 1
  const unit = { venue_id: id }
  let morningBusy = false
  let afternoonBusy = false
  for (const b of taken) {
    if (b.status === 'cancelled') continue
    const holds = normalizeVenueId(b.venue_id) === id || (isExclusive(b) && exclusiveCovers(b, unit))
    if (!holds) continue
    const [s, e] = bookingHalves(b)
    if (morningHalf < e && morningHalf + 1 > s) morningBusy = true
    if (afternoonHalf < e && afternoonHalf + 1 > s) afternoonBusy = true
  }

  if (morningBusy && !afternoonBusy) {
    return { kind: 'warn', label: 'Available from 12 PM', note: 'Morning occupied', till: null, times }
  }
  if (!morningBusy && afternoonBusy) {
    return { kind: 'warn', label: 'Available till 12 PM', note: 'Afternoon occupied', till: null, times }
  }
  return { kind: 'ok', label: 'Available', note: '', till: null, times }
}
