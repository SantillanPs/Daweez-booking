import { supabase } from './supabaseClient'
import { readAppSetting } from './appSettings'

/**
 * The inventory logbook (Sebastian, 2026-11-12; `docs/why/stock.md`, "The logbook").
 *
 * Two books, the kitchen's and the hotel's, which never share an item.
 * Left page = Stock In (copied from receipt, auto-added to Today's money by default).
 * Right page = Stock Out (From Restaurant `pcs` sales + manual staff entries for `kg` or `pcs`).
 * Every write goes through database functions (`20261114120000_inventory_logbook.sql`,
 * `20261215120000_daily_stock_out_logbook.sql`) so the shelf count, log, and expenses stay together.
 */

export type Book = 'kitchen' | 'hotel'
export type StockUnit = 'kg' | 'pcs'

export interface BookItem {
  id: string
  name: string
  book: Book
  quantity: number
  unit: StockUnit
  checked_at: string | null
  created_at: string
}

export interface StockInLine {
  id: string
  book: Book
  item_id: string
  bought_on: string
  total: number
  amount: number
  unit: StockUnit
  /** It went onto the item's count (bought in the unit the item is counted in). */
  counted: boolean
  /** It put an expense in Today's money. */
  has_expense: boolean
  removed_at: string | null
  created_at: string
}

export interface StockOutLine {
  id: string
  book: Book
  item_id: string
  used_on: string
  amount: number
  unit: StockUnit
  note: string
  counted: boolean
  removed_at: string | null
  created_at: string
}

export interface RestaurantOrderRef {
  ref: string
  dish: string
  qty: number
  at: string
}

export interface RestaurantOutGroup {
  item_id: string
  item_name: string
  unit: StockUnit
  total_qty: number
  orders: RestaurantOrderRef[]
}

export interface StockInInput { item: string; total: number; amount: number; unit: StockUnit }

const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
const unitOf = (u: unknown): StockUnit => (u === 'kg' ? 'kg' : 'pcs')

export async function getBookItems(): Promise<BookItem[]> {
  const { data, error } = await supabase.from('inventory_items').select('*').eq('active', true).order('name')
  if (error) throw error
  return (data || []).map(r => ({
    id: String(r.id), name: String(r.name || ''), book: r.book === 'hotel' ? 'hotel' : 'kitchen',
    quantity: num(r.quantity), unit: unitOf(r.unit), checked_at: r.checked_at ?? null, created_at: String(r.created_at || ''),
  }))
}

const toLine = (r: Record<string, unknown>): StockInLine => ({
  id: String(r.id), book: r.book === 'hotel' ? 'hotel' : 'kitchen', item_id: String(r.item_id),
  bought_on: String(r.bought_on), total: num(r.total), amount: num(r.amount), unit: unitOf(r.unit),
  counted: r.counted === true, has_expense: !!r.expense_id, removed_at: (r.removed_at as string) ?? null, created_at: String(r.created_at || ''),
})

const toOutLine = (r: Record<string, unknown>): StockOutLine => ({
  id: String(r.id), book: r.book === 'hotel' ? 'hotel' : 'kitchen', item_id: String(r.item_id),
  used_on: String(r.used_on), amount: num(r.amount), unit: unitOf(r.unit),
  note: String(r.note || ''), counted: r.counted === true,
  removed_at: (r.removed_at as string) ?? null, created_at: String(r.created_at || ''),
})

// ponytail: the newest 500 lines; page by day if the log ever outgrows that.
export async function getStockIn(): Promise<StockInLine[]> {
  const { data, error } = await supabase.from('stock_in').select('*')
    .order('bought_on', { ascending: false }).order('created_at', { ascending: false }).limit(500)
  if (error) throw error
  return (data || []).map(toLine)
}

export async function getStockOut(): Promise<StockOutLine[]> {
  const { data, error } = await supabase.from('stock_out').select('*')
    .order('used_on', { ascending: false }).order('created_at', { ascending: false }).limit(500)
  if (error) throw error
  return (data || []).map(toOutLine)
}

const call = async <T = unknown>(fn: string, args: Record<string, unknown>): Promise<T> => {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw error
  return data as T
}

/** A receipt's lines, written together. An item not in the book yet is added to it. */
export const writeStockIn = async (book: Book, boughtOn: string, lines: StockInInput[]) =>
  ((await call<Record<string, unknown>[]>('write_stock_in', { p_book: book, p_bought_on: boughtOn, p_lines: lines })) || []).map(toLine)

export const removeStockIn = (id: string) => call('remove_stock_in', { p_id: id })
export const restoreStockIn = (id: string) => call('restore_stock_in', { p_id: id })
export const fixStockIn = (id: string, f: { total: number; amount: number; unit: StockUnit; bought_on: string }) =>
  call('fix_stock_in', { p_id: id, p_total: f.total, p_amount: f.amount, p_unit: f.unit, p_bought_on: f.bought_on })

/** A manual Stock Out entry on the right page. */
export const writeStockOut = async (book: Book, itemId: string, usedOn: string, amount: number, unit: StockUnit, note: string) =>
  toOutLine(await call<Record<string, unknown>>('write_stock_out', {
    p_book: book, p_item_id: itemId, p_used_on: usedOn, p_amount: amount, p_unit: unit, p_note: note,
  }))

export const fixStockOut = async (id: string, f: { amount: number; note: string; used_on?: string }) =>
  toOutLine(await call<Record<string, unknown>>('fix_stock_out', {
    p_id: id, p_amount: f.amount, p_note: f.note, ...(f.used_on ? { p_used_on: f.used_on } : {}),
  }))

export const removeStockOut = (id: string) => call('remove_stock_out', { p_id: id })
export const restoreStockOut = (id: string) => call('restore_stock_out', { p_id: id })

/** Restaurant auto-deducted items for a given day (Kitchen book). */
export async function getRestaurantStockOut(day: string): Promise<RestaurantOutGroup[]> {
  const rows = await call<Record<string, unknown>[]>('get_restaurant_stock_out', { p_day: day })
  return (rows || []).map(r => ({
    item_id: String(r.item_id),
    item_name: String(r.item_name || ''),
    unit: unitOf(r.unit),
    total_qty: num(r.total_qty),
    orders: Array.isArray(r.orders)
      ? r.orders.map((o: Record<string, unknown>) => ({
          ref: String(o.ref || 'Order'),
          dish: String(o.dish || ''),
          qty: num(o.qty),
          at: String(o.at || ''),
        }))
      : [],
  }))
}

/** The check: what is there now. Returns the count's movement when it came out different, for its note. */
export const setStockCount = (itemId: string, quantity: number, unit: StockUnit, checkedAt?: string | null) =>
  call<string | null>('set_stock_count', { p_item_id: itemId, p_quantity: quantity, p_unit: unit, ...(checkedAt !== undefined ? { p_checked_at: checkedAt } : {}) })

export const setCountNote = (movementId: string, note: string) => call('set_count_note', { p_movement_id: movementId, p_note: note })

/** Whether stock in also goes to Today's money. On by default unless turned off. */
export const readStockInExpenses = async () => (await readAppSetting<{ expenses?: boolean }>('stock_in'))?.expenses !== false

/** Off takes back every expense it added; on puts those back. Returns how many. */
export const setStockInExpenses = (on: boolean) => call<number>('set_stock_in_expenses', { p_on: on })

/** Bought in the other unit since it was last checked: a count typed now is not a loss. */
export const boughtOtherSince = (item: BookItem, lines: StockInLine[]) =>
  lines.some(l => l.item_id === item.id && !l.counted && !l.removed_at && l.created_at > (item.checked_at || ''))

/** Whole days since the item was last checked; null when it never was. */
export function daysSinceCheck(item: BookItem, now = new Date()): number | null {
  if (!item.checked_at) return null
  const c = new Date(item.checked_at)
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  return Math.round((day(now) - day(c)) / 864e5)
}
