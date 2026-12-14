import { supabase } from './supabaseClient'
import { Tab, TabEvent, TabLine } from '../types/tab'

// Restaurant → History: every order slip with the steps that happened to it (`tab_events`,
// written by the database as each one happens).

/** One slip and its steps, oldest step first. */
export interface SlipStory {
  tab: Tab
  steps: TabEvent[]
  /** When its first dish went on: the time the slip is listed under. */
  at: string
  /** What the slip comes to now. */
  total: number
}

export interface UnifiedSlip {
  tab: Tab
  lines: TabLine[]
  steps: TabEvent[]
  at: string
}

export function slipStats(tab: Tab, lines: TabLine[]) {
  const positiveLines = lines.filter(l => Number(l.amount || 0) >= 0)
  const negLines = lines.filter(l => Number(l.amount || 0) < 0)
  const subtotal = positiveLines.reduce((s, l) => s + Number(l.amount || 0), 0)
  const lineDiscount = negLines.reduce((s, l) => s + Math.abs(Number(l.amount || 0)), 0)
  const records = (tab.payment_records || []).filter(r => Number(r.amount || 0) > 0)
  const recordDiscount = (tab.payment_records || []).reduce((s, r) => s + Number(r.discount || 0), 0)
  const discount = Math.min(subtotal, lineDiscount + recordDiscount)
  const total = Math.max(0, Math.round((subtotal - discount) * 100) / 100)
  const paidAmount = Math.round(records.reduce((s, r) => s + Number(r.amount || 0), 0) * 100) / 100
  const balance = Math.max(0, Math.round((total - paidAmount) * 100) / 100)
  const isRoom = !!tab.booking_id
  const isPaid = !!tab.paid_at || (total > 0 && balance === 0)
  const isPartial = !isRoom && !isPaid && paidAmount > 0 && balance > 0
  return {
    positiveLines,
    negLines,
    records,
    subtotal,
    discount,
    total,
    paidAmount,
    balance,
    isRoom,
    isPaid,
    isPartial,
  }
}

/** A sale written by hand in Cash Flow: not an order the restaurant took. */
function handWritten(tab: Tab): boolean {
  const records = tab.payment_records || []
  return records.length > 0 && records.every(r => r.by_hand)
}

/** The slips with a step since `since`, newest first. Thrown on failure. */
export async function getSlipHistory(since: Date): Promise<SlipStory[]> {
  const from = since.toISOString()
  const [ev, tb] = await Promise.all([
    supabase.from('tab_events').select('*').gte('at', from).order('at', { ascending: true }),
    supabase.from('tabs').select('*, tab_lines(amount)').gte('opened_at', new Date(since.getTime() - 86400000).toISOString()),
  ])
  if (ev.error) throw ev.error
  if (tb.error) throw tb.error

  const byTab = new Map<string, TabEvent[]>()
  for (const e of (ev.data || []) as TabEvent[]) {
    const list = byTab.get(e.tab_id) || []
    list.push({ ...e, amount: Number(e.amount || 0), items: Array.isArray(e.items) ? e.items : [] })
    byTab.set(e.tab_id, list)
  }
  const out: SlipStory[] = []
  for (const row of (tb.data || []) as (Tab & { tab_lines?: { amount: number }[] })[]) {
    const steps = byTab.get(row.id)
    if (!steps?.length || handWritten(row)) continue
    const { tab_lines, ...tab } = row
    const total = Math.round((tab_lines || []).reduce((s, l) => s + Number(l.amount || 0), 0) * 100) / 100
    out.push({ tab, steps, at: steps[0].at, total })
  }
  return out.sort((a, b) => b.at.localeCompare(a.at))
}

/**
 * Unified Restaurant Orders + History: recent slips since `since`, plus any unpaid Pay Later
 * walk-in tabs across all dates so nothing gets forgotten. Excludes hand-written Cash Flow
 * sales and empty tabs, sorted newest-first.
 */
export async function getUnifiedSlips(since: Date): Promise<UnifiedSlip[]> {
  const from = since.toISOString()
  const openedSince = new Date(since.getTime() - 86400000).toISOString()

  const [ev, recentTabs, unpaidTabs] = await Promise.all([
    supabase.from('tab_events').select('*').gte('at', from).order('at', { ascending: true }),
    supabase
      .from('tabs')
      .select('*, tab_lines(*)')
      .gte('opened_at', openedSince)
      .order('created_at', { ascending: false }),
    supabase
      .from('tabs')
      .select('*, tab_lines(*)')
      .is('booking_id', null)
      .is('paid_at', null)
      .not('pay_later_at', 'is', null),
  ])

  if (ev.error) throw ev.error
  if (recentTabs.error) throw recentTabs.error
  if (unpaidTabs.error) throw unpaidTabs.error

  const byTab = new Map<string, TabEvent[]>()
  for (const e of (ev.data || []) as TabEvent[]) {
    const list = byTab.get(e.tab_id) || []
    list.push({ ...e, amount: Number(e.amount || 0), items: Array.isArray(e.items) ? e.items : [] })
    byTab.set(e.tab_id, list)
  }

  const seen = new Map<string, Tab & { tab_lines?: TabLine[] }>()
  for (const row of [...(recentTabs.data || []), ...(unpaidTabs.data || [])] as (Tab & { tab_lines?: TabLine[] })[]) {
    if (!seen.has(row.id)) seen.set(row.id, row)
  }

  const out: UnifiedSlip[] = []
  for (const row of seen.values()) {
    const { tab_lines, ...tab } = row
    if (handWritten(tab)) continue
    const lines = [...(tab_lines || [])].sort((a, b) =>
      String(a.created_at || '').localeCompare(String(b.created_at || '')),
    )
    const steps = byTab.get(tab.id) || []
    if (lines.length === 0 && steps.length === 0) continue
    const at = steps[0]?.at || tab.opened_at || tab.created_at
    out.push({ tab, lines, steps, at })
  }

  return out.sort((a, b) => b.at.localeCompare(a.at))
}
