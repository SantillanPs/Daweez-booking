// New and changed features mark themselves where they live, in place of "What's new" (Sebastian,
// 2026-11-05: "add indicators from now on for features with updates or new features instead of using
// the what's new"; the "New feature marks" mock, option B in gold, "only on the feature"). The feature
// wears a NEW tag and one tap on it clears the tag on this device. The staff share devices and have no logins, so what a device has been shown is kept in its
// localStorage.
import { useSyncExternalStore } from 'react'

export interface NewFeature {
  id: string
  /** The day it went live, `YYYY-MM-DD`. Its marks go by themselves after `DAYS`, tapped or not. */
  since: string
}

/**
 * **Every update the staff can see adds one here, in the same push to `main`**, and its
 * feature wears `<NewTag id=… />` and calls `markSeen(id)` when tapped.
 */
export const NEW_FEATURES: NewFeature[] = [
  // Website and Messenger booking requests pop up right away across the app instead of waiting in the bell (`BookingRequestsHost`, `RequestPanel`).
  { id: 'request-auto-popup', since: '2026-12-07' },
  // Airbnb inquiries ring the requests bell, read from Airbnb's emails; the panel's Reply on Airbnb opens the chat.
  { id: 'airbnb-inquiries', since: '2026-12-02' },
  // A short stay's check-in time is typed on the bill, and the stay holds every half to its leave time
  // (`StartTime`, the "Short stay start time" mock, option C). Took over 'short-stay-halves' the same day.
  { id: 'short-stay-time', since: '2026-12-02' },
  // A booking request: the money is found first (the last 4 of its reference), then Confirm & book books it at once, Confirm on this booking
  // joins a booking the desk already made, and Confirm only tells the guest without booking (`RequestPanel`).
  { id: 'request-confirm', since: '2026-11-27' },
  // A booking request's stay as a ticket: in, nights, out and the room, an icon on each fact (`RequestPanel`).
  { id: 'request-ticket', since: '2026-11-27' },
  // A website request: every room it asks for, when the guest arrives, and the day a guest paying at the hotel comes to pay (`RequestPanel`).
  { id: 'request-pay-day', since: '2026-11-26' },
  // The bill's Breakfast dates: each morning is tapped on or off, so a stay can skip a day (`MorningPick`).
  { id: 'breakfast-mornings', since: '2026-11-23' },
  // The bill's Breakfast dates: each morning is tapped on or off, so a stay can skip a day (`MorningPick`).
  { id: 'breakfast-mornings', since: '2026-11-23' },
  // Catering on a venue's bill: "+ Catering" writes a meal as heads × a price a head, under its own band (`AddCatering`).
  { id: 'catering', since: '2026-11-21' },
  // Pay later: the restaurant's Send bill can put a bill on the front desk's list under a name (`BillPicker`),
  // and the desk's Pay later button takes it, all at once or a bit at a time (`restaurant/PayLater`).
  { id: 'pay-later', since: '2026-11-17' },
  { id: 'desk-pay-later', since: '2026-11-17' },
  // A slip on Pay later with no money on it is removed from under Receive (`PayLaterModal`).
  { id: 'pay-later-remove', since: '2026-11-18' },
  // The paper slip redrawn, and Later among its ways to pay (`restaurant/PaperSlip`).
  { id: 'paper-slip-later', since: '2026-11-17' },
  // A room's order slip not paid yet is fixed from its number on the bill, and from Restaurant → History (`RoomSlipFix`).
  { id: 'fix-room-slip', since: '2026-11-17' },
  // The request panel kept to the one job: the guest, the money to find, Confirm or Remove (`RequestPanel`).
  { id: 'request-simple', since: '2026-11-19' },
  // Where bookings came from: a bar in Cash Flow's month and year (`SourceBar`); the pills wear the website's or Messenger's mark.
  { id: 'booking-sources', since: '2026-11-19' },
  // The eye beside the request bell hides the requests' ghost pills, so their dates can be booked (`RequestBell`).
  { id: 'request-hide', since: '2026-11-15' },
  // The front desk switches the guests' chat bot off and on from the calendar's top line (`ChatBotSwitch`).
  { id: 'chat-bot-switch', since: '2026-11-15' },
  // The printed bill: the hotel's name steps clear of the corner hole punch, the address in short lines
  // (`BrandHeader`). Took over the Print button's `bill-paper-tight` tag.
  { id: 'bill-punch-corner', since: '2026-11-14' },
  // Cash Flow → Money out: one line each on Money in's columns, sorted by Time, Item, For or Amount from its headings
  // (`DayMoney`; For keeps a category together and puts it in front). Took over the ledger's own tag the same day.
  { id: 'money-out-sort', since: '2026-11-14' },
  // Cash Flow → Money out: an expense ticked "Not from daily cash flow" does not come off the cash on hand (`OutsideSwitch`).
  { id: 'expense-outside', since: '2026-11-14' },
  // Cash Flow → Money out: the expense line's pill shows what comes off the cash on hand, and the totals follow the line as it is typed (`OutsideSwitch`).
  { id: 'expense-cash-pill', since: '2026-11-23' },
  // Inventory: the logbook, Kitchen and Hotel books, stock in from the receipt, amounts typed over as the check (`InventoryBook`).
  { id: 'inventory-logbook', since: '2026-11-14' },
  // Cash Flow → Money out: the expense line's pill shows what comes off the cash on hand, and the totals follow the line as it is typed (`OutsideSwitch`).
  { id: 'expense-cash-pill', since: '2026-11-23' },
  // Cash Flow → Money in: each way's total folded behind "Total in", opened by a tap (`TotalIn` in `DayMoney`).
  { id: 'ways-folded', since: '2026-11-14' },
  // Cash Flow: the links under the day are chips, the two cash ones in green and gold (`ExpensesTab`).
  { id: 'cash-flow-chips', since: '2026-11-14' },
  // Cash Flow → Money in: one line each, the amount in its way's colour, columns that sort, each way's total (`DayMoney`).
  { id: 'money-in-ledger', since: '2026-11-13' },
  // The booking panel says "Paid too much" with a green minus when a bill has received more than it comes to (`ExtendStayModal`).
  { id: 'panel-overpaid', since: '2026-11-14' },
  // An agency's bill is worked on like a guest's: room extras, Sub-total, payments, Amount due (`NewBookingBill`).
  { id: 'agency-bill-same', since: '2026-11-14' },
  // Diners to pay: the front desk takes orders off a diner's slip, one by its bin or all at once (`DinerPayModal`).
  { id: 'desk-remove-orders', since: '2026-11-13' },
  // The calendar's search is an open field on its top line, not a button that opens one (`CalendarSearch`).
  { id: 'search-field', since: '2026-11-12' },
  // Restaurant → Orders: "Remove all orders" under a table's slip takes every dish off at once (`OrderSlipPanel`).
  { id: 'remove-all-orders', since: '2026-11-12' },
  // Guests asking for a room (Messenger, WhatsApp, the website): a gold bell and a dashed gold pill on the calendar (`RequestBell`).
  { id: 'booking-requests', since: '2026-11-14' },
  // The big figures (Total cash on hand, the bill's Amount due, the booking panel's) roll digit by digit (`CountPeso`).
  { id: 'rolling-totals', since: '2026-11-12' },
  // An agency's bill takes discounts like a guest's, from its "Add" (`NewBookingBill`).
  { id: 'diner-discount-note', since: '2026-11-12' },
  { id: 'agency-discount', since: '2026-11-12' },
  // Restaurant → Orders → Paper slip: a paper order slip copied in after the fact, paid now or onto a guest's bill (`PaperSlip`).
  { id: 'paper-slip', since: '2026-11-12' },
  // The bill's Discounts say each thing once: the names when folded, no "Discount" on every line (`NewBookingBill`).
  { id: 'bill-discounts-lean', since: '2026-11-11' },
  // Restaurant → History: a diner's paid slip has a Paid step whose receipt number opens its receipt (`RestaurantHistory`).
  { id: 'history-receipt', since: '2026-11-09' },
  // A room on the bill is taken off by the trash can beside its name, always shown (`NewBookingBill`).
  { id: 'room-trash', since: '2026-11-06' },
  // A group's printed bill fits one A5 sheet: alike rooms on one row, one Dates column, the extras beside
  // the totals, the discount and payments grouped by them (`foldAlikeRooms`, `PaperExtras`, `InvoiceDocument`).
  // A discount or payment is taken off on the bill by its bin, and stays struck through with Undo until
  // the bill closes; one alone is one plain line, the totals on one grid (`RemoveBin`, `GoneLine` in `FixPayment`).
  { id: 'bill-remove', since: '2026-11-06' },
  // A payment's receipt on the bill shows only its number, the ref. no., Print and Email (`FixPayment`).
  { id: 'receipt-slim', since: '2026-11-06' },
  // Today's money: a merged line says "N items", and a Money out one is titled by what it was for (`ExpenseGroup`,
  // `PaymentGroup` in `DayMoney`). It took over 'table-groups' (a table's slips as one line, the same day).
  { id: 'group-items', since: '2026-11-06' },
  // An agency's or institution's bill with money taken on it says what is left, not the whole Total (`NewBookingBill`).
  { id: 'agency-paid-due', since: '2026-11-05' },
  // Restaurant → History: each order slip's orders, serves and where its bill went (`RestaurantHistory`).
  // Renewed the same day for its stronger, lined-up icons, so a tablet that already tapped it sees the tag again.
  { id: 'restaurant-history-2', since: '2026-11-05' },
  // The day-or-hours chip beside a Gazebo or Garden on the bill (`NewBookingBill`).
  { id: 'venue-length', since: '2026-11-05' },
  // An agency's room and breakfast prices are changed on its bill and kept on the agency (`NewBookingBill`).
  { id: 'agency-prices', since: '2026-11-05' },
  // The agency's own breakfast price in Settings → Agencies (`DirectoryTab`).
  { id: 'agency-breakfast', since: '2026-11-05' },
  // The bill's one "Add" for a discount or a payment, beside the totals (`AddMoney` in `BillDesk`).
  { id: 'bill-add-one', since: '2026-11-06' },
  // Pension House Exclusive is the whole house: its row is on top and its roof covers every room and venue (`ExclusiveRoof`).
  { id: 'exclusive-roof', since: '2026-11-07' },
  // GCash, bank and cheque money comes off before Cash on hand in Today's money's summary (`DayMoney`).
  { id: 'cash-not-gcash', since: '2026-11-07' },
  // A bill that has received more than it comes to shows its Amount due below zero, in green (`over` in `NewBookingBill`).
  { id: 'bill-overpaid', since: '2026-11-07' },
  // Cash Flow's Day · Month · Year: a month or a year is the staff's paper income statement (`MoneyStatement`).
  { id: 'cash-flow-statement', since: '2026-11-14' },
  { id: 'income-lines-open', since: '2026-11-15' },
  // Cash Flow → Month → Booked: the staff's Journal, every bill booked in the month and what it still owes (`MonthJournal`).
  { id: 'month-journal', since: '2026-11-22' },
]

const KEY = 'daweez_new_seen'
const DAYS = 30

function read(): Set<string> {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || '[]')
    return new Set(Array.isArray(v) ? v : [])
  } catch {
    return new Set()
  }
}

let seen = read()
const watchers = new Set<() => void>()

function fresh(f: NewFeature): boolean {
  if (seen.has(f.id)) return false
  const end = new Date(f.since + 'T00:00:00')
  end.setDate(end.getDate() + DAYS)
  return new Date() < end
}

/** The feature was tapped: its tag goes at once. */
export function markSeen(id: string): void {
  if (seen.has(id) || !NEW_FEATURES.some(f => f.id === id)) return
  seen = new Set(seen).add(id)
  try { localStorage.setItem(KEY, JSON.stringify([...seen])) } catch { /* the marks just come back on reload */ }
  watchers.forEach(tell => tell())
}

function useSeen(): Set<string> {
  return useSyncExternalStore(
    tell => {
      watchers.add(tell)
      return () => { watchers.delete(tell) }
    },
    () => seen,
  )
}

/** Whether this feature is still new here. */
export function useIsNew(id: string): boolean {
  useSeen()
  return NEW_FEATURES.some(f => f.id === id && fresh(f))
}
