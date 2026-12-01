// What the staff use and in what order (Sebastian, 2026-12-01: "so that I can know what features are
// worthless to them and which are useful"). One listener on the page records every screen opened and
// every button tapped into `usage_events`, so no feature has to report itself: a button added later
// is counted the day it ships. Rows are kept in memory and written together, quietly, and dropped
// rather than ever getting in the staff's way.
import type { AnyRouter } from '@tanstack/react-router'
import { supabase } from './supabaseClient'

interface UsageRow { device: string; visit: string; kind: 'screen' | 'tap'; screen: string; target: string | null; at: string }

const KEY = 'daweez_device'
function deviceId(): string {
  try {
    let id = localStorage.getItem(KEY)
    if (!id) { id = crypto.randomUUID(); localStorage.setItem(KEY, id) }
    return id
  } catch { return 'unknown' }
}

const device = deviceId()
const visit = crypto.randomUUID()
let queue: UsageRow[] = []
let screen = location.pathname

/** The words a tapped thing is known by. Digits become # so "Room 3" and "Room 7", or two amounts,
 *  count as one control; a calendar pill is never recorded by its guest's name. */
export function tapLabel(el: Element): string | null {
  if (el.closest('[data-pill]')) return 'calendar: booking pill'
  const hit = el.closest('[data-track], button, a, [role="button"], [role="tab"], [role="switch"], input[type="checkbox"], input[type="radio"], select, summary')
  if (!hit) return el.closest('[data-unit]') ? 'calendar: day' : null
  const words = hit.getAttribute('data-track') || hit.getAttribute('aria-label') || hit.getAttribute('title')
    || (hit as HTMLElement).innerText || hit.getAttribute('name') || hit.tagName.toLowerCase()
  return words.replace(/\s+/g, ' ').replace(/\d+/g, '#').trim().slice(0, 60) || null
}

function add(kind: UsageRow['kind'], target: string | null) {
  queue.push({ device, visit, kind, screen, target, at: new Date().toISOString() })
  // ponytail: a tablet offline for hours keeps only its last 500 steps; enough to read a flow.
  if (queue.length > 500) queue = queue.slice(-500)
}

async function flush() {
  if (!queue.length) return
  const { data } = await supabase.auth.getSession()
  if (!data.session) return
  const rows = queue
  queue = []
  const { error } = await supabase.from('usage_events').insert(rows)
  if (error) queue = rows.concat(queue).slice(-500)
}

export function startUsage(router: AnyRouter) {
  add('screen', null)
  router.subscribe('onResolved', ({ toLocation }) => {
    if (toLocation.pathname === screen) return
    screen = toLocation.pathname
    add('screen', null)
  })
  document.addEventListener('click', e => {
    const label = e.target instanceof Element ? tapLabel(e.target) : null
    if (label) add('tap', label)
  }, { capture: true })
  setInterval(flush, 30_000)
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') void flush() })
}
