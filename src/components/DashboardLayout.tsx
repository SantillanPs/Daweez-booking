import React, { useState, useEffect, useLayoutEffect, useMemo, useRef, useCallback } from 'react'
import { supabase } from '../utils/supabaseClient'
import { Link, Outlet, useNavigate, useLocation } from '@tanstack/react-router'
import { useBookings } from '../hooks/useBookings'
import { DashboardDataContext } from './DashboardContext'
import {
  Check, RefreshCw, LogOut, Settings, ConciergeBell, Utensils, Boxes, PhilippinePeso
} from 'lucide-react'
import logo from '../assets/logo.png'
import { ToastHost } from './Toast'
import { ConfirmHost } from './ConfirmDialog'
import { NewTag } from './NewMark'
import { markSeen } from '../utils/newMarks'
import { ConnectionBand } from './ConnectionBand'
import { BookingRequestsProvider } from './calendar/BookingRequestsHost'

/**
 * **Four tabs, and the screens inside each** (the owner's ruling, 2026-10-04 — it replaced the six-tab idea on
 * card k75).
 *
 * There used to be eight tabs in one row, one per screen. A tab is now a part of the hotel, and it opens on the
 * screen staff use most: the FIRST in its list. The other screens are sub-tabs under the top bar, one tap away.
 * A new screen goes inside its part — it never becomes a fifth tab, and it never goes in the bottom bar, which
 * holds these four and nothing else.
 *
 * The addresses did not move (`/guests` is still Agencies, `/expenses` Today's money, `/analytics` the Earnings
 * report, `/housekeeping` the stock room), so an old bookmark lands where it always did.
 *
 * A part with one screen shows no sub-tabs. Restaurant has two: Orders, where the order is taken, and Kitchen,
 * where the cook reads it (Sebastian, 2026-10-04). Every screen is open to every member of staff — they swap
 * places through the day, and nothing is off limits to them.
 */
const TABS = [
  {
    label: 'Front desk', Icon: ConciergeBell,
    screens: [
      { label: 'Calendar', to: '/calendar' },
      { label: 'History', to: '/bookings' },
      { label: 'Bills & receipts', to: '/bills' },
      { label: 'Agencies', to: '/guests' },
    ],
  },
  {
    label: 'Restaurant', Icon: Utensils,
    screens: [
      { label: 'Orders', to: '/restaurant' },
      // Kitchen disabled for now
      // { label: 'Kitchen', to: '/restaurant/kitchen' },
      { label: 'Menu', to: '/restaurant/menu' },
      { label: 'History', to: '/restaurant/history', isNew: 'restaurant-history-2' },
    ],
  },
  {
    label: 'Inventory', Icon: Boxes,
    screens: [
      { label: 'Stock room', to: '/housekeeping' },
      { label: 'What a dish uses', to: '/housekeeping/dishes' },
      { label: 'Cleaning checklist', to: '/housekeeping/cleaning' },
    ],
  },
  {
    label: 'Cash Flow', Icon: PhilippinePeso,
    screens: [
      { label: "Today's money", to: '/expenses' },
      { label: 'Earnings report', to: '/analytics' },
    ],
  },
]

/**
 * The gold mark under a row of tabs slides to the one that is on, instead of jumping
 * (the owner approved the Front desk's microinteractions, 2026-10-15). It measures the
 * link marked `aria-current` and hands its place to `.fd-mark` as CSS variables; it is
 * placed once before it is allowed to move, so a page never opens with it flying in.
 */
function useSlideMark<T extends HTMLElement>(on: string | undefined) {
  const ref = useRef<T>(null)
  useLayoutEffect(() => {
    const box = ref.current
    if (!box) return
    const place = () => {
      const tab = box.querySelector<HTMLElement>('[aria-current]')
      box.style.setProperty('--mark-x', (tab ? tab.offsetLeft : 0) + 'px')
      box.style.setProperty('--mark-w', (tab ? tab.offsetWidth : 0) + 'px')
    }
    place()
    const ready = requestAnimationFrame(() => box.setAttribute('data-mark-ready', ''))
    const watch = new ResizeObserver(place)
    watch.observe(box)
    return () => { cancelAnimationFrame(ready); watch.disconnect() }
  }, [on])
  return ref
}

export function DashboardLayout() {
  const navigate = useNavigate()
  const location = useLocation()
  const {
    rooms, venues, bookings, allBookings, feeds, partnerDeals, expenses, expenseCategories,
    cancelBooking, deleteBooking, createManualBooking, updateBooking,
    triggerOTASync, updateFeedUrls, updateRoomRate, updateRoomBreakfastPrice, updateRoomHourPrices, isLoading,
    createPartnerDeal, savePartnerDeals, deletePartnerDeal,
    createExpenseCategory, updateExpenseCategory, deleteExpenseCategory, createExpense, deleteExpense
  } = useBookings()

  const [syncSuccessMsg, setSyncSuccessMsg] = useState('')
  const [isSyncing, setIsSyncing] = useState(false)
  // A sync that went through says so on the button itself for a moment.
  const [synced, setSynced] = useState(false)
  // The promo ON/OFF switch is retired (card k128): there is ONE price now, so
  // there is nothing left to switch. A room's price is simply its price.

  // Where the desk is now. The tab is found by the start of the address, so `/housekeeping/dishes` still lights
  // up Stock; the screen is the exact match, or the tab's first screen when the address names none.
  const here = location.pathname.replace(/\/+$/, '') || '/'
  const currentTab = TABS.find(tab => tab.screens.some(s => here === s.to || here.startsWith(s.to + '/')))
  const currentScreen = currentTab?.screens.find(s => s.to === here) ?? currentTab?.screens[0]
  const subTabs = currentTab && currentTab.screens.length > 1 ? currentTab.screens : null
  const isCalendarTab = here === '/calendar' || here === '/'
  const isSettings = here === '/settings'
  // The till is used on a tablet or a phone most of the time (Sebastian, 2026-10-04). It
  // fills the screen and scrolls only its menu, so who is being served and the order
  // itself stay in reach of a thumb — unless the screen is too short for that (a phone on
  // its side), where the page scrolls as it always did.
  const isTill = here === '/restaurant'
  const tabsRef = useSlideMark<HTMLElement>(currentTab?.label)
  const subRef = useSlideMark<HTMLDivElement>(currentScreen?.to)

  // 'local': the hotel login is shared, so logging out here must not log out every other tablet.
  const handleLogout = useCallback(() => {
    supabase.auth.signOut({ scope: 'local' }).finally(() => navigate({ to: '/login' }))
  }, [navigate])

  const handleTriggerSync = async () => {
    if (isSyncing) return
    try {
      setIsSyncing(true)
      const n = await triggerOTASync()
      setSynced(true)
      setTimeout(() => setSynced(false), 2000)
      setSyncSuccessMsg(`Sync done — added ${n} bookings.`)
      setTimeout(() => setSyncSuccessMsg(''), 4000)
    } catch {
      setSyncSuccessMsg('Sync failed. Try again.')
      setTimeout(() => setSyncSuccessMsg(''), 3000)
    } finally {
      setIsSyncing(false)
    }
  }

  useEffect(() => {
    triggerOTASync().catch(() => {})
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') triggerOTASync().catch(() => {})
    }, 300000)
    return () => clearInterval(id)
  }, [triggerOTASync])

  // Built again only when something in it changes. It was a new object on every render of
  // this bar — each Sync flash, each change of screen — and every screen reading it, the
  // calendar among them, redrew with it.
  const data = useMemo(() => ({
    rooms, venues, bookings, allBookings, feeds, partnerDeals, expenses, expenseCategories, isLoading,
    cancelBooking, deleteBooking, createManualBooking, updateBooking,
    triggerOTASync, updateFeedUrls, updateRoomRate, updateRoomBreakfastPrice, updateRoomHourPrices, createPartnerDeal, savePartnerDeals, deletePartnerDeal,
    createExpenseCategory, updateExpenseCategory, deleteExpenseCategory, createExpense, deleteExpense,
    onLogout: handleLogout
  }), [rooms, venues, bookings, allBookings, feeds, partnerDeals, expenses, expenseCategories, isLoading,
    cancelBooking, deleteBooking, createManualBooking, updateBooking,
    triggerOTASync, updateFeedUrls, updateRoomRate, updateRoomBreakfastPrice, updateRoomHourPrices, createPartnerDeal, savePartnerDeals, deletePartnerDeal,
    createExpenseCategory, updateExpenseCategory, deleteExpenseCategory, createExpense, deleteExpense, handleLogout])

  return (
    <DashboardDataContext.Provider value={data}>
      <BookingRequestsProvider>
      <div className={isCalendarTab ? "h-screen bg-background flex flex-col overflow-hidden pb-[calc(57px+env(safe-area-inset-bottom,0px))] lg:pb-0"
        : isTill ? "min-h-[100dvh] tall:h-[100dvh] tall:min-h-0 tall:flex tall:flex-col tall:overflow-hidden bg-background pb-[calc(57px+env(safe-area-inset-bottom,0px))] lg:pb-0"
          : "min-h-screen bg-background pb-20 lg:pb-6"}>
        <header className={`sticky top-0 z-40 bg-card border-b border-soft ${isCalendarTab || isTill ? 'flex-shrink-0' : ''}`}>
          <div className="max-w-[1600px] mx-auto px-4 sm:px-6 h-[56px] flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 shrink-0">
              {/* The hotel's own mark (Sebastian, 2026-10-05: "use this as the logo on the top
                  left"). A sparkle on a gold tile stood here, which was nobody's logo. The
                  hotel's name is beside it in words, so the picture itself says nothing to a
                  screen reader. */}
              <img src={logo} alt="" width={40} height={40} className="w-10 h-10 shrink-0" />
              <div className="leading-tight">
                <h1 className="text-[13px] font-bold tracking-tight text-main font-display">Daweez PMS</h1>
                <p className="text-[11px] text-muted font-medium hidden sm:block -mt-0.5">Pension House</p>
              </div>
            </div>

            <nav ref={tabsRef} aria-label="Main" className="relative hidden lg:flex items-center gap-1 p-1 bg-page/70 border border-soft rounded-xl">
              <span aria-hidden="true" className="fd-mark top-1 bottom-1 rounded-lg bg-gold-400 shadow-sm" />
              {TABS.map(tab => {
                const isOn = tab === currentTab
                return (
                  <Link key={tab.label} to={tab.screens[0].to} activeOptions={{ exact: true }}
                    aria-current={isOn ? (currentScreen === tab.screens[0] ? 'page' : 'true') : undefined}
                    // A tablet held sideways is as wide as a PC and gets this bar too, so it is
                    // finger-sized (44px) unless there is a mouse.
                    className={'fd-tab relative flex items-center gap-1.5 px-3.5 min-h-11 mouse:min-h-8 text-sm font-medium rounded-lg transition-colors ' +
                      (isOn ? 'text-ink-900' : 'text-muted hover:text-brand-text hover:bg-card')}>
                    <tab.Icon className="w-4 h-4" aria-hidden="true" />
                    {tab.label}
                  </Link>
                )
              })}
            </nav>

            {/* Settings is the gear, and Logout sits past a divider: neither is one of the four tabs. They are
                finger-sized (44px) unless there is a mouse. */}
            <div className="flex items-center gap-1.5">
              <button
                onClick={handleTriggerSync}
                disabled={isSyncing}
                className={`hidden sm:flex items-center gap-1.5 h-11 mouse:h-8 text-xs font-semibold border rounded-xl px-3 transition-all cursor-pointer ${isSyncing ? 'bg-brand-primary/10 text-brand-text border-brand-primary/20' : synced ? 'fd-pop bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-card border-soft text-main hover:bg-softbg'}`}>
                {synced ? <Check className="w-3.5 h-3.5" /> : <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />}
                {isSyncing ? 'Syncing' : synced ? 'Up to date' : 'Sync'}
              </button>
              <Link to="/settings" activeOptions={{ exact: true }} aria-label="Settings" title="Settings"
                className={'fd-gear flex items-center justify-center w-11 h-11 mouse:w-8 mouse:h-8 border rounded-xl transition-colors ' +
                  (isSettings ? 'bg-gold-400 border-gold-400 text-ink-900' : 'bg-card border-soft text-muted hover:text-main hover:bg-softbg')}>
                <Settings className="w-4 h-4" aria-hidden="true" />
              </Link>
              <span className="w-px h-5 bg-soft mx-1" aria-hidden="true" />
              <button onClick={handleLogout} aria-label="Logout" className="flex items-center justify-center gap-1.5 w-11 sm:w-auto h-11 mouse:h-8 text-xs font-semibold text-muted border border-soft bg-card hover:bg-danger-50 hover:text-danger-600 hover:border-danger-200 sm:px-3 rounded-xl transition-colors cursor-pointer">
                <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Logout</span>
              </button>
            </div>
          </div>

          {subTabs && (
            <nav aria-label={currentTab?.label} className="border-t border-soft">
              <div ref={subRef} className="relative max-w-[1600px] mx-auto px-4 sm:px-6 flex gap-4 sm:gap-6 overflow-x-auto no-scrollbar">
                <span aria-hidden="true" className="fd-mark bottom-0 h-0.5 rounded-full bg-gold-600" />
                {subTabs.map(s => {
                  const isOn = s === currentScreen
                  return (
                    <Link key={s.to} to={s.to} activeOptions={{ exact: true }}
                      aria-current={isOn ? 'page' : undefined}
                      onClick={() => { if ('isNew' in s && s.isNew) markSeen(s.isNew) }}
                      className={'fd-sub flex items-center h-11 mouse:h-10 text-[13px] sm:text-sm font-medium whitespace-nowrap ' +
                        (isOn ? 'text-main' : 'text-muted hover:text-main')}>
                      {/* A new screen is its own sub-tab, so the sub-tab is the feature and wears the tag. */}
                      {'isNew' in s && s.isNew ? <span className="relative">{s.label}<NewTag id={s.isNew} /></span> : s.label}
                    </Link>
                  )
                })}
              </div>
            </nav>
          )}

          {/* Only while the hotel's records can't be reached, and a moment after they are back. */}
          <ConnectionBand />

          {/* Hangs under the header, however tall it is — with or without the sub-tabs. */}
          {syncSuccessMsg && (
            <div className="absolute top-full right-4 mt-2 animate-in fade-in slide-in-from-top-1">
              <div className="flex items-center gap-2 px-4 py-2.5 bg-card border border-soft text-sm font-medium rounded-xl shadow-soft">
                <span className="w-2 h-2 rounded-full bg-emerald-500" />
                {syncSuccessMsg}
              </div>
            </div>
          )}
        </header>

        {/* Every "saved" / "could not save" message in the staff app lands here. */}
        <ToastHost />
        {/* Every "are you sure?" in the staff app lands here too. */}
        <ConfirmHost />


        <div className={isCalendarTab
          ? "max-w-[1600px] w-full mx-auto px-4 sm:px-6 py-4 flex-1 min-h-0 flex flex-col overflow-hidden"
          : isTill ? "max-w-[1600px] w-full mx-auto px-4 sm:px-6 py-3 lg:py-4 tall:flex-1 tall:min-h-0 tall:flex tall:flex-col"
            : "max-w-[1600px] mx-auto px-4 sm:px-6 py-4"
        }>
          <Outlet />
        </div>

        {/* Tablet and phone: the four tabs, and only the four. A tab's other screens are the sub-tabs at the top. */}
        <nav aria-label="Main" className="fixed bottom-0 inset-x-0 z-40 bg-card border-t border-soft lg:hidden safe-bottom">
          <div className="flex h-14">
            {TABS.map(tab => {
              const isOn = tab === currentTab
              return (
                <Link key={tab.label} to={tab.screens[0].to} activeOptions={{ exact: true }}
                  aria-current={isOn ? (currentScreen === tab.screens[0] ? 'page' : 'true') : undefined}
                  className={'flex-1 flex flex-col items-center justify-center gap-0.5 border-t-2 -mt-px text-xs transition-colors ' +
                    (isOn ? 'border-gold-600 font-semibold text-brand-text' : 'border-transparent font-medium text-muted')}>
                  <tab.Icon className="w-5 h-5" aria-hidden="true" />
                  <span>{tab.label}</span>
                </Link>
              )
            })}
          </div>
        </nav>
      </div>
      </BookingRequestsProvider>
    </DashboardDataContext.Provider>
  )
}