import { saveOrderChanges } from './orderChanges'
import { supabase } from './supabaseClient'
import { randomUUID } from './helpers'
import { Tab, TabLine } from '../types/tab'
import { PaymentRecord } from '../types/booking'
import { nextTabReceiptNumber, usedReceiptNumbers } from './receiptNumber'
import type { PaymentPatch } from '../components/walk-in/bookingPayment'

// Order slips — the tables are still named `tabs` and `tab_lines` (board card k69);
// what a stay's slips add up to, and paying them, is in `orderSlips.ts`.
// The database is the only home: the browser stores
// that used to mirror tabs and their lines (`l_etoile_tabs_db`,
// `l_etoile_tab_lines_db`) are gone (2026-09-28). A refused write — an order, a
// removed line, a settlement — now throws, so the till says so instead of
// showing food on a tab the database never received.

// Money is kept to whole centavos so a long tab never drifts.
function money(value: number): number {
  return Math.round(Number(value || 0) * 100) / 100
}

// ── Tabs ─────────────────────────────────────────────────────────────────────

export async function getTabs(): Promise<Tab[]> {
  try {
    const { data, error } = await supabase.from('tabs').select('*').order('created_at', { ascending: false })
    if (error) throw error
    if (data) return data as Tab[]
  } catch (err) {
    console.error('Supabase getTabs Error:', err)
  }

  return []
}

/**
 * The guest's open order slip for a booking. A booking has at most one open slip.
 *
 * The database is asked for that one slip. This used to read every slip the hotel has
 * ever had and pick one out, which got slower with every slip written.
 */
export async function getOpenTabForBooking(bookingId: string): Promise<Tab | null> {
  try {
    const { data, error } = await supabase.from('tabs').select('*')
      .eq('booking_id', bookingId).eq('status', 'open').limit(1)
    if (error) throw error
    return (data?.[0] as Tab | undefined) || null
  } catch (err) {
    console.error('Supabase getOpenTabForBooking Error:', err)
    return null
  }
}

/**
 * Every open slip with its lines, a stay's and a diner's alike, in ONE read.
 *
 * The Restaurant screen lists everyone the desk may charge — the guests who are
 * in the hotel and the diners with no room behind them (the trade the owner said
 * is most of it); the diner slips are the ones with no `booking_id`. It used to read
 * every slip ever written and then make one more trip per open slip for its lines,
 * and it does this again after every change on any tablet.
 *
 * **Thrown on failure**, so the screen keeps what it had instead of emptying.
 */
export async function readOpenSlips(): Promise<{ tabs: Tab[]; lines: Record<string, TabLine[]> }> {
  const { data, error } = await supabase.from('tabs').select('*, tab_lines(*)')
    .eq('status', 'open')
    .order('created_at', { ascending: false })
    .order('created_at', { referencedTable: 'tab_lines', ascending: true })
  if (error) throw error
  return slipsApart(data)
}

// A slip read together with its lines, taken apart into the two the screens keep.
function slipsApart(data: unknown): { tabs: Tab[]; lines: Record<string, TabLine[]> } {
  const tabs: Tab[] = []
  const lines: Record<string, TabLine[]> = {}
  for (const row of (data || []) as (Tab & { tab_lines?: TabLine[] })[]) {
    const { tab_lines, ...tab } = row
    tabs.push(tab)
    lines[tab.id] = tab_lines || []
  }
  return { tabs, lines }
}

/**
 * The diners with no room who have not paid, for the front desk: the ones still at their
 * table, and the ones whose bill has been sent over — a billed slip is closed, so it is
 * found by its bill, not by being open. In one read. **Thrown on failure.**
 */
export async function readDinerSlips(): Promise<{ tabs: Tab[]; lines: Record<string, TabLine[]> }> {
  const { data, error } = await supabase.from('tabs').select('*, tab_lines(*)')
    .is('booking_id', null)
    .is('paid_at', null)
    .or('status.eq.open,billed_at.not.is.null')
    .order('created_at', { ascending: false })
    .order('created_at', { referencedTable: 'tab_lines', ascending: true })
  if (error) throw error
  return slipsApart(data)
}

/**
 * Opens an order slip, or hands back the one already open for that booking.
 *
 * **A stay holds several slips, one open at a time** (the staff's feedback, 2026-10-04):
 * a slip stays open until it is paid, and the next order after that starts a new one
 * with its own number. A closed slip is never opened again — it used to be, which is
 * why food a guest had already paid for stayed on the Restaurant screen.
 */
export async function openTab(input: {
  bookingId?: string
  label?: string
  tableLabel?: string
  openedBy?: string
}): Promise<Tab> {
  if (input.bookingId) {
    const existing = await getOpenTabForBooking(input.bookingId)
    if (existing) return existing
  }
  const now = new Date().toISOString()
  const tab: Tab = {
    id: randomUUID(),
    booking_id: input.bookingId,
    label: input.label?.trim() || undefined,
    table_label: input.tableLabel?.trim() || undefined,
    status: 'open',
    opened_at: now,
    opened_by: input.openedBy?.trim() || undefined,
    created_at: now,
  }

  const { data, error } = await supabase.from('tabs').insert(tab).select().single()
  if (error) throw error
  return data as Tab
}

export async function closeTab(tabId: string): Promise<void> {
  const closed_at = new Date().toISOString()
  const { error } = await supabase.from('tabs').update({ status: 'closed', closed_at }).eq('id', tabId)
  if (error) throw error
}

/**
 * The bill goes to the front desk (Sebastian, 2026-10-05: "send bill to front desk maybe
 * after the guests finish eating or asks for a bill").
 *
 * It is how tills work wherever guests pay at a cashier: the bill being asked for is a
 * step of its own. The slip is stamped, closed to more orders and off the Restaurant
 * screen, and the front desk has it — under "Diners to pay" for a diner, on the room's
 * bill for a guest, whose next order starts a new slip. The kitchen still cooks anything
 * it was given: its list does not look at whether a slip is open.
 */
export async function billOutTab(tabId: string): Promise<void> {
  const now = new Date().toISOString()
  const { error } = await supabase.from('tabs')
    .update({ status: 'closed', closed_at: now, billed_at: now })
    .eq('id', tabId).eq('status', 'open')
  if (error) throw error
}

/**
 * **Pay later** (Sebastian, 2026-11-17): many diners eat and do not pay at once, and their slips sat
 * on the tables or under "Diners to pay" for weeks. The bill is sent over like any other, closed and
 * off the tables, but onto the front desk's quiet Pay later list under the name of who pays.
 */
export async function payLaterTab(tabId: string, name: string): Promise<void> {
  const now = new Date().toISOString()
  const who = name.trim()
  const { error } = await supabase.from('tabs')
    .update({ status: 'closed', closed_at: now, billed_at: now, pay_later_at: now, ...(who ? { label: who } : {}) })
    .eq('id', tabId).eq('status', 'open')
  if (error) throw error
}

/** The names already on the Pay later list, with what each owes — so the same person is picked again, not typed twice. */
export async function readPayLaterNames(): Promise<{ name: string; owed: number }[]> {
  const { data, error } = await supabase.from('tabs').select('label, payment_records, tab_lines(amount)')
    .not('pay_later_at', 'is', null).is('paid_at', null)
  if (error) throw error
  const owed = new Map<string, number>()
  for (const t of data || []) {
    const name = (t.label || '').trim()
    const left = slipLeft(t.tab_lines as TabLine[], t.payment_records as PaymentRecord[])
    // A removed slip has no rows left and is no longer on the list.
    if (!name || left <= 0) continue
    owed.set(name, (owed.get(name) || 0) + left)
  }
  return [...owed].map(([name, owed]) => ({ name, owed }))
}

/** What is still to pay on a slip: its lines less every payment and discount already taken. */
export function slipLeft(lines: Pick<TabLine, 'amount'>[] | null | undefined, records: PaymentRecord[] | null | undefined): number {
  const total = (lines || []).reduce((s, l) => s + Number(l.amount || 0), 0)
  const paid = (records || []).reduce((s, r) => s + Number(r.amount || 0) + Number(r.discount || 0), 0)
  return Math.max(0, money(total - paid))
}

/**
 * Money towards someone's Pay later slips, all of it or part (Sebastian, 2026-11-17: "add a partial
 * payment"). One receipt number for what was handed over; it fills the oldest slip first, so each slip
 * holds its own share and a slip paid off is marked paid. Hands back the whole payment, for its receipt.
 */
export async function payTowards(input: {
  slips: { tab: Tab; lines: TabLine[] }[]
  amount: number
  method: string
  reference?: string
}): Promise<PaymentRecord> {
  const paid_at = new Date().toISOString()
  const receipt_number = nextTabReceiptNumber(await usedReceiptNumbers())
  const whole: PaymentRecord = {
    id: randomUUID(), amount: money(input.amount), method: input.method,
    reference: input.reference?.trim() || undefined, paid_at, receipt_number,
  }
  let rest = whole.amount
  const oldest = [...input.slips].sort((a, b) => (a.tab.created_at || '').localeCompare(b.tab.created_at || ''))
  for (const { tab, lines } of oldest) {
    if (rest <= 0) break
    const left = slipLeft(lines, tab.payment_records)
    if (left <= 0) continue
    const share = money(Math.min(left, rest))
    rest = money(rest - share)
    const records = [...(tab.payment_records || []), { ...whole, id: randomUUID(), amount: share }]
    const done = share >= left
    const { error } = await supabase.from('tabs')
      .update({ payment_records: records, ...(done ? { paid_at, paid_receipt_number: receipt_number } : {}) })
      .eq('id', tab.id)
    if (error) throw error
  }
  return whole
}

/**
 * A table's bill goes onto a room (Sebastian, 2026-10-05: "not all guests want their bills
 * added to the rooms"). A guest with a room sits at a table like anybody else, so a table
 * is not tied to a room while the order is taken; the room is given here, when the bill
 * comes and the guest asks for it. The slip is closed and joins that stay's slips, to be
 * paid at the front desk any time before check-out.
 */
export async function billToRoom(tabId: string, bookingId: string): Promise<void> {
  const now = new Date().toISOString()
  const { error } = await supabase.from('tabs')
    .update({ booking_id: bookingId, status: 'closed', closed_at: now, billed_at: now })
    .eq('id', tabId).eq('status', 'open')
  if (error) throw error
}

/** A bill sent by mistake: the slip goes back to the restaurant, open for more orders. Never a paid one. */
export async function sendBackTab(tabId: string): Promise<void> {
  const { error } = await supabase.from('tabs')
    .update({ status: 'open', closed_at: null, billed_at: null })
    .eq('id', tabId).is('paid_at', null)
  if (error) throw error
}

// ── Lines ────────────────────────────────────────────────────────────────────

// A line is put on a slip, counted up or down, and taken off again by the database
// function `apply_order_changes` — see `orderChanges.ts`. The tablet used to do each
// step itself, one trip at a time.

/**
 * Every line on every tab, read once (k69, part E).
 *
 * The Earnings Report needs the food money for a period across the whole hotel —
 * the stay tabs and the walk-in tabs together — and reading them tab by tab would
 * be one query per table on every filter change.
 */
export async function getAllTabLines(): Promise<TabLine[]> {
  try {
    const { data, error } = await supabase.from('tab_lines').select('*').order('created_at', { ascending: true })
    if (error) throw error
    if (data) return data as TabLine[]
  } catch (err) {
    console.error('Supabase getAllTabLines Error:', err)
  }

  return []
}

/**
 * "Send to kitchen" was tapped: everything on these lines has now been given to it, and
 * shows on the kitchen's screen.
 *
 * One trip for the whole slip, as the lines stood when it was tapped — a dish another
 * tablet added a moment later stays new.
 */
export async function markLinesSent(lines: TabLine[]): Promise<void> {
  const fresh = lines.filter(l => Number(l.sent_qty || 0) < Number(l.qty || 0))
  if (fresh.length === 0) return
  const { error } = await supabase.rpc('mark_order_lines_sent', {
    p_lines: fresh.map(l => ({ id: l.id, qty: Number(l.qty || 0) })),
  })
  if (error) throw error
}

/**
 * The cook has cooked these: each line's cooked count becomes `qty`. It can be lowered
 * again, which is how a wrong tap on the kitchen's screen is put back — but never below
 * what has already been served, and never above what the kitchen was given.
 */
export async function markLinesReady(lines: { id: string; qty: number }[]): Promise<void> {
  if (lines.length === 0) return
  const { error } = await supabase.rpc('mark_order_lines_ready', { p_lines: lines })
  if (error) throw error
}

/** The cooked food on these lines has been carried to the guest. */
export async function markLinesServed(lines: TabLine[]): Promise<void> {
  const waiting = lines.filter(l => Number(l.served_qty || 0) < Number(l.ready_qty || 0))
  if (waiting.length === 0) return
  const { error } = await supabase.rpc('mark_order_lines_served', {
    p_lines: waiting.map(l => ({ id: l.id, qty: Number(l.ready_qty || 0) })),
  })
  if (error) throw error
}

// ── Money ────────────────────────────────────────────────────────────────────

/** What the tab adds to the guest's bill, summed across its lines. */
export function tabTotal(lines: TabLine[]): number {
  return money(lines.reduce((sum, line) => sum + Number(line.amount || 0), 0))
}

// ── Settling a tab (k69, part C) ─────────────────────────────────────────────

/**
 * A tab's total, read fresh and **thrown on failure** — for the one caller that
 * writes the figure into a booking's balance. `getTabLines` answers `[]` when the
 * read fails, and an empty answer there would take the guest's food off their bill.
 */
export async function readTabLines(tabId: string): Promise<TabLine[]> {
  const { data, error } = await supabase.from('tab_lines').select('*').eq('tab_id', tabId).order('created_at', { ascending: true })
  if (error) throw error
  return (data || []) as TabLine[]
}

export async function readTabTotal(tabId: string): Promise<number> {
  const { data, error } = await supabase.from('tab_lines').select('amount').eq('tab_id', tabId)
  if (error) throw error
  return money((data || []).reduce((sum, l) => sum + Number(l.amount || 0), 0))
}

/**
 * Takes the money for a tab and closes it: one numbered receipt, and the tab
 * leaves the open list. A walk-in settles what they ran up, so the amount is the
 * tab's own total, never typed.
 *
 * The receipt number comes from `nextTabReceiptNumber` — a diner with no booking
 * has no check-in month to borrow.
 */
export async function settleTab(input: {
  tab: Tab
  amount: number
  method: string
  reference?: string
  preparedBy?: string
  /** Pesos taken off the slip at the desk; `amount` is already less it. */
  discount?: number
  /** What the discount was for: `Senior citizen (20%)`. */
  discountNote?: string
  /** A paper slip logged on a later day is paid on the day it was written (`savePaperSlip`). */
  paidAt?: string
}): Promise<PaymentRecord> {
  const record: PaymentRecord = {
    id: randomUUID(),
    amount: money(input.amount),
    method: input.method,
    reference: input.reference?.trim() || undefined,
    paid_at: input.paidAt || new Date().toISOString(),
    prepared_by: input.preparedBy?.trim() || undefined,
    receipt_number: nextTabReceiptNumber(await usedReceiptNumbers()),
    discount: input.discount ? money(input.discount) : undefined,
    discount_note: input.discount && input.discountNote ? input.discountNote : undefined,
  }
  const records = [...(input.tab.payment_records || []), record]
  const closed_at = new Date().toISOString()

  const { error } = await supabase
    .from('tabs')
    .update({
      payment_records: records, status: 'closed', closed_at,
      paid_at: record.paid_at, paid_receipt_number: record.receipt_number,
    })
    .eq('id', input.tab.id)
  if (error) throw error
  return record
}

/**
 * **A restaurant sale written by hand in Cash Flow** (#19, Sebastian, 2026-10-30: "since the
 * restaurant isn't fully done yet, we need an alternative method of adding restaurant orders").
 * It is an order slip already paid: one line with what was written, served and counted, so it
 * never reaches the kitchen, takes nothing off the shelf (no menu dish), gets its OS number from
 * the database like any slip, opens its receipt from Money in and counts in the Earnings report.
 * Built here so the screen can show it at once; `saveHandSale` writes it.
 */
export function handSale(input: { note: string; amount: number; method: string; reference?: string; paidAt: string; plain?: boolean; catering?: boolean }): { tab: Tab; line: TabLine | null } {
  const amount = money(input.amount)
  const record: PaymentRecord = {
    id: randomUUID(), amount, method: input.method, reference: input.reference?.trim() || undefined,
    paid_at: input.paidAt, purpose: input.plain && !input.catering ? undefined : input.note.trim() || undefined, by_hand: true,
    ...(input.catering ? { catering: true } : {}),
  }
  const tab: Tab = {
    id: randomUUID(), label: input.catering ? 'Catering' : input.plain ? input.note.trim() || 'Money in' : 'Restaurant', status: 'closed',
    opened_at: input.paidAt, closed_at: input.paidAt, billed_at: input.paidAt, paid_at: input.paidAt,
    created_at: input.paidAt, payment_records: [record],
  }
  const line: TabLine = {
    id: randomUUID(), tab_id: tab.id, description: input.note.trim() || 'Restaurant sale', qty: 1,
    unit_price: amount, amount, kind: 'charge', sent_qty: 1, ready_qty: 1, served_qty: 1, created_at: input.paidAt,
  } as TabLine
  // Money in linked to nothing (Sebastian, 2026-10-30: "if there isn't a booking for a payment, it should just be a
  // normal payment") is the same paid slip with no line on it: no OS number, nothing in the restaurant's sales.
  return { tab, line: input.plain || input.catering ? null : line }
}

/**
 * **A slip's payment fixed from Money in** (Sebastian, 2026-11-01). The receipt keeps its number and the
 * old figures go in `fixes`, as on a bill. A sale written by hand is nothing but that payment, so its one
 * line follows the new figure and words; a real diner's lines are what they ate and keep their prices.
 * Built here so the screen can show it at once; `saveTabFix` writes it.
 */
export function withFixedTabPayment(tab: Tab, recordId: string, patch: PaymentPatch, at: string, label?: string): Tab {
  const records = (tab.payment_records || []).map(r => (r.id !== recordId ? r : {
    ...r, ...patch,
    fixes: [...(r.fixes || []), { amount: Number(r.amount || 0), method: r.method, reference: r.reference, purpose: r.purpose, paid_at: r.paid_at, at }],
  }))
  const fixed = records.find(r => r.id === recordId)
  return {
    ...tab,
    payment_records: records,
    ...(label !== undefined ? { label } : {}),
    // The slip's own paid day goes with its payment.
    ...(patch.paid_at && fixed && (fixed.receipt_number === tab.paid_receipt_number || !tab.paid_receipt_number) ? { paid_at: patch.paid_at } : {}),
  }
}

/** Writes a slip after a fix (or an undo), and a hand-written sale's one line with it. */
export async function saveTabFix(tab: Tab, recordId: string): Promise<void> {
  const { error } = await supabase.from('tabs')
    .update({ payment_records: tab.payment_records, label: tab.label, paid_at: tab.paid_at })
    .eq('id', tab.id)
  if (error) throw error
  const record = tab.payment_records?.find(r => r.id === recordId)
  if (!record?.by_hand) return
  const amount = money(record.amount)
  const { error: lineError } = await supabase.from('tab_lines')
    .update({ description: record.purpose || 'Restaurant sale', unit_price: amount, amount })
    .eq('tab_id', tab.id)
  if (lineError) throw lineError
}

/**
 * **A slip's payment removed from Money in** (Sebastian, 2026-11-03: "staff should be able to delete a
 * payment in the money in when editing"). A sale written by hand is nothing but that payment, so the
 * slip goes with it; a real diner's slip is unpaid again and waits under "Diners to pay".
 * `null` means the slip itself is gone.
 */
export function withoutTabPayment(tab: Tab, recordId: string): Tab | null {
  const record = tab.payment_records?.find(r => r.id === recordId)
  if (!record) return tab
  if (record.by_hand) return null
  const left = (tab.payment_records || []).filter(r => r.id !== recordId)
  const unpaid = !tab.paid_receipt_number || tab.paid_receipt_number === record.receipt_number
  return { ...tab, payment_records: left, ...(unpaid ? { paid_at: null, paid_receipt_number: null } : {}) } as Tab
}

/** Writes what `withoutTabPayment` built: the slip without its payment, or no slip at all. */
export async function saveTabRemoval(tab: Tab, after: Tab | null): Promise<void> {
  // anon cannot delete a slip (a delete it may not make returns no error and removes nothing), so a
  // hand-written sale goes through `remove_hand_sale`, which deletes only those.
  if (after === null) {
    const { error } = await supabase.rpc('remove_hand_sale', { p_tab_id: tab.id })
    if (error) throw error
    return
  }
  const { error } = await supabase.from('tabs')
    .update({ payment_records: after.payment_records, paid_at: after.paid_at, paid_receipt_number: after.paid_receipt_number })
    .eq('id', tab.id)
  if (error) throw error
}

/**
 * Deletes/voids an order slip cleanly: removes all charge lines via `apply_order_changes`
 * so stock is returned to inventory, deletes any leftover correction/discount rows, and
 * clears payment/pay-later markers on the tab.
 */
export async function voidOrderSlip(tab: Tab, lines: TabLine[]): Promise<{ stockProblem: boolean }> {
  const at = new Date().toISOString()
  let stockProblem = false
  const chargeLines = lines.filter(l => l.kind === 'charge')
  if (chargeLines.length > 0) {
    const res = await saveOrderChanges({
      tabId: tab.id,
      changes: chargeLines.map(l => ({
        lineId: l.id,
        menuItemId: l.menu_item_id || null,
        description: l.description,
        unitPrice: Number(l.unit_price || 0),
        delta: -Number(l.qty || 0),
        other: !!l.other_charge,
        remove: true,
        served: true,
        at,
      })),
    })
    stockProblem = res.stockProblem
  }

  const { error: lineErr } = await supabase.from('tab_lines').delete().eq('tab_id', tab.id)
  if (lineErr) throw lineErr

  const { error } = await supabase
    .from('tabs')
    .update({
      status: 'closed',
      closed_at: at,
      billed_at: null,
      pay_later_at: null,
      paid_at: null,
      paid_receipt_number: null,
      payment_records: [],
    })
    .eq('id', tab.id)
  if (error) throw error

  return { stockProblem }
}

/** Writes a hand-written sale with a fresh receipt number, and hands back the slip as saved. */
export async function saveHandSale(sale: { tab: Tab; line: TabLine | null }): Promise<Tab> {
  const [record] = sale.tab.payment_records || []
  const numbered = { ...record, receipt_number: nextTabReceiptNumber(await usedReceiptNumbers()) }
  const tab = { ...sale.tab, payment_records: [numbered], paid_receipt_number: numbered.receipt_number }
  const { error } = await supabase.from('tabs').insert(tab)
  if (error) throw error
  const { error: lineError } = sale.line ? await supabase.from('tab_lines').insert({ ...sale.line, sent_at: sale.line.created_at }) : { error: null }
  if (lineError) {
    await supabase.from('tabs').delete().eq('id', tab.id)
    throw lineError
  }
  const { data } = await supabase.from('tabs').select('*').eq('id', tab.id).single()
  return (data as Tab) || tab
}
/**
 * **A paper order slip copied in after the fact** (Sebastian, 2026-11-11: the restaurant takes orders on
 * paper and the staff record them later). It is a real order slip, saved the way the tablet saves one
 * (`apply_order_changes`, so a menu dish takes its stock off the shelf and the slip gets its OS number),
 * then counted as given, cooked and served at once — the food is long eaten. It ends one of two ways:
 * paid now (a receipt, like a diner paying at the desk) or onto a guest's bill (like "Send bill" → room).
 */
export async function savePaperSlip(input: {
  label: string
  dishes: { menuItemId?: string | null; name: string; price: number; qty: number }[]
  /** Paid now: how, and the moment it counts as paid. */
  paid?: { method: string; at: string }
  /** One or more payments recorded on the slip (supports partial & split payments). */
  payments?: { amount: number; method: string; reference?: string; at?: string }[]
  /** Total discount amount in pesos taken off the slip. */
  discount?: number
  /** Discount description, e.g. `Senior citizen (20%)`. */
  discountNote?: string
  /** Or onto this booking's bill. */
  bookingId?: string
  /** Or onto the front desk's Pay later list, under `label` (Sebastian, 2026-11-17: "add a pay later for the paper slip"). */
  later?: boolean
}): Promise<{ tab: Tab; total: number; receipt?: string }> {
  const at = new Date().toISOString()
  // Opened first, as a table is: `apply_order_changes` writes only to a slip that is there.
  const tab = await openTab({ label: input.label })
  const saved = await saveOrderChanges({
    tabId: tab.id,
    changes: input.dishes.map(d => ({
      lineId: randomUUID(), menuItemId: d.menuItemId || null, description: d.name, unitPrice: d.price, delta: d.qty, at,
    })),
  }).catch(async e => { await closeTab(tab.id).catch(() => {}); throw e })   // no empty slip left open on the tables
  // ponytail: three trips, so the kitchen's screen may show the dishes for a blink before they count as cooked.
  // One database function that writes them served in one go, if the cook ever notices.
  await markLinesSent(saved.lines)
  await markLinesReady(saved.lines.map(l => ({ id: l.id, qty: Number(l.qty || 0) })))
  await markLinesServed(saved.lines.map(l => ({ ...l, ready_qty: l.qty })))
  const rawTotal = tabTotal(saved.lines)
  const disc = money(Math.min(rawTotal, Math.max(0, Number(input.discount || 0))))
  const total = money(Math.max(0, rawTotal - disc))

  if (input.bookingId) {
    if (disc > 0) {
      const { error: discErr } = await supabase.from('tab_lines').insert({
        id: randomUUID(),
        tab_id: saved.tab.id,
        description: input.discountNote?.trim() || 'Discount',
        qty: 1,
        unit_price: -disc,
        amount: -disc,
        kind: 'correction',
        other_charge: true,
        sent_qty: 1,
        ready_qty: 1,
        served_qty: 1,
        sent_at: at,
        created_at: at,
      })
      if (discErr) throw discErr
    }
    await billToRoom(saved.tab.id, input.bookingId)
    return { tab: saved.tab, total }
  }

  if (input.payments && input.payments.length > 0) {
    const used = [...(await usedReceiptNumbers())]
    const records: PaymentRecord[] = input.payments.map((p, idx) => {
      const rn = nextTabReceiptNumber(used)
      used.push(rn)
      return {
        id: randomUUID(),
        amount: money(p.amount),
        method: p.method,
        reference: p.reference?.trim() || undefined,
        paid_at: p.at || at,
        receipt_number: rn,
        ...(idx === 0 && disc > 0 ? { discount: disc, discount_note: input.discountNote?.trim() || undefined } : {}),
      }
    })
    const paidSum = money(records.reduce((s, r) => s + Number(r.amount || 0), 0))
    const settled = paidSum >= total
    const last = records[records.length - 1]
    const now = new Date().toISOString()
    const { error } = await supabase.from('tabs').update({
      payment_records: records,
      status: 'closed',
      closed_at: now,
      billed_at: now,
      ...(settled
        ? { paid_at: last.paid_at, paid_receipt_number: last.receipt_number }
        : { pay_later_at: now }),
    }).eq('id', saved.tab.id)
    if (error) throw error
    return { tab: saved.tab, total, receipt: last.receipt_number }
  }

  if (input.later || (input.payments && input.payments.length === 0 && !input.paid)) {
    await payLaterTab(saved.tab.id, input.label)
    if (disc > 0) {
      const discRecord: PaymentRecord = {
        id: randomUUID(),
        amount: 0,
        method: 'Discount',
        paid_at: at,
        discount: disc,
        discount_note: input.discountNote?.trim() || undefined,
      }
      const { error } = await supabase.from('tabs').update({ payment_records: [discRecord] }).eq('id', saved.tab.id)
      if (error) throw error
    }
    return { tab: saved.tab, total }
  }

  const record = await settleTab({
    tab: saved.tab,
    amount: total,
    method: input.paid?.method || 'Cash',
    paidAt: input.paid?.at,
    discount: disc > 0 ? disc : undefined,
    discountNote: disc > 0 ? input.discountNote?.trim() || undefined : undefined,
  })
  return { tab: saved.tab, total, receipt: record.receipt_number }
}

/**
 * Today's logged restaurant slips (walk-in paid, walk-in partial/later, and room-charged),
 * newest first, excluding hand-written Cash Flow sales and empty tabs.
 */
export async function readTodaySlips(dayIso: string): Promise<{ tab: Tab; lines: TabLine[] }[]> {
  const startIso = new Date(dayIso + 'T00:00:00').toISOString()
  const { data, error } = await supabase
    .from('tabs')
    .select('*, tab_lines(*)')
    .gte('opened_at', startIso)
    .order('created_at', { ascending: false })
    .order('created_at', { referencedTable: 'tab_lines', ascending: true })
  if (error) throw error

  const out: { tab: Tab; lines: TabLine[] }[] = []
  for (const row of (data || []) as (Tab & { tab_lines?: TabLine[] })[]) {
    const { tab_lines, ...tab } = row
    const own = tab_lines || []
    if (own.length === 0) continue
    const records = tab.payment_records || []
    if (records.length > 0 && records.every(r => r.by_hand)) continue
    out.push({ tab, lines: own })
  }
  return out
}
