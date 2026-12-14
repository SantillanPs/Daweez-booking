// THE DAILY REPORT (the owner's design, 2026-09-29) — money in and money out for one day, and nothing
// else. His rulings, which are the whole specification:
//
//   *"this is supposed to be a report of how much money was received and spent, not promised."*
//   *"this report is for money only. nothing else."*
//   *"can we just list where the money came from? and not summarize it?"*
//
// So: **every peso is its own line, named by where it came from** (`Room 4 · SEB · Cash`) — never a
// bucket like "Room payments ₱6,400", and never a summary of summaries. No check-ins, no rooms occupied,
// no method sub-totals. The sheet's last line is MONEY IN THE HOTEL: what was left from the days before,
// plus this day's money in, less its money out.
//
// **WHAT MAKES A PESO COUNT: a dated receipt.** Money in comes from `payment_records` — a booking's or a
// walk-in tab's — because each record carries the `paid_at` the money actually arrived and the method it
// arrived by (see `PaymentRecord`, `utils/receiptNumber.ts`). A booking's `downpayment_paid` is *not* read
// here: it is a running total with no date, so it can never be placed on a day. Where a booking holds money
// that has no dated receipt (legacy paper-log backfills), the report says so through `undatedMoney` rather
// than quietly dropping it — a money report must not lose money.
//
// THE DAY BOUNDARY IS LOCAL MIDNIGHT, and that is the one thing still open with the owner: SEB's ₱1,900
// arrived at 2:45 AM local, so midnight puts it on the 30th where a 6 AM cut-off would put it on the 29th
// (keeping a night shift's takings on one sheet). When he names the hour, **`hotelDay` is the only function
// that changes** — every line of the report goes through it.

import type { Booking, PaymentRecord, Room, Venue } from '../types/booking'
import { slipNumber } from './orderSlips'
import type { Expense, ExpenseCategory, Handover } from '../types/expense'
import type { Tab } from '../types/tab'
import { paymentKind, paymentMethodLabel } from './paymentMethod'
import { formatRoomNumbers } from './roomNumbers'
import { normalizeVenueId } from './helpers'
import { groupOf } from './bookingGroup'

/** One line of the sheet: what it was, and what it was worth. */
export interface DailyReportLine {
  /** Where the money came from or went — `Room 4 · SEB · Cash`, `Salary`. */
  label: string
  amount: number
  /** An expense paid with money from outside the hotel: listed, but not taken off the cash on hand. */
  outside?: boolean
}

/**
 * One payment received, as the screen shows it: a receipt (design A of the Money in mock,
 * Sebastian, 2026-10-28). `label` is still the printed sheet's one line.
 */
export interface MoneyInLine extends DailyReportLine {
  /** The guest, or the table of a diner's order slip. */
  who: string
  /** `Room 8`, `Rooms 2, 3`, `Vacation House`, or the slip's `OS-0043`. */
  place: string
  /** A diner's order slip paid at the counter, rather than a payment on a booking. */
  slip: boolean
  /** What it was for, as written on the bill (`PaymentRecord.purpose`). */
  purpose?: string
  method: string
  /** When it was paid (ISO). */
  paidAt: string
  receipt?: string
  /** The booking it was written on, so the screen can open its billing statement. */
  bookingId?: string
  /** The number of the bill it was paid on (the first room's), so the screen can put a bill's payments together. */
  bill?: string
  /** The diner's slip, so the screen can open the receipt. */
  tabId?: string
  /** The payment itself, on its slip or (the first room's) booking, so it can be fixed from the screen. */
  recordId?: string
  /** The day its booking was cancelled (`YYYY-MM-DD`): the line is shown scratched off and counts nowhere. */
  cancelled?: string
  /** Written by hand in Cash Flow (`PaymentRecord.by_hand`), so the line carries a pen. */
  hand?: boolean
  /** Catering payment (`PaymentRecord.catering`). */
  catering?: boolean
  /** The GCash or bank reference number. */
  reference?: string
}

/** A payment and the hotel's day it landed on. */
export type DatedMoneyIn = MoneyInLine & { day: string }

export interface DailyReport {
  /** The day being reported, `YYYY-MM-DD`, in the hotel's own time. */
  date: string
  moneyIn: MoneyInLine[]
  moneyOut: DailyReportLine[]
  totalIn: number
  totalOut: number
  /** Of `totalOut`, what was paid from the hotel's cash — the summary's "Less: Expenses". */
  totalCashOut: number
  net: number
  /**
   * What the hotel was holding when this day began: every dated payment before it, less every expense
   * before it. The owner, 2026-10-13: *"it should be like a balance in the hotel. it should continue till
   * tomorrow. so if the hotel earned 10k after expenses, then it should still be there tomorrow."*
   */
  broughtForward: number
  /** Money handed to the owner on this day, one line each. It left the hotel but was not spent. */
  handedOver: DailyReportLine[]
  totalHandedOver: number
  /** Cash put into the hotel on this day (`kind: 'in'`). It adds to the money in the hotel but was not earned. */
  cashAdded: DailyReportLine[]
  totalAdded: number
  /** Of `totalIn`, what came by GCash, bank or cheque: earned, but not in the drawer. */
  totalNotCash: number
  /** `broughtForward + totalIn − totalNotCash + totalAdded`: the paper's "Cash on hand" line. */
  cashOnHand: number
  /** What the hotel holds at the end of this day: `cashOnHand − totalCashOut − totalHandedOver`. Tomorrow begins with it. */
  balance: number
  /** Money bookings hold that carries no payment date, so it belongs to no day. */
  undatedMoney: number
  undatedCount: number
}

/** The diner on a slip: its own name, or its table — stored as a bare number, so `9` reads `Table 9`. */
function tableName(tab: Tab): string {
  const name = (tab.label || tab.table_label || '').trim()
  if (!name) return 'Order slip'
  return /^\d+$/.test(name) ? 'Table ' + name : name
}

/** Which payment is being opened from the screen: its booking, or its slip and record. */
export const openKey = (line: MoneyInLine) => line.bookingId || (line.tabId ? line.tabId + ':' + line.recordId : '')

/**
 * The hotel's calendar day for an instant, as `YYYY-MM-DD`.
 *
 * Built from LOCAL parts, never `.toISOString()` — that is UTC, and in UTC+8 it moves every payment made
 * before 8 AM onto the previous day. This is the same trap `utils/helpers.ts` documents for booking dates,
 * and on this report it would put the night shift's takings on yesterday's sheet.
 *
 * **This is where the cut-off hour goes** when the owner names one: an instant before the cut-off belongs
 * to the day that is ending, so the body becomes a subtraction of `cutOffHours` before the parts are read.
 */
export function hotelDay(iso: string | undefined | null): string {
  if (!iso) return ''
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return ''
  const month = String(at.getMonth() + 1).padStart(2, '0')
  const day = String(at.getDate()).padStart(2, '0')
  return `${at.getFullYear()}-${month}-${day}`
}

/** A stored `payment_records` column: an array when it holds payments, and JSON `null` on most rows. */
function recordsOf(value: unknown): PaymentRecord[] {
  return Array.isArray(value) ? (value as PaymentRecord[]) : []
}

/** The room's number, or `null` for a venue or a booking that names no room. */
function roomNumberOf(booking: Booking, rooms: Room[]): number | null {
  if (!booking.room_id) return null
  const room = rooms.find(r => r.id === booking.room_id)
  return room ? room.room_number : null
}

/**
 * The rooms a payment covered — `Room 4`, `Rooms 2, 3`, or `Rooms 4–10` when they run consecutively.
 *
 * A multi-room payment is the case this exists for: the sheet has to say **which rooms** the money
 * covered, because one payment is one line and the rooms are the only thing that identifies it. The
 * wording is shared with the booking's own receipts list (`utils/roomNumbers.ts`) so the paper and the
 * screen never describe the same payment differently.
 */
const roomList = formatRoomNumbers

/** The guest on the line, shortened so a long agency name cannot push the figure off the sheet. */
function guestLabel(booking: Booking): string {
  const name = (booking.guest_name || '').trim()
  if (!name) return 'Guest'
  return name.length > 22 ? `${name.slice(0, 21)}…` : name
}

/**
 * The name of the line that carries the money in from the day before — `Cash balance forwarded - Oct 12, 2026`
 * (the owner's wording, 2026-10-13). The day is built from local parts, like every date here.
 */
export function forwardedLabel(date: string): string {
  const [y, m, d] = date.split('-').map(Number)
  if (!y || !m || !d) return 'Cash balance forwarded'
  const before = new Date(y, m - 1, d - 1)
  return 'Cash balance forwarded - ' + before.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

export interface DailyReportInput {
  /** The day to report, `YYYY-MM-DD`. */
  date: string
  bookings: Booking[]
  tabs?: Tab[]
  expenses?: Expense[]
  /** Money handed to the owner (`utils/handovers.ts`). */
  handovers?: Handover[]
  categories?: ExpenseCategory[]
  rooms?: Room[]
  /** Names a venue on its payment's line; without it a venue's payment names no place. */
  venues?: Venue[]
}

type Payment = Omit<MoneyInLine, 'label' | 'place'> & { day: string; rooms: number[]; place: string }

function gatherPayments(bookings: Booking[], tabs: Tab[], rooms: Room[], venues: Venue[]): Map<string, Payment> {
  // ── MONEY IN: one line per PAYMENT ───────────────────────────────────────────────────────────────────
  //
  // **Grouped by receipt number**, because one payment is stored on every room it covered and each of
  // those rows carries the WHOLE amount (the owner's ruling, 2026-09-30: a receipt must be findable from
  // any room it paid for, and must reprint the money that was actually handed over — never a room's
  // slice of it). Listing the rows as they come would print ₱9,200 seven times. The number is what says
  // those seven rows are one payment, so the day is summed by number and the line names every room.
  const payments = new Map<string, Payment>()

  //
  // Every dated payment is gathered, not only this day's: the ones before it are what the hotel was
  // already holding (`broughtForward`), and they need the same grouping or a seven-room payment would be
  // carried over seven times.
  //
  // **A diner's slip is never grouped with a booking's payment.** Room and counter receipts drew from
  // the same `PR-YYYYMM-` run without seeing each other, so a room payment and a slip often shared a
  // number, and this map made the pair one line — the slip's table on the room's amount, the slip's
  // money gone from the day (27 slips, ₱7,695 on live, 14–24 Oct 2026). A slip paid from the booking
  // panel is marked with `paid_receipt_number` and has no payment of its own, so the two never are
  // the same payment: slips are keyed apart.
  bookings.forEach(booking => {
    recordsOf(booking.payment_records)
      .forEach(record => {
        const day = hotelDay(record.paid_at)
        if (!day) return
        const room = roomNumberOf(booking, rooms)
        // A record with no number of its own (legacy) stands alone, keyed by its own id.
        const key = 'b:' + (record.receipt_number || record.id)
        // A payment on a CANCELLED booking is scratched off and counted nowhere (Sebastian, 2026-10-29:
        // "payments in cancelled billing statements should not show up in cash flow, or it should at
        // least be shown as scratched off automatically" — option B of the mock). A payment for several
        // rooms is scratched off only once every room it covered is cancelled.
        const cancelled = booking.status === 'cancelled' ? hotelDay(booking.cancelled_at) || day : undefined
        const found = payments.get(key)
        if (found) {
          if (room !== null && !found.rooms.includes(room)) found.rooms.push(room)
          if (!cancelled) found.cancelled = undefined
          return
        }
        const venue = !booking.room_id && booking.venue_id ? venues.find(v => v.id === normalizeVenueId(booking.venue_id))?.name || '' : ''
        payments.set(key, {
          day, rooms: room === null ? [] : [room], place: venue, who: guestLabel(booking), slip: false,
          purpose: record.purpose, method: paymentMethodLabel(record.method), paidAt: record.paid_at || '', reference: record.reference,
          receipt: record.receipt_number, amount: record.amount, bookingId: booking.id, recordId: record.id,
          bill: groupOf(booking, bookings)[0]?.invoice_number || booking.invoice_number, cancelled, hand: record.by_hand, catering: !!record.catering,
        })
      })
  })

  tabs.forEach(tab => {
    recordsOf(tab.payment_records)
      .forEach(record => {
        const day = hotelDay(record.paid_at)
        if (!day) return
        payments.set('t:' + tab.id + ':' + (record.receipt_number || record.id), {
          day, rooms: [], place: slipNumber(tab), who: tableName(tab), slip: true, purpose: record.purpose, hand: record.by_hand, catering: !!record.catering,
          method: paymentMethodLabel(record.method), paidAt: record.paid_at || '', receipt: record.receipt_number, reference: record.reference,
          amount: record.amount, tabId: tab.id, recordId: record.id,
        })
      })
  })

  return payments
}

function toLine(payment: Payment): MoneyInLine {
  const place = roomList(payment.rooms) || payment.place
  const parts = [payment.who, place, payment.method].filter(Boolean)
  if (payment.catering && !parts.some(p => p.toLowerCase().includes('catering'))) {
    parts.splice(1, 0, 'Catering')
  }
  return {
    who: payment.who, place, slip: payment.slip, purpose: payment.purpose, method: payment.method,
    paidAt: payment.paidAt, receipt: payment.receipt, reference: payment.reference, amount: payment.amount,
    bookingId: payment.bookingId, bill: payment.bill, tabId: payment.tabId, recordId: payment.recordId,
    cancelled: payment.cancelled, hand: payment.hand, catering: payment.catering,
    label: parts.join(' · '),
  }
}

/** Every dated payment and the day it landed on, read the way the day's sheet reads them, for All income. */
export function allMoneyIn({ bookings, tabs = [], rooms = [], venues = [] }: Pick<DailyReportInput, 'bookings' | 'tabs' | 'rooms' | 'venues'>): DatedMoneyIn[] {
  return Array.from(gatherPayments(bookings, tabs, rooms, venues).values()).map(payment => ({ ...toLine(payment), day: payment.day }))
}

// The staff's paper ledger forwarded ₱1,107 into 1 Oct 2026, and the carried balance starts there
// (the staff, 2026-11-07): nothing dated before that day reaches a later day's balance.
const LEDGER_START = '2026-10-01'
const OPENING_BALANCE = 1107

const notCash = (method?: string) => { const kind = paymentKind(method); return kind === 'gcash' || kind === 'bank' || kind === 'check' }

/**
 * Build one day's sheet. Pure: every figure comes from the records handed in, so the screen, the printed
 * paper and any later reader of the same day cannot disagree.
 */
export function buildDailyReport(input: DailyReportInput): DailyReport {
  const { date, bookings, tabs = [], expenses = [], handovers = [], categories = [], rooms = [], venues = [] } = input

  const payments = gatherPayments(bookings, tabs, rooms, venues)
  const moneyIn: MoneyInLine[] = Array.from(payments.values())
    .filter(payment => payment.day === date)
    .sort((a, b) => a.paidAt.localeCompare(b.paidAt))
    .map(toLine)

  // Money held with no dated receipt, so no day can claim it. Reported, never dropped in silence.
  let undatedMoney = 0
  let undatedCount = 0
  bookings.forEach(booking => {
    const held = booking.downpayment_paid || 0
    if (held <= 0) return
    // The receipt on a room carries the WHOLE payment, so it is only "dated money" up to this room's own
    // share — comparing against the full amount would read every multi-room booking as overpaid.
    const share = Math.min(held, recordsOf(booking.payment_records).reduce((sum, r) => sum + (r.amount || 0), 0))
    const missing = Math.round((held - share) * 100) / 100
    if (missing > 0) {
      undatedMoney += missing
      undatedCount += 1
    }
  })

  // ── MONEY OUT: every expense dated this day, one line each ───────────────────────────────────────────
  const categoryName = (id: string) => categories.find(c => c.id === id)?.name || 'Other'
  const moneyOut: DailyReportLine[] = expenses
    .filter(expense => expense.expense_date === date)
    .map(expense => {
      const notes = (expense.notes || '').trim()
      const name = categoryName(expense.category_id)
      return { label: notes ? `${name} · ${notes}` : name, amount: expense.amount, outside: !!expense.not_from_cash }
    })

  const totalIn = moneyIn.reduce((sum, line) => (line.cancelled ? sum : sum + line.amount), 0)
  // GCash, bank and cheque money is sales but never cash on hand: it sits in the bank or the e-wallet,
  // or is a cheque still to be cashed, not notes in the drawer (Sebastian, 2026-11-07). It stays in Total Sales and comes off before Cash on hand.
  const totalNotCash = moneyIn.reduce((sum, line) => (!line.cancelled && notCash(line.method) ? sum + line.amount : sum), 0)
  const totalOut = moneyOut.reduce((sum, line) => sum + line.amount, 0)
  // Money taken from somewhere else, not the hotel (Sebastian, 2026-11-14): still spent, so it stays in
  // Total out and the earnings, but the drawer never held it, so it comes off nothing it carries.
  const totalCashOut = moneyOut.reduce((sum, line) => (line.outside ? sum : sum + line.amount), 0)

  // `YYYY-MM-DD` sorts as text, so "before this day" is a plain comparison. From the ledger's first day
  // on, only what came after it counts, on top of the balance the paper forwarded into it.
  const from = date >= LEDGER_START ? LEDGER_START : ''
  const counts = (day: string) => day >= from && day < date
  const inBefore = Array.from(payments.values()).reduce((sum, p) => (counts(p.day) && !p.cancelled && !notCash(p.method) ? sum + p.amount : sum), 0)
    + (from ? OPENING_BALANCE : 0)
  const outBefore = expenses.reduce((sum, e) => (counts(e.expense_date) && !e.not_from_cash ? sum + e.amount : sum), 0)
  // Money handed to the owner is gone from the hotel, so it comes off what is carried over — but it
  // is never in `moneyOut`: the hotel earned it, it did not spend it.
  // Cash added (`kind: 'in'`) is the same row the other way round, so it counts as a hand-over taken back.
  const handedBefore = handovers.reduce((sum, h) => (counts(h.handover_date) ? sum + (h.kind === 'in' ? -h.amount : h.amount) : sum), 0)
  const handedOver: DailyReportLine[] = handovers
    .filter(h => h.handover_date === date && h.kind !== 'in')
    .map(h => ({
      label: ['Cash remitted', h.handed_by ? `by ${h.handed_by}` : '', (h.notes || '').trim()].filter(Boolean).join(' · '),
      amount: h.amount,
    }))
  const totalHandedOver = handedOver.reduce((sum, line) => sum + line.amount, 0)
  const cashAdded: DailyReportLine[] = handovers
    .filter(h => h.handover_date === date && h.kind === 'in')
    .map(h => ({
      label: ['Cash added', h.handed_by ? `by ${h.handed_by}` : '', (h.notes || '').trim()].filter(Boolean).join(' · '),
      amount: h.amount,
    }))
  const totalAdded = cashAdded.reduce((sum, line) => sum + line.amount, 0)
  const broughtForward = Math.round((inBefore - outBefore - handedBefore) * 100) / 100

  return {
    date,
    moneyIn,
    moneyOut,
    totalIn,
    totalOut,
    totalCashOut,
    net: totalIn - totalOut,
    broughtForward,
    handedOver,
    totalHandedOver,
    cashAdded,
    totalAdded,
    totalNotCash,
    cashOnHand: Math.round((broughtForward + totalIn - totalNotCash + totalAdded) * 100) / 100,
    balance: Math.round((broughtForward + totalIn - totalNotCash + totalAdded - totalCashOut - totalHandedOver) * 100) / 100,
    undatedMoney,
    undatedCount,
  }
}
