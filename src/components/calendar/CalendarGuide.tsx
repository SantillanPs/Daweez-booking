import React from 'react'
import { Bell, Building2, Clock, Coffee, House, LogIn, LogOut } from 'lucide-react'
import { AskCup } from './BreakfastParts'
import { ChannelMark } from './ChannelMark'
import { RequestMark } from './RequestBell'

// The key to the calendar: **every sign on it, and what it means, in one place** (Sebastian,
// 2026-10-08: *"move all of the instructions there so that all the calendar is showing is
// just the visuals and not so much text"*). The calendar says things with colours, edges and
// corners; the words for them live here, behind the `?` on the calendar's top line, so the
// grid itself carries none. It took the place of the four swatches that sat on the Today line.
//
// A sign added to the calendar is added here in the same change.
export function CalendarGuide() {
  const [open, setOpen] = React.useState(false)
  return (
    <div className="relative ml-1.5">
      <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open}
        title="What the signs on the calendar mean" aria-label="Guide to the calendar"
        className={'h-8 w-8 rounded-full border border-gold-400 font-display text-[15px] font-bold transition-colors duration-150 active:scale-95 cursor-pointer ' +
          (open ? 'bg-gold-400 text-ink-900' : 'bg-card text-brand-text hover:bg-gold-100')}>
        ?
      </button>
      {open && (<>
        {/* A tap anywhere else puts it away. */}
        <button type="button" aria-label="Close the guide" onClick={() => setOpen(false)} className="fixed inset-0 z-40 cursor-default" />
        <div className="absolute right-0 top-full z-50 mt-2 w-[290px] max-w-[calc(100vw-2rem)] rounded-lg border border-gold-400 bg-card px-3.5 pb-3.5 pt-3 text-left text-[13px] text-main animate-in fade-in duration-150">
          <div className="flex items-center justify-between">
            <span className="font-display text-[14px] font-bold">Guide</span>
            <button type="button" onClick={() => setOpen(false)} className="p-1 text-[13px] font-semibold text-muted hover:text-main cursor-pointer">Close</button>
          </div>

          <Section title="On the booking">
            <Row sign={<Pill className="bg-gold-100 border-gold-400" />}>Reserved: its dates are still to come</Row>
            <Row sign={<Pill className="bg-emerald-50 border-emerald-600" />}>Occupied: today is in its dates</Row>
            <Row sign={<Pill className="bg-ink-100 border-ink-200" />}>Its dates are over, or the check-out is noted</Row>
            <Row sign={<span className="inline-flex w-7 flex-col items-center rounded border border-emerald-600 bg-emerald-50 leading-3"><span className="font-display text-[10px] font-bold">JR</span><span className="text-[9px] font-semibold text-muted">1:05</span></span>}>Short stay: from the time on its bill to when it leaves, out at 1:05</Row>
            <Row sign={<span className="inline-flex items-center justify-center gap-0.5 rounded-full bg-gold-400 px-1 h-4 font-display text-[9.5px] font-extrabold leading-none text-ink-900 shadow-[0_0_0_1.5px_#B89251]"><Clock className="w-2.5 h-2.5 shrink-0" strokeWidth={2.8} />?</span>}>A short stay with no check-in time yet: set it on the bill</Row>
            <Row sign={<Pill className="bg-emerald-50 border-emerald-600 text-white"><span className="inline-flex h-3 w-3 items-center justify-center rounded-full bg-emerald-600 font-display text-[9px] font-extrabold leading-none">?</span></Pill>}>Arrived today: check-in not noted yet</Row>
            <Row sign={<Pill className="bg-ink-100 border-ink-200 text-white"><span className="inline-flex h-3 w-3 items-center justify-center rounded-full bg-ink-900 font-display text-[9px] font-extrabold leading-none">?</span></Pill>}>Left today: check-out not noted yet</Row>
            <Row sign={<span className="text-[11px] font-bold text-gold-800">Time's up</span>}>A short stay's hours are over: a bell drops in at the top until you answer it</Row>
            <Row sign={<Pill className="bg-paper-200/60 border-paper-300" />}>Blocked</Row>
            <Row sign={<span className="ex-roof ex-sign relative flex h-6 w-[30px] flex-col rounded border border-gold-400"><House className="m-auto w-3 h-3 text-gold-800" /></span>}>Pension House Exclusive: every room and the Gazebo (the Vacation House &amp; Garden when added). Tap it to open the booking</Row>
            <Row sign={<Pill className="bg-emerald-50 border-emerald-600 shadow-[0_0_0_3px_#fff]" />}>A guest who was there first stays under the Exclusive; their room comes off its price</Row>
            <Row sign={<Building2 className="w-4 h-4" />}>Agency reservation</Row>
            <Row sign={<ChannelMark channel="airbnb" />}>From Airbnb</Row>
            <Row sign={<ChannelMark channel="booking_com" />}>From Booking.com</Row>
            <Row sign={<RequestMark source="website" />}>Booked from the website</Row>
            <Row sign={<RequestMark source="messenger" />}>Booked from Messenger</Row>
            <Row sign={<span className="text-[11px] font-bold leading-3 text-blue-700">Name needed</span>}>Tap it and type the guest's name from Booking.com's message</Row>
            <Row sign={<Pill className="border-[1.5px] border-dashed border-danger-500 bg-danger-50" />}>Sold twice: Booking.com sold a room already taken. Tap it</Row>
            <Row sign={<span className="text-[11px] font-bold text-danger-600">Cancelled</span>}>Gone from Booking.com: tap it to cancel the bill</Row>
            <Row sign={<span className="inline-flex h-6 items-center gap-1 rounded-full bg-ink-900 px-1.5 text-[11px] font-bold text-white"><Bell className="w-3 h-3" />1</span>}>The booking sites need something. Red when it is urgent</Row>
            <Row sign={<Pill className="border-[1.5px] border-dashed border-gold-600 bg-gold-100" />}>A guest asking for these dates on Messenger, WhatsApp or the website. Tap it to book or turn it down</Row>
            <Row sign={<Pill className="border-[1.5px] border-dashed border-gold-600 bg-gold-100"><ChannelMark channel="airbnb" /></Pill>}>A guest asking on Airbnb. Tap it to read what they wrote and reply on Airbnb</Row>
            <Row sign={<span className="inline-flex h-6 items-center gap-1 rounded-full bg-gold-400 px-1.5 text-[11px] font-bold text-ink-900"><Bell className="w-3 h-3" />1</span>}>Guests asking for a room (website and Messenger requests pop up right away)</Row>
            <Row sign={<span className="font-display text-[13px] font-bold text-blue-700">AB</span>}>Blue initials: no deposit</Row>
            <Row sign={<span className="font-display font-bold"><span className="text-danger-600">₱</span> <span className="text-emerald-700">₱</span></span>}>Red to pay, green paid · hover for how much</Row>
          </Section>

          <Section title="On the room">
            <Row sign={<span className="h-5 w-[5px] rounded-sm bg-emerald-600" />}>This room is occupied today</Row>
            <Row sign={<AskCup />}>Ask the guest about breakfast (until 11 AM). The kitchen cooks once it is confirmed</Row>
            <Row sign={<span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-gold-800 text-white"><Coffee className="w-4 h-4" /></span>}>Breakfast is ready. Tap once it is served</Row>
          </Section>

          <Section title="Under the date">
            <Row sign={<span className="inline-flex items-center gap-0.5 text-[12px] font-bold text-emerald-700"><LogIn className="w-3 h-3 -scale-x-100" />2</span>}>How many will arrive that day. Tap it to light them up</Row>
            <Row sign={<span className="inline-flex items-center gap-0.5 text-[12px] font-bold text-ink-900"><LogOut className="w-3 h-3" />6</span>}>How many will leave that day. Tap it to light them up</Row>
          </Section>
        </div>
      </>)}
    </div>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <>
      <p className="mb-1.5 mt-3 text-[11px] font-bold uppercase tracking-wider text-muted">{title}</p>
      <ul className="flex flex-col gap-2">{children}</ul>
    </>
  )
}

function Row({ sign, children }: { sign: React.ReactNode; children: React.ReactNode }) {
  return (
    <li className="flex items-center gap-3">
      <span className="flex w-8 shrink-0 items-center justify-center">{sign}</span>
      <span>{children}</span>
    </li>
  )
}

/** A booking pill, small. */
function Pill({ className, children }: { className: string; children?: React.ReactNode }) {
  return <span className={'relative flex h-5 w-[30px] items-center justify-center overflow-hidden rounded border ' + className}>{children}</span>
}

