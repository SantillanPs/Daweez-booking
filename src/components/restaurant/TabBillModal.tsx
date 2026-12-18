import React, { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { Printer, X } from 'lucide-react'
import { Tab, TabLine } from '../../types/tab'
import { slipNumber } from '../../utils/orderSlips'
import { slipStats } from '../../utils/slipHistory'
import { lastReceptionist } from '../../utils/receptionists'
import { useSlipPage } from '../billing/useSlipPage'
import { peso } from '../../utils/helpers'

interface TabBillModalProps {
  tab: Tab
  lines: TabLine[]
  onClose: () => void
}

/**
 * Printable 48 mm thermal bill for an unpaid walk-in order slip (Option A):
 * Customer bill on top (brand, optional Guest name, framed Items / Amount list,
 * solid black Amount due bar, counter payment note) and quiet staff reference
 * (OS#, date/time, staff name) below a dashed line.
 */
export function TabBillModal({ tab, lines, onClose }: TabBillModalProps) {
  useSlipPage()

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const stats = slipStats(tab, lines)
  const osNum = slipNumber(tab) || ''
  const guestName = (tab.label || '').trim()
  const rawAt = tab.opened_at || lines[0]?.created_at || ''
  const billAt = rawAt
    ? new Date(rawAt).toLocaleString('en-US', {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })
    : ''
  const staffName = (lines.find(l => l.created_by)?.created_by || lastReceptionist() || '').trim()
  const discNote = stats.negLines[0]?.description || 'Discount'

  return createPortal(
    <div className="fixed inset-0 z-[80] p-3 sm:p-4 bg-slate-900/50 print:bg-white print:p-0 print:static overflow-y-auto bp-dim print:[animation:none]">
      <div className="flex flex-col items-center w-full bp-rise motion-reduce:[animation:none] print:[animation:none]">
        <div className="w-full max-w-md mb-3 flex items-center justify-between gap-3 rounded-xl bg-slate-800 px-4 py-2 text-white print:hidden">
          <div className="flex items-center gap-2 min-w-0">
            <span className="bg-white text-slate-800 text-[11px] font-bold px-2 py-0.5 rounded uppercase shrink-0">
              Restaurant bill
            </span>
            {osNum && <span className="text-xs font-mono text-white/70 truncate">{osNum}</span>}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => window.print()}
              className="min-h-[44px] bg-white hover:bg-slate-100 text-slate-800 font-bold text-xs px-3.5 rounded-lg flex items-center gap-1.5 transition-[background-color,transform] active:scale-95 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" /> Print
            </button>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] min-w-[44px] grid place-items-center text-white/70 hover:text-white transition-colors cursor-pointer"
              aria-label="Close"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="my-2 print-slip w-[48mm] max-w-full bg-white text-black font-sans leading-snug pl-[2mm] pr-[4mm] py-3 print:w-auto print:max-w-none print:px-0 print:py-0 print:my-0">
          {/* Customer Zone */}
          <div className="text-center">
            <h1 className="font-display font-extrabold text-[12px] uppercase leading-[1.15]">
              Daweez<br />Pension House
            </h1>
            <p className="text-[8.5px] mt-1">San Agustin Sur, Tandag City</p>
            <p className="text-[8.5px]">0910-7163830</p>
          </div>

          <div className="border-[1.5px] border-black py-[3px] px-1 text-center font-display text-[10px] font-extrabold uppercase tracking-[0.08em] my-1.5">
            Restaurant Bill
          </div>

          {guestName && (
            <div className="flex items-baseline justify-between gap-2 text-[8.5px] mb-0.5">
              <span className="min-w-0">Guest</span>
              <span className="shrink-0 font-bold text-right">{guestName}</span>
            </div>
          )}

          {/* Framed Items Block */}
          <div className="border-y-[1.5px] border-black my-2 py-1.5">
            <div className="flex items-baseline justify-between text-[7.5px] font-extrabold uppercase tracking-[0.08em] border-b border-black pb-[3px] mb-1.5">
              <span>Items</span>
              <span>Amount</span>
            </div>
            {stats.positiveLines.map(l => (
              <div
                key={l.id}
                className="flex items-baseline justify-between gap-1.5 text-[9.5px] leading-[1.3] mb-1.5 last:mb-0.5"
              >
                <span className="min-w-0 font-medium">
                  {Number(l.qty) > 1 && <b className="font-bold">{Number(l.qty)}× </b>}
                  {l.description}
                </span>
                <span className="shrink-0 font-mono font-bold text-right">{peso(l.amount)}</span>
              </div>
            ))}
          </div>

          {stats.discount > 0 && (
            <div className="space-y-[3px] mb-1">
              <div className="flex items-baseline justify-between gap-2 text-[9px]">
                <span className="min-w-0">Sub-total</span>
                <span className="shrink-0 font-mono font-bold text-right">{peso(stats.subtotal)}</span>
              </div>
              <div className="flex items-baseline justify-between gap-2 text-[9px]">
                <span className="min-w-0">{discNote}</span>
                <span className="shrink-0 font-mono font-bold text-right">{'−' + peso(stats.discount)}</span>
              </div>
            </div>
          )}

          {/* Solid Black Amount Due Bar */}
          <div className="bg-black text-white px-1.5 py-1.5 my-2 flex items-baseline justify-between gap-1.5 font-extrabold print:[-webkit-print-color-adjust:exact] print:[print-color-adjust:exact]">
            <span className="text-[9px] tracking-[0.06em] uppercase">Amount due</span>
            <span className="font-mono text-[14px] tabular-nums">{peso(stats.total)}</span>
          </div>

          <p className="text-center text-[8.5px] mt-1.5 leading-snug">
            Please pay at the counter.<br />Cash or GCash accepted.
          </p>

          {/* Staff / Counter Reference Zone */}
          <div className="border-t border-dashed border-black mt-2.5 pt-1.5 text-[7.5px] leading-[1.35]">
            <div className="flex items-baseline justify-between gap-1.5">
              <span className="font-mono font-bold">{osNum}</span>
              <span>{billAt}</span>
            </div>
            {staffName && (
              <div>
                Staff: <b className="font-bold">{staffName}</b>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}
