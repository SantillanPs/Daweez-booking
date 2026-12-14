import React, { useEffect, useRef, useState } from 'react'
import { PAYMENT_METHODS, methodNeedsReference, referencePlaceholder } from '../../utils/paymentMethod'
import { peso } from '../../utils/helpers'

interface WritePaymentPopoverProps {
  due: number
  onSubmit: (p: { amount: number; method: string; reference: string }) => void
  onClose: () => void
  align?: 'right' | 'logged'
}

const shortMethod = (m: string) => (m === 'Bank transfer' ? 'Bank' : m)

/**
 * 2-tap Billing Statement payment popover: pre-filled remaining balance,
 * direct 4-method grid (nothing silently pre-selected), unfolding Ref no.,
 * and gold-dashed input + gold-outlined ✓ button.
 */
export function WritePaymentPopover({ due, onSubmit, onClose, align = 'right' }: WritePaymentPopoverProps) {
  const [amount, setAmount] = useState(() => (due > 0 ? String(Math.round(due)) : ''))
  const [method, setMethod] = useState('')
  const [reference, setReference] = useState('')
  const [miss, setMiss] = useState('')

  const popRef = useRef<HTMLDivElement>(null)
  const amountRef = useRef<HTMLInputElement>(null)
  const refInputRef = useRef<HTMLInputElement>(null)

  const needsRef = methodNeedsReference(method)

  useEffect(() => {
    const el = amountRef.current
    if (el) {
      el.focus()
      el.select()
    }
  }, [])

  useEffect(() => {
    if (needsRef) refInputRef.current?.focus()
  }, [needsRef])

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (popRef.current && !popRef.current.contains(e.target as Node)) onClose()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [onClose])

  const half = Math.round(due / 2)
  const fills = due >= 100
    ? [{ label: 'Half', amount: half }, { label: 'Full pay', amount: Math.round(due) }]
    : [{ label: 'Full pay', amount: Math.round(due) }]

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const num = Math.round(Number(amount || 0))
    if (!(num > 0)) {
      setMiss('Type the amount received')
      amountRef.current?.focus()
      return
    }
    if (!method) {
      setMiss('Pick how they paid')
      return
    }
    if (needsRef && !reference.trim()) {
      setMiss(`Type the ${shortMethod(method)} ref. no.`)
      refInputRef.current?.focus()
      return
    }
    onSubmit({
      amount: Math.min(due > 0 ? due : num, num),
      method,
      reference: needsRef ? reference.trim() : '',
    })
  }

  return (
    <div
      ref={popRef}
      role="dialog"
      aria-label="Record payment"
      className={
        'absolute z-50 w-[268px] max-w-[min(280px,calc(100vw-40px))] rounded-[10px] border border-paper-300 bg-card p-[11px] shadow-softLg ' +
        (align === 'logged' ? 'right-3 bottom-[calc(100%+4px)]' : 'right-0 bottom-[calc(100%+8px)]')
      }
    >
      <form onSubmit={handleSubmit}>
        <div className="mb-2 flex gap-1.5">
          {fills.map(f => {
            const active = Math.round(Number(amount || 0)) === f.amount
            return (
              <button
                key={f.label}
                type="button"
                onClick={() => { setAmount(String(f.amount)); setMiss('') }}
                className={
                  'flex-1 min-h-7 px-2 py-1 rounded-[3px] border-[1.5px] text-[10.5px] font-bold whitespace-nowrap cursor-pointer transition-colors ' +
                  (active
                    ? 'border-ink-900 bg-ink-900 text-white'
                    : 'border-gold-400 bg-page text-ink-900 hover:bg-white')
                }
              >
                {f.label} <span className="font-mono">{peso(f.amount)}</span>
              </button>
            )
          })}
        </div>

        <div className="flex items-end gap-2">
          <label className="flex-1 min-w-0 min-h-9 flex items-baseline gap-1 border-b-[1.5px] border-dashed border-gold-400 focus-within:border-solid pb-0.5">
            <span className="text-[12px] font-extrabold text-muted">₱</span>
            <input
              ref={amountRef}
              type="number"
              min={1}
              inputMode="numeric"
              placeholder="0"
              value={amount}
              onChange={e => { setAmount(e.target.value); setMiss('') }}
              className="w-full min-w-0 border-0 bg-transparent text-right font-mono text-[16px] font-extrabold text-ink-900 focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
            />
          </label>
          <button
            type="submit"
            title="Record payment"
            aria-label="Record payment"
            className="shrink-0 min-w-[38px] h-9 rounded-[4px] bg-transparent text-gold-800 shadow-[inset_0_0_0_1.5px_#D0AB60] hover:bg-gold-100 text-[15px] font-extrabold grid place-items-center cursor-pointer active:scale-95 transition-[background-color,transform]"
          >
            ✓
          </button>
        </div>

        <div className="mt-2 grid grid-cols-4 gap-1.5">
          {PAYMENT_METHODS.map(m => {
            const active = method === m
            return (
              <button
                key={m}
                type="button"
                onClick={() => {
                  setMethod(m)
                  setMiss('')
                  if (!methodNeedsReference(m)) setReference('')
                }}
                className={
                  'min-h-[34px] px-1 rounded-[5px] border text-[11px] font-bold whitespace-nowrap cursor-pointer transition-colors ' +
                  (active
                    ? 'bg-ink-900 border-ink-900 text-white'
                    : 'bg-page border-paper-300 text-ink-900 hover:border-gold-400 hover:bg-gold-100/50')
                }
              >
                {shortMethod(m)}
              </button>
            )
          })}
        </div>

        {needsRef && (
          <input
            ref={refInputRef}
            type="text"
            placeholder={referencePlaceholder(method)}
            value={reference}
            onChange={e => { setReference(e.target.value); setMiss('') }}
            className="mt-2 w-full border-0 border-b-[1.5px] border-dashed border-gold-400 focus:border-solid bg-transparent py-0.5 font-mono text-[13px] font-semibold text-ink-900 placeholder:text-paper-500 placeholder:font-sans placeholder:font-medium focus:outline-none"
          />
        )}

        {miss && (
          <div role="alert" className="mt-1.5 text-[10.5px] font-semibold text-danger-600">
            {miss}
          </div>
        )}
      </form>
    </div>
  )
}
