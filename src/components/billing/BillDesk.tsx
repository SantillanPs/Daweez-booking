import React, { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown, Plus, Tag } from 'lucide-react'
import { Floating } from '../calendar/BillRoomLines'
import { NewTag } from '../NewMark'
import { markSeen } from '../../utils/newMarks'
import { Slip } from './FixPayment'
import { PAYMENT_METHODS, methodNeedsReference, referencePlaceholder } from '../../utils/paymentMethod'
import { dateToString, shortDay } from '../../utils/helpers'
import { useLateFocus, want } from './want'

/** A payment as the blank line writes it. */
export type PayInput = { amount: number; method: string; reference: string; date: string; purpose: string }

const digits = (v: string) => Number(v.replace(/[^0-9]/g, '')) || 0
/** `2026-09-14` → `Sep 14`, from the date's own parts. */
const dayWords = (iso: string) => (iso ? shortDay(iso) : '')

// The paper's boxes (the Paper mock, 2026-10-29): a blank to write on is a gold dashed line, ✓ a gold
// outline, and a list is ruled in dots.
const SLOT = 'min-w-0 bg-transparent border-0 border-b-[1.5px] border-dashed border-gold-400 rounded-none px-0.5 py-px text-[12px] font-bold text-ink-900 placeholder:text-paper-400 focus:outline-none focus:border-solid'
const OK = 'shrink-0 w-[30px] h-7 grid place-items-center rounded-[3px] text-gold-800 shadow-[inset_0_0_0_1.5px_#D0AB60] hover:bg-gold-100 active:scale-90 transition-[background-color,transform] cursor-pointer'
const LI = 'w-full flex items-center gap-2 px-2 py-[6px] border-b border-dotted border-ink-200 last:border-b-0 text-left text-[11.5px] font-semibold text-ink-900 cursor-pointer hover:text-gold-800 focus-visible:text-gold-800 focus-visible:outline-none active:scale-[0.98] transition-[color,transform] bw-rise'
const MONEY = 'flex items-baseline gap-0.5 border-b-[1.5px] border-dashed border-gold-400 focus-within:border-solid transition-colors'
/** One of the bill's adds — Room, Breakfast, Charge — as a gold word on the one line under the rows. */
export const ADD = 'group inline-flex items-center gap-1 px-2.5 first:pl-0 py-px text-[11px] font-bold text-gold-800 hover:underline aria-expanded:underline underline-offset-[3px] active:scale-95 transition-transform cursor-pointer'

/**
 * **A "+" in the bill's margin**, beside the line it adds to (Sebastian, 2026-10-29, on the mock: "move
 * the add discount button outside like the payment. but I don't like the buttons to have their own row
 * of space"). It always says what it adds (2026-11-06: "keep this as shown instead of only showing the
 * name of the button when hovered"); `gone`, it fades away (nothing is owed).
 * Its line must be `relative`.
 */
export function Gut({ name, onClick, expanded, gone, btnRef, label, children }: {
  name: string; onClick: (e: React.MouseEvent<HTMLButtonElement>) => void; expanded?: boolean; gone?: boolean; btnRef?: React.Ref<HTMLButtonElement>
  label?: string; children?: React.ReactNode
}) {
  return (
    <button ref={btnRef} type="button" onClick={onClick} aria-expanded={expanded} aria-label={label ?? 'Add a ' + name.toLowerCase()} tabIndex={gone ? -1 : undefined}
      className={'group/gut print:hidden absolute right-[calc(100%+6px)] top-1/2 h-[22px] px-[5px] flex items-center gap-[3px] rounded-full text-[10.5px] font-bold text-gold-800 whitespace-nowrap hover:bg-gold-100 focus-visible:bg-gold-100 aria-expanded:bg-gold-100 transition-[background-color,opacity,transform] duration-300 ease-[cubic-bezier(.34,1.56,.64,1)] cursor-pointer '
        + (gone ? 'opacity-0 pointer-events-none -translate-y-1/2 scale-50' : '-translate-y-1/2 active:scale-90')}>
      <span>{name}</span>
      <Plus aria-hidden="true" className="w-3 h-3 shrink-0 group-hover/gut:rotate-90 group-aria-expanded/gut:!rotate-45 transition-transform duration-300 ease-[cubic-bezier(.34,1.56,.64,1)]" strokeWidth={3} />
      {children}
    </button>
  )
}

/**
 * **One "Add" in the bill's margin** (Sebastian, 2026-11-06, the "Bill Sub-total Row" mock: "can we merge
 * these two?" — the Discount + and Payment + beside the totals). It opens to what can be added now: its +
 * turns to ×, and the two drop out under it. With only one of them left it names that one and opens it at
 * once; with neither it fades away. A choice is handed the line the pill sits on, so its box opens there.
 */
export function AddMoney({ onDiscount, onPayment, expanded }: {
  /** Absent: no discount can be given here (an agency's bill). */
  onDiscount?: (line: HTMLElement) => void
  /** Absent: nothing is owed, or no payment can be taken here. */
  onPayment?: (line: HTMLElement) => void
  /** A discount or payment box is open from it. */
  expanded?: boolean
}) {
  const [menu, setMenu] = useState(false)
  const pill = useRef<HTMLButtonElement>(null)
  const picks = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!menu) return
    const away = (e: PointerEvent) => { if (!pill.current?.contains(e.target as Node) && !picks.current?.contains(e.target as Node)) setMenu(false) }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [menu])
  const line = () => pill.current!.parentElement as HTMLElement
  const one = onDiscount && !onPayment ? 'Discount' : onPayment && !onDiscount ? 'Payment' : ''
  if (!onDiscount && !onPayment) return <Gut name="Payment" onClick={() => {}} gone />
  if (one) return <Gut btnRef={pill} name={one} expanded={expanded} onClick={() => (onDiscount ?? onPayment)!(line())} />
  const choices = [
    { name: 'Discount', icon: <Tag aria-hidden="true" className="w-3 h-3 text-danger-600" strokeWidth={2.4} />, go: onDiscount! },
    { name: 'Payment', icon: <span className="text-gold-800"><Slip /></span>, go: onPayment! },
  ]
  return (
    <>
      <Gut btnRef={pill} name="Add" label="Add a discount or a payment" expanded={menu || expanded}
        onClick={() => { markSeen('bill-add-one'); setMenu(m => !m) }}>
        <NewTag id="bill-add-one" />
      </Gut>
      {menu && (
        <div ref={picks} className="print:hidden absolute right-[calc(100%+6px)] top-[calc(50%+15px)] z-20 flex flex-col items-end gap-1">
          {choices.map((c, i) => (
            <button key={c.name} type="button" style={{ '--i': i } as React.CSSProperties} onClick={() => { setMenu(false); c.go(line()) }}
              className="h-[30px] pl-2 pr-2.5 inline-flex items-center gap-1.5 rounded-full bg-card shadow-[inset_0_0_0_1.5px_#E3C68C] text-[11.5px] font-bold text-ink-900 whitespace-nowrap hover:bg-gold-100 active:scale-95 transition-[background-color,transform] cursor-pointer bw-rise">
              {c.icon}{c.name}
            </button>
          ))}
        </div>
      )}
    </>
  )
}
const MONEY_IN = 'min-w-0 w-20 bg-transparent border-0 p-0 text-right font-display text-[16px] font-extrabold text-ink-900 placeholder:text-paper-400 focus:outline-none'

/**
 * **A payment, written in a box that floats over the bill** (Sebastian, 2026-10-27, the "Bill pop-ups"
 * mock: "I like how editing these shows a pop up. I want to apply that to everything editable in the
 * billing statement"). What it was for, then the amount with how they paid beside it and the ✓, then
 * the ref. no. under them when the way has one. How they paid shows only the one picked; a tap on it
 * lists the four (the mock's B). Nothing is picked for them: a silent Cash on a GCash guest is the
 * mistake `paymentMethodChoice` was written against. The day is today, except on a paper booking.
 * `open` is the bill's, so the payments above can fold away while one is written.
 */
export function WritePayment({ open, onOpen, onPay, paidOn, fills, sheet, gone, noGut }: {
  open: boolean; onOpen: (open: boolean) => void; onPay: (p: PayInput) => void
  /** Nothing is owed: the + fades away. */
  gone?: boolean
  /** The bill's one "Add" (`AddMoney`) opens it, so it hangs no "+" of its own. */
  noGut?: boolean
  /** **Quick fills** — the booking form's deposit choices on a new booking's bill (Deposit, Full
   *  pay): a tap writes what for and how much. */
  fills?: { label: string; amount: number }[]
  /** **The day it was paid, as a chip** — only on a paper booking being logged, whose money was
   *  not taken today (the log-on-the-bill mock, Sebastian, 2026-10-23). Opens on this day. */
  paidOn?: string
  /** What the box floats in. */
  sheet: HTMLElement | null
}) {
  const [purpose, setPurpose] = useState('')
  const [day, setDay] = useState(paidOn ?? '')
  const [amount, setAmount] = useState(0)
  const [method, setMethod] = useState('')
  const [choosing, setChoosing] = useState(false)
  const [reference, setReference] = useState('')
  const [miss, setMiss] = useState('')
  const blank = useRef<HTMLButtonElement>(null)
  const spot = useRef<HTMLSpanElement>(null)
  const forBox = useRef<HTMLInputElement>(null)
  const amountBox = useRef<HTMLInputElement>(null)
  const way = useRef<HTMLButtonElement>(null)
  const refBox = useRef<HTMLInputElement>(null)
  const busy = useRef(false)
  const needsRef = methodNeedsReference(method)
  const short = (m: string) => (m === 'Bank transfer' ? 'Bank' : m)
  useLateFocus(forBox, open)
  useLateFocus(refBox, needsRef)

  const stop = (why: string, el: HTMLElement | null) => { setMiss(why); want(el) }
  const shut = () => { onOpen(false); setMiss(''); setChoosing(false) }
  const record = () => {
    if (busy.current) return
    if (!purpose.trim()) return stop('Write what it was for', forBox.current)
    if (!(amount > 0)) return stop('Type the amount received', amountBox.current)
    if (!method) { setChoosing(true); return stop('Pick how they paid', way.current) }
    if (needsRef && !reference.trim()) return stop('Type the ' + short(method) + ' ref. no.', refBox.current)
    busy.current = true
    onPay({ amount, method, reference: needsRef ? reference.trim() : '', date: paidOn ? day || paidOn : dateToString(new Date()), purpose: purpose.trim() })
    shut(); setPurpose(''); setAmount(0); setMethod(''); setReference('')
    setTimeout(() => { busy.current = false }, 250)
  }
  return (
    <>
      {noGut ? <span ref={spot} hidden /> : <Gut btnRef={blank} name="Payment" onClick={() => (open ? shut() : onOpen(true))} expanded={open} gone={gone} />}
      {open && sheet && (
        <Floating at={() => ((noGut ? spot.current : blank.current)!.parentElement!)} sheet={sheet} right label="A payment" onClose={shut}>
          <form onSubmit={e => { e.preventDefault(); record() }} className="w-[236px] flex flex-col gap-1.5 p-1">
            {fills && fills.length > 0 && (
              <div className="flex gap-1">
                {fills.map(f => {
                  const on = purpose === f.label && amount === f.amount
                  return (
                    <button key={f.label} type="button" aria-pressed={on} onClick={() => { setPurpose(f.label); setAmount(f.amount); setMiss('') }}
                      className={'flex-1 min-h-7 px-2 rounded-[3px] border-[1.5px] text-[10.5px] font-bold active:scale-95 transition-[border-color,background-color,color,transform] cursor-pointer ' +
                        (on ? 'border-ink-900 bg-ink-900 text-white' : 'border-gold-400 bg-paper-50 text-ink-900 hover:bg-white')}>
                      {f.label} <span className="font-mono font-semibold opacity-70">₱{f.amount.toLocaleString()}</span>
                    </button>
                  )
                })}
              </div>
            )}
            {paidOn && (() => {
              const cur = day || paidOn
              const isToday = cur === dateToString(new Date())
              return (
                <label className={'relative self-start flex items-center gap-1 min-h-7 px-2.5 rounded-lg text-ink-900 text-[10.5px] font-bold whitespace-nowrap cursor-pointer transition-colors ' + (isToday ? 'bg-paper-100 hover:bg-gold-100' : 'bg-gold-400 hover:bg-gold-500')}>
                  {isToday ? 'Paid today' : 'Paid on ' + dayWords(cur)}
                  <input type="date" value={cur} onChange={e => e.target.value && setDay(e.target.value)} aria-label="Day it was paid"
                    onClick={e => { try { e.currentTarget.showPicker() } catch { /* the browser opens it itself */ } }}
                    className="absolute inset-0 opacity-0 cursor-pointer" />
                </label>
              )
            })()}
            <input ref={forBox} value={purpose} onChange={e => { setPurpose(e.target.value); setMiss('') }}
              placeholder="What for · e.g. Deposit" aria-label="What the payment was for" className={SLOT + ' w-full text-[16px] font-semibold'} />
            <div className="flex items-center gap-1.5">
              <label className={MONEY + ' flex-1'}>
                <span className="font-display text-[11px] font-extrabold text-muted">₱</span>
                <input ref={amountBox} inputMode="numeric" placeholder="0" aria-label="Amount received"
                  value={amount ? amount.toLocaleString() : ''} onChange={e => { setAmount(digits(e.target.value)); setMiss('') }} className={MONEY_IN + ' flex-1'} />
              </label>
              <button ref={way} type="button" onClick={() => setChoosing(c => !c)} aria-expanded={choosing} aria-label="How the guest paid"
                className={'group shrink-0 inline-flex items-center gap-0.5 min-h-7 px-0.5 border-b-[1.5px] border-dashed border-gold-400 text-[11.5px] font-bold active:scale-95 transition-transform cursor-pointer ' + (method ? 'text-ink-900' : 'text-gold-800')}>
                <span key={method} className="inline-block bw-rise">{method ? short(method) : 'How paid?'}</span>
                <ChevronDown aria-hidden="true" className="w-3 h-3 text-gold-600 transition-transform duration-300 group-aria-expanded:rotate-180" />
              </button>
              <button type="submit" aria-label="Record the payment" className={OK}><Check className="w-3.5 h-3.5" strokeWidth={3} /></button>
            </div>
            {needsRef && (
              <input ref={refBox} value={reference} onChange={e => { setReference(e.target.value); setMiss('') }}
                placeholder={referencePlaceholder(method)} aria-label={short(method) + ' ref. no.'}
                className={SLOT + ' w-full text-[16px] font-semibold bw-unfold'} />
            )}
            {miss && <span role="alert" className="text-[10px] font-semibold text-red-700">{miss}</span>}
          </form>
        </Floating>
      )}
      {/* How they paid opens a popup of its own beside the box, so the box keeps its size. */}
      {open && choosing && sheet && (
        <Floating at={() => way.current!} sheet={sheet} right nested label="How the guest paid" onClose={() => setChoosing(false)}>
          <div role="radiogroup" aria-label="How the guest paid" className="w-[140px]">
            {PAYMENT_METHODS.map((m, i) => (
              <button key={m} type="button" role="radio" aria-checked={method === m} style={{ '--i': i } as React.CSSProperties}
                onClick={() => { setMethod(m); setChoosing(false); setMiss(''); if (!methodNeedsReference(m)) setReference('') }} className={LI}>
                {m}{method === m && <span aria-hidden="true" className="ml-auto">✓</span>}
              </button>
            ))}
          </div>
        </Floating>
      )}
    </>
  )
}

/**
 * **"Add a charge"** under the bill's rows (Sebastian, 2026-10-20: *"staff should also be able
 * to add a bill in the billing statement. for example: DINNER - 300 pesos"*): what for and
 * how much, and it goes under Extras. Written in a box that floats over the bill (2026-10-27).
 */
export function AddCharge({ onCharge, cols, beside, end, presets, sheet, cater }: {
  onCharge: (name: string, amount: number) => void; cols: number
  /** A bill with a venue: "+ Catering" writes a meal as heads × a price a head (2026-11-21). `heads` is the
   *  last catering line's, since a party's meals are usually for the same people. */
  cater?: { heads: number; onAdd: (what: string, heads: number, per: number) => void }
  /** Blanks that sit to its left — a logged paper's Breakfast. */
  beside?: React.ReactNode
  /** What sits at the line's right end, over the totals — the Sub-total. */
  end?: React.ReactNode
  /** Ready-priced extras offered as chips when it opens (a new booking's Foam, Pillow…); each tap
   *  adds one more. "Something else" is the ordinary name and price. */
  presets?: { label: string; price: number; onPick: () => void }[]
  /** What the box floats in. */
  sheet: HTMLElement | null
}) {
  const [other, setOther] = useState(false)
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [amount, setAmount] = useState(0)
  const blank = useRef<HTMLButtonElement>(null)
  const nameBox = useRef<HTMLInputElement>(null)
  const amountBox = useRef<HTMLInputElement>(null)
  const busy = useRef(false)
  const typing = open && (!presets || other)
  useLateFocus(nameBox, typing)
  const shut = () => { setOpen(false); setOther(false); setName(''); setAmount(0) }
  const add = () => {
    if (busy.current) return
    if (!name.trim()) { want(nameBox.current); return }
    if (!(amount > 0)) { want(amountBox.current); return }
    busy.current = true
    onCharge(name.trim(), amount)
    shut()
    setTimeout(() => { busy.current = false }, 250)
  }
  return (
    <tr data-screen className="print:hidden">
      {/* Room, Breakfast and Charge are one ruled line of gold words (the Paper mock, 2026-10-29: "I
          don't like the buttons to have their own row of space"). */}
      <td colSpan={cols} className="p-0">
        {/* The Sub-total sits at the right end of this same line, over the totals column (Sebastian,
            2026-11-06, the "Bill Sub-total Row" mock: "the sub total should be on a grid next to the
            room, breakfast, and charge buttons to get more space"). */}
        <div className="grid grid-cols-[1fr_236px] gap-6 items-center py-[3px] border-b border-dotted border-ink-200">
          <div className="flex flex-wrap items-center [&>*+*]:border-l [&>*+*]:border-ink-200">
            {beside}
            <button ref={blank} type="button" onClick={() => (open ? shut() : setOpen(true))} aria-expanded={open} aria-label="Add a charge" className={ADD}>
              <Plus aria-hidden="true" className="w-3 h-3" strokeWidth={3} />Charge
            </button>
            {cater && sheet && <AddCatering {...cater} sheet={sheet} />}
          </div>
          {end}
        </div>
        {open && sheet && (
          <Floating at={() => blank.current!} sheet={sheet} label="Add a charge" onClose={shut}>
            {!typing ? (
              <div className="flex flex-wrap items-center gap-1.5 p-1 max-w-[300px]">
                {presets!.map(p => (
                  <button key={p.label} type="button" onClick={p.onPick}
                    className="min-h-8 px-2.5 rounded-[3px] border-[1.5px] border-gold-400 bg-paper-50 hover:bg-white text-[11px] font-bold text-ink-900 active:scale-90 transition-[background-color,transform] cursor-pointer">
                    {p.label} <span className="font-mono text-[10px] font-semibold text-muted">₱{p.price}</span>
                  </button>
                ))}
                <button type="button" onClick={() => setOther(true)}
                  className="min-h-8 px-2.5 rounded-[3px] border-[1.5px] border-dashed border-gold-400 text-[11px] font-bold text-gold-800 hover:bg-gold-100 active:scale-95 transition-[background-color,transform] cursor-pointer">Something else…</button>
              </div>
            ) : (
              <form onSubmit={e => { e.preventDefault(); add() }} className="flex items-end gap-1.5 p-1">
                <input ref={nameBox} value={name} onChange={e => setName(e.target.value)} placeholder="What for · e.g. Dinner"
                  aria-label="What the charge is for" className={SLOT + ' w-40 text-[16px] font-semibold'} />
                <label className={MONEY}>
                  <span className="font-display text-[11px] font-extrabold text-muted">₱</span>
                  <input ref={amountBox} inputMode="numeric" placeholder="300" aria-label="Amount" value={amount ? amount.toLocaleString() : ''}
                    onChange={e => setAmount(digits(e.target.value))} className={MONEY_IN + ' !w-16'} />
                </label>
                <button type="submit" aria-label="Add the charge" className={OK}><Check className="w-3.5 h-3.5" strokeWidth={3} /></button>
              </form>
            )}
          </Floating>
        )}
      </td>
    </tr>
  )
}

// The meals a party is catered, the staff's own words on the paper bills (lunch, AM / PM snack, dinner).
const MEALS = ['Breakfast', 'AM snack', 'Lunch', 'PM snack', 'Dinner']

/** "+ Catering": what the meal is (a tap, or typed), how many heads, the price a head, and what it comes to. */
function AddCatering({ heads: lastHeads, onAdd, sheet }: { heads: number; onAdd: (what: string, heads: number, per: number) => void; sheet: HTMLElement }) {
  const [open, setOpen] = useState(false)
  const [what, setWhat] = useState('')
  const [heads, setHeads] = useState(0)
  const [per, setPer] = useState(0)
  const btn = useRef<HTMLButtonElement>(null)
  const whatBox = useRef<HTMLInputElement>(null)
  const headBox = useRef<HTMLInputElement>(null)
  const perBox = useRef<HTMLInputElement>(null)
  useLateFocus(whatBox, open)
  const shut = () => { setOpen(false); setWhat(''); setPer(0) }
  const add = () => {
    if (!what.trim()) { want(whatBox.current); return }
    if (!(heads > 0)) { want(headBox.current); return }
    if (!(per > 0)) { want(perBox.current); return }
    onAdd(what.trim(), heads, per)
    shut()
  }
  return (
    <>
      <button ref={btn} type="button" onClick={() => { markSeen('catering'); if (open) shut(); else { setHeads(lastHeads); setOpen(true) } }} aria-expanded={open} aria-label="Add catering" className={ADD + ' relative'}>
        <Plus aria-hidden="true" className="w-3 h-3" strokeWidth={3} />Catering<NewTag id="catering" />
      </button>
      {open && (
        <Floating at={() => btn.current!} sheet={sheet} label="Add catering" onClose={shut}>
          <form onSubmit={e => { e.preventDefault(); add() }} className="flex flex-col gap-2 p-1 max-w-[320px]">
            <div className="flex flex-wrap gap-1">
              {MEALS.map(m => (
                <button key={m} type="button" onClick={() => { setWhat(m); want(heads > 0 ? perBox.current : headBox.current) }} aria-pressed={what === m}
                  className="min-h-8 px-2.5 rounded-[3px] border-[1.5px] border-gold-400 bg-paper-50 hover:bg-white aria-pressed:bg-gold-100 text-[11px] font-bold text-ink-900 active:scale-90 transition-[background-color,transform] cursor-pointer">{m}</button>
              ))}
            </div>
            <div className="flex items-end gap-1.5">
              <input ref={whatBox} value={what} onChange={e => setWhat(e.target.value)} placeholder="e.g. Lunch"
                aria-label="What the catering is for" className={SLOT + ' w-28 text-[16px] font-semibold'} />
              <label className={MONEY}>
                <input ref={headBox} inputMode="numeric" placeholder="150" aria-label="Heads" value={heads || ''}
                  onChange={e => setHeads(digits(e.target.value))} className={MONEY_IN + ' !w-12'} />
                <span className="text-[10px] font-bold text-muted">pax</span>
              </label>
              <span className="pb-0.5 text-[11px] font-bold text-muted">×</span>
              <label className={MONEY}>
                <span className="font-display text-[11px] font-extrabold text-muted">₱</span>
                <input ref={perBox} inputMode="numeric" placeholder="380" aria-label="Price a head" value={per ? per.toLocaleString() : ''}
                  onChange={e => setPer(digits(e.target.value))} className={MONEY_IN + ' !w-14'} />
              </label>
              <button type="submit" aria-label="Add the catering" className={OK}><Check className="w-3.5 h-3.5" strokeWidth={3} /></button>
            </div>
            {heads > 0 && per > 0 && <p className="text-right font-mono text-[11px] font-bold text-ink-900 bw-rise">= ₱{(heads * per).toLocaleString()}</p>}
          </form>
        </Floating>
      )}
    </>
  )
}
