import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, Plus, Search, Star, X } from 'lucide-react'
import { MenuCategory, MenuItem, getMenu, newMenuItemId, removeMenuItem, saveMenuItem } from '../utils/restaurantMenu'
import { NumInput } from './NumInput'
import { peso } from '../utils/helpers'
import { getAllTabLines } from '../utils/tabs'
import { askConfirm } from '../utils/confirm'
import { showToast } from '../utils/toast'

interface DrawerState {
  mode: 'edit' | 'add'
  catId: string
  itemId?: string
  original?: MenuItem
  originalCatId?: string
  name: string
  price: number
  note: string
  error: string
  saving: boolean
}

const INPUT_CLASS =
  'w-full min-h-[46px] px-3.5 py-2.5 text-[16px] font-semibold text-main bg-card border-[1.5px] border-ink-900/25 rounded-[10px] outline-none placeholder:font-normal placeholder:text-[#8A8375] focus:border-gold-500 focus:ring-2 focus:ring-gold-400/25 transition-colors'

/**
 * Restaurant → Menu: Printed Ledger + Slide-Over Drawer.
 *
 * Replaces invisible inline inputs and adjacent `×` buttons with a clear
 * single-sheet ledger, sticky category index, search, explicit Edit/Add drawer
 * with `₱ > 0` validation, and red-confirmed removal with Undo.
 */
export function MenuTab() {
  const [menu, setMenu] = useState<MenuCategory[] | null>(null)
  const [ordered, setOrdered] = useState<Record<string, number> | null>(null)
  const [query, setQuery] = useState('')
  const [activeCatId, setActiveCatId] = useState<string>('')
  const [justSavedId, setJustSavedId] = useState<string | null>(null)
  const [drawer, setDrawer] = useState<DrawerState | null>(null)
  const savedTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => {
    let alive = true
    getAllTabLines()
      .then(lines => {
        if (!alive) return
        const counts: Record<string, number> = {}
        for (const l of lines) {
          if (l.kind === 'charge') counts[l.description] = (counts[l.description] || 0) + Number(l.qty || 1)
        }
        setOrdered(counts)
      })
      .catch(() => {})
    return () => { alive = false }
  }, [])

  useEffect(() => {
    let alive = true
    getMenu().then(m => {
      if (!alive) return
      setMenu(m)
      setActiveCatId(prev => prev || m[0]?.id || '')
    })
    return () => { alive = false }
  }, [])

  useEffect(() => () => {
    if (savedTimer.current) clearTimeout(savedTimer.current)
  }, [])

  useEffect(() => {
    if (!drawer) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !drawer.saving) setDrawer(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [drawer])

  const flashSaved = (itemId: string) => {
    setJustSavedId(itemId)
    if (savedTimer.current) clearTimeout(savedTimer.current)
    savedTimer.current = setTimeout(() => setJustSavedId(null), 2400)
  }

  const bestSellerName = useMemo(() => {
    if (!menu || !ordered) return null
    let topName: string | null = null
    let topCount = 0
    for (const c of menu) {
      for (const item of c.items) {
        const count = ordered[item.name] || 0
        if (count > topCount) {
          topCount = count
          topName = item.name
        }
      }
    }
    return topName
  }, [menu, ordered])

  const totalDishes = useMemo(
    () => (menu ? menu.reduce((sum, c) => sum + c.items.length, 0) : 0),
    [menu],
  )

  const filteredCategories = useMemo(() => {
    if (!menu) return []
    const q = query.trim().toLowerCase()
    if (!q) return menu
    return menu
      .map(c => ({
        ...c,
        items: c.items.filter(i => (i.name + ' ' + (i.note || '')).toLowerCase().includes(q)),
      }))
      .filter(c => c.items.length > 0)
  }, [menu, query])

  const jumpToCategory = (catId: string) => {
    setActiveCatId(catId)
    const el = document.getElementById('menu-cat-' + catId)
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  const openEditDrawer = (catId: string, item: MenuItem) => {
    setDrawer({
      mode: 'edit',
      catId,
      itemId: item.id,
      original: item,
      originalCatId: catId,
      name: item.name,
      price: item.price,
      note: item.note || '',
      error: '',
      saving: false,
    })
  }

  const openAddDrawer = (catId?: string) => {
    const fallbackCat = catId || activeCatId || menu?.[0]?.id || ''
    setDrawer({
      mode: 'add',
      catId: fallbackCat,
      name: '',
      price: 0,
      note: '',
      error: '',
      saving: false,
    })
  }

  const handleSaveDrawer = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!drawer || !menu || drawer.saving) return

    const name = drawer.name.trim()
    const price = Number(drawer.price)
    const note = drawer.note.trim()

    if (!name) {
      setDrawer(d => d && { ...d, error: 'Please enter a dish name.' })
      return
    }
    if (!(price > 0)) {
      setDrawer(d => d && { ...d, error: 'Price must be greater than ₱0.' })
      return
    }

    const targetCat = menu.find(c => c.id === drawer.catId)
    if (!targetCat) return

    const itemId = drawer.mode === 'add' ? newMenuItemId(drawer.catId) : drawer.itemId!
    const nextItem: MenuItem = {
      id: itemId,
      name,
      price,
      note: note || undefined,
    }

    const existingIdx = targetCat.items.findIndex(i => i.id === itemId)
    const sortOrder =
      drawer.mode === 'add' || existingIdx === -1
        ? targetCat.items.length + 1
        : existingIdx + 1

    setDrawer(d => d && { ...d, error: '', saving: true })
    try {
      await saveMenuItem(drawer.catId, nextItem, sortOrder)
      setMenu(prev => {
        if (!prev) return prev
        if (drawer.mode === 'add') {
          return prev.map(c => (c.id === drawer.catId ? { ...c, items: [...c.items, nextItem] } : c))
        }
        const sameCategory = drawer.originalCatId === drawer.catId
        return prev.map(c => {
          if (sameCategory && c.id === drawer.catId) {
            return { ...c, items: c.items.map(i => (i.id === itemId ? nextItem : i)) }
          }
          if (!sameCategory && c.id === drawer.originalCatId) {
            return { ...c, items: c.items.filter(i => i.id !== itemId) }
          }
          if (!sameCategory && c.id === drawer.catId) {
            return { ...c, items: [...c.items, nextItem] }
          }
          return c
        })
      })
      setActiveCatId(drawer.catId)
      setDrawer(null)
      flashSaved(itemId)
      showToast(drawer.mode === 'add' ? `${name} added at ${peso(price)}.` : `Saved ${name} (${peso(price)}).`)
    } catch {
      setDrawer(d => d && { ...d, saving: false, error: 'Could not save. Please try again.' })
      showToast(`Could not save ${name}. Please try again.`, 'error')
    }
  }

  const handleRemoveFromDrawer = async () => {
    if (!drawer || drawer.mode !== 'edit' || !drawer.original || !drawer.originalCatId || !menu || drawer.saving) return
    const original = drawer.original
    const originalCatId = drawer.originalCatId
    const cat = menu.find(c => c.id === originalCatId)
    const originalIdx = cat ? cat.items.findIndex(i => i.id === original.id) : -1

    const ok = await askConfirm({
      title: `Remove ${original.name} from the menu?`,
      message: 'Guests will no longer see it. Orders already taken keep its name and price.',
      confirmLabel: 'Remove dish',
      tone: 'danger',
    })
    if (!ok) return

    setDrawer(d => d && { ...d, saving: true, error: '' })
    try {
      await removeMenuItem(original.id)
      setMenu(prev =>
        prev
          ? prev.map(c => (c.id === originalCatId ? { ...c, items: c.items.filter(i => i.id !== original.id) } : c))
          : prev,
      )
      setDrawer(null)
      showToast(`Removed ${original.name} from the menu.`, 'info', {
        label: 'Undo',
        run: () => {
          const restoreOrder = originalIdx >= 0 ? originalIdx + 1 : 1
          void saveMenuItem(originalCatId, original, restoreOrder)
            .then(() => {
              setMenu(prev =>
                prev
                  ? prev.map(c => {
                      if (c.id !== originalCatId) return c
                      if (c.items.some(i => i.id === original.id)) return c
                      const at = originalIdx >= 0 ? Math.min(originalIdx, c.items.length) : c.items.length
                      return { ...c, items: [...c.items.slice(0, at), original, ...c.items.slice(at)] }
                    })
                  : prev,
              )
              flashSaved(original.id)
              showToast(`Restored ${original.name}.`)
            })
            .catch(() => {
              showToast(`Could not restore ${original.name}. Please try again.`, 'error')
            })
        },
      })
    } catch {
      setDrawer(d => d && { ...d, saving: false, error: 'Could not remove dish. Please try again.' })
      showToast(`Could not remove ${original.name}. Please try again.`, 'error')
    }
  }

  if (!menu) {
    return (
      <div className="max-w-[1160px] mx-auto font-sans" aria-busy="true">
        <div className="flex flex-wrap items-end justify-between gap-4 mb-5">
          <div className="space-y-2">
            <div className="h-7 w-48 rounded-lg bg-paper-200 animate-pulse" />
            <div className="h-4 w-72 rounded bg-paper-200 animate-pulse" />
          </div>
          <div className="flex gap-2.5 w-full sm:w-auto">
            <div className="h-11 flex-1 sm:w-64 rounded-[11px] bg-paper-200 animate-pulse" />
            <div className="h-11 w-28 rounded-[10px] bg-paper-200 animate-pulse" />
          </div>
        </div>
        <div className="grid lg:grid-cols-[220px_minmax(0,1fr)] gap-5 items-start">
          <div className="hidden lg:block bg-card border border-soft rounded-2xl p-3 space-y-2">
            {Array.from({ length: 8 }, (_, i) => (
              <div key={i} className="h-9 rounded-lg bg-paper-100 animate-pulse" />
            ))}
          </div>
          <div className="bg-card border border-soft rounded-2xl p-5 space-y-4">
            {Array.from({ length: 6 }, (_, i) => (
              <div key={i} className="h-12 rounded-lg bg-paper-100 animate-pulse" />
            ))}
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="max-w-[1160px] mx-auto font-sans">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 mb-5">
        <div>
          <h1 className="font-display text-[22px] sm:text-[24px] font-extrabold tracking-tight text-main leading-tight">
            Restaurant menu
          </h1>
          <p className="text-[14px] text-[#5C574D] mt-1">
            {totalDishes} {totalDishes === 1 ? 'dish' : 'dishes'} across {menu.length} categories · Tap any dish to edit its price or details
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto sm:flex-1 sm:max-w-[540px] sm:justify-end">
          <div className="flex items-center gap-2 flex-1 min-w-[200px] min-h-[46px] px-3 bg-card border-[1.5px] border-soft rounded-[11px] focus-within:border-gold-500 focus-within:ring-2 focus-within:ring-gold-400/25 transition-colors">
            <Search className="w-4 h-4 text-[#5C574D] shrink-0" aria-hidden="true" />
            <input
              type="text"
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Find a dish…"
              aria-label="Find a dish on the menu"
              className="w-full bg-transparent text-[15.5px] text-main placeholder:text-[#5C574D] py-2 outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear search"
                className="w-7 h-7 rounded-full bg-softbg text-main inline-flex items-center justify-center hover:bg-paper-200 transition-colors cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => openAddDrawer()}
            className="inline-flex items-center justify-center gap-1.5 min-h-[46px] px-4 rounded-[10px] bg-ink-900 text-white text-[14.5px] font-semibold hover:bg-[#303030] active:scale-[0.98] transition-all cursor-pointer shrink-0"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            Add dish
          </button>
        </div>
      </div>

      {/* Category Rail + Printed Ledger Sheet */}
      <div className="grid grid-cols-1 lg:grid-cols-[220px_minmax(0,1fr)] gap-3 lg:gap-5 items-start">
        <aside
          aria-label="Menu categories"
          className="bg-card border border-soft rounded-xl lg:rounded-2xl p-2 lg:p-2.5 flex lg:flex-col gap-1.5 lg:gap-0.5 overflow-x-auto lg:overflow-y-auto lg:sticky lg:top-[116px] lg:max-h-[calc(100vh-140px)]"
        >
          {menu.map(cat => {
            const isActive = activeCatId === cat.id
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => jumpToCategory(cat.id)}
                className={
                  'flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-[13.5px] font-semibold text-left whitespace-nowrap lg:whitespace-normal shrink-0 lg:w-full transition-colors cursor-pointer ' +
                  (isActive
                    ? 'bg-gold-100 text-gold-800 border border-gold-400/60 lg:border-transparent'
                    : 'bg-page lg:bg-transparent text-main border border-soft lg:border-transparent hover:bg-page')
                }
              >
                <span className="truncate">{cat.name}</span>
                <span className="text-[12px] text-[#5C574D] tabular-nums shrink-0">{cat.items.length}</span>
              </button>
            )
          })}
        </aside>

        <section className="bg-card border border-soft rounded-2xl overflow-hidden shadow-soft">
          {filteredCategories.length === 0 ? (
            <div className="px-5 py-12 text-center">
              <p className="text-[15px] font-medium text-[#5C574D]">
                No dishes match “{query.trim()}”.
              </p>
              <button
                type="button"
                onClick={() => setQuery('')}
                className="mt-3 inline-flex items-center justify-center min-h-[40px] px-4 rounded-[9px] border border-ink-900/25 bg-card text-[14px] font-semibold text-main hover:bg-page cursor-pointer"
              >
                Clear search
              </button>
            </div>
          ) : (
            filteredCategories.map(cat => (
              <div
                key={cat.id}
                id={'menu-cat-' + cat.id}
                className="border-b border-soft last:border-b-0 scroll-mt-[120px]"
              >
                <div className="flex items-baseline justify-between gap-3 px-4 sm:px-5 py-3.5 bg-page border-b border-soft">
                  <h2 className="font-display text-[17px] font-bold text-main">
                    {cat.name}
                    {cat.note && (
                      <span className="ml-2 font-sans text-[13px] font-medium text-[#5C574D]">
                        {cat.note}
                      </span>
                    )}
                  </h2>
                  <span className="text-[13px] font-medium text-[#5C574D] tabular-nums shrink-0">
                    {cat.items.length} {cat.items.length === 1 ? 'dish' : 'dishes'}
                  </span>
                </div>

                {cat.items.length === 0 ? (
                  <p className="px-4 sm:px-5 py-5 text-[14px] text-[#5C574D]">
                    No dishes in {cat.name} yet.
                  </p>
                ) : (
                  <div>
                    {cat.items.map(item => {
                      const count = ordered ? ordered[item.name] || 0 : null
                      const isBest = bestSellerName === item.name
                      const isSaved = justSavedId === item.id
                      return (
                        <div
                          key={item.id}
                          role="button"
                          tabIndex={0}
                          onClick={() => openEditDrawer(cat.id, item)}
                          onKeyDown={e => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault()
                              openEditDrawer(cat.id, item)
                            }
                          }}
                          className={
                            'flex items-center justify-between gap-3 min-h-[58px] px-4 sm:px-5 py-2.5 border-b border-ink-900/[0.08] last:border-b-0 cursor-pointer transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold-500 ' +
                            (isSaved ? 'bg-emerald-50' : 'hover:bg-page')
                          }
                        >
                          <div className="min-w-0 flex-1">
                            <div className="text-[16px] font-bold text-main leading-snug">
                              {item.name}
                            </div>
                            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 mt-0.5">
                              {item.note && (
                                <span className="text-[13px] italic text-[#5C574D]">
                                  {item.note}
                                </span>
                              )}
                              {count !== null && (
                                isBest ? (
                                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-gold-100 border border-gold-400/60 text-gold-800 text-[12px] font-bold">
                                    <Star className="w-3 h-3 fill-current" aria-hidden="true" />
                                    Best seller · {count.toLocaleString()} ordered
                                  </span>
                                ) : (
                                  <span className="text-[13px] font-medium text-[#5C574D] tabular-nums">
                                    {count > 0 ? `${count.toLocaleString()} ordered` : 'No orders yet'}
                                  </span>
                                )
                              )}
                              {isSaved && (
                                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-[12.5px] font-bold">
                                  <Check className="w-3 h-3" aria-hidden="true" />
                                  Saved
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-3 shrink-0">
                            <span className="font-display text-[17px] font-bold tabular-nums text-main">
                              {peso(item.price)}
                            </span>
                            <button
                              type="button"
                              onClick={e => {
                                e.stopPropagation()
                                openEditDrawer(cat.id, item)
                              }}
                              aria-label={`Edit ${item.name}`}
                              className="min-h-[40px] px-3.5 rounded-[9px] text-[13.5px] font-semibold bg-page border border-soft text-main hover:bg-gold-100 hover:border-gold-400 active:scale-[0.98] transition-all cursor-pointer"
                            >
                              Edit
                            </button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}

                <div className="px-4 sm:px-5 py-2 border-t border-dashed border-ink-900/15">
                  <button
                    type="button"
                    onClick={() => openAddDrawer(cat.id)}
                    className="inline-flex items-center gap-1.5 min-h-[40px] px-1 text-[14px] font-bold text-brand-text hover:underline cursor-pointer"
                  >
                    <Plus className="w-4 h-4" aria-hidden="true" />
                    Add dish to {cat.name}
                  </button>
                </div>
              </div>
            ))
          )}
        </section>
      </div>

      {/* Slide-Over Edit / Add Drawer */}
      {drawer && createPortal(
        <div
          className="fixed inset-0 z-[60] bg-ink-900/45 flex items-end sm:items-stretch sm:justify-end"
          onClick={e => {
            if (e.target === e.currentTarget && !drawer.saving) setDrawer(null)
          }}
        >
          <form
            onSubmit={handleSaveDrawer}
            role="dialog"
            aria-modal="true"
            aria-label={drawer.mode === 'add' ? 'Add a new dish' : 'Edit dish'}
            className="w-full sm:max-w-[420px] max-h-[88dvh] sm:max-h-none sm:h-full bg-card rounded-t-2xl sm:rounded-none shadow-sheet flex flex-col overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-soft flex items-center justify-between shrink-0">
              <h3 className="font-display text-[18px] font-bold text-main">
                {drawer.mode === 'add' ? 'Add a new dish' : 'Edit dish'}
              </h3>
              <button
                type="button"
                disabled={drawer.saving}
                onClick={() => setDrawer(null)}
                className="min-h-[36px] px-3 rounded-lg border border-ink-900/20 bg-card text-[13.5px] font-semibold text-main hover:bg-page cursor-pointer disabled:opacity-50"
              >
                Close
              </button>
            </div>

            <div className="p-5 overflow-y-auto flex-1 space-y-4">
              <div>
                <label htmlFor="menu-drawer-name" className="block text-[13.5px] font-bold text-main mb-1.5">
                  Dish name
                </label>
                <input
                  id="menu-drawer-name"
                  type="text"
                  autoFocus
                  value={drawer.name}
                  onChange={e => setDrawer(d => d && { ...d, name: e.target.value, error: '' })}
                  placeholder="e.g. Sizzling Sisig"
                  className={INPUT_CLASS}
                />
              </div>

              <div>
                <label htmlFor="menu-drawer-price" className="block text-[13.5px] font-bold text-main mb-1.5">
                  Price
                </label>
                <div className="flex items-center gap-2 min-h-[46px] px-3.5 bg-card border-[1.5px] border-ink-900/25 rounded-[10px] focus-within:border-gold-500 focus-within:ring-2 focus-within:ring-gold-400/25 transition-colors">
                  <span className="font-display text-[17px] font-bold text-[#5C574D]" aria-hidden="true">₱</span>
                  <NumInput
                    value={drawer.price}
                    onChange={n => setDrawer(d => d && { ...d, price: n, error: '' })}
                    onFocus={e => e.currentTarget.select()}
                    placeholder="0"
                    aria-label="Dish price in pesos"
                    className="w-full bg-transparent font-display text-[18px] font-bold tabular-nums text-main outline-none py-2"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="menu-drawer-note" className="block text-[13.5px] font-bold text-main mb-1.5">
                  Choices or note (optional)
                </label>
                <input
                  id="menu-drawer-note"
                  type="text"
                  value={drawer.note}
                  onChange={e => setDrawer(d => d && { ...d, note: e.target.value })}
                  placeholder="e.g. Buttered | Sinagang | Tinola"
                  className={INPUT_CLASS}
                />
              </div>

              <div>
                <label htmlFor="menu-drawer-cat" className="block text-[13.5px] font-bold text-main mb-1.5">
                  Category
                </label>
                <select
                  id="menu-drawer-cat"
                  value={drawer.catId}
                  onChange={e => setDrawer(d => d && { ...d, catId: e.target.value })}
                  className={INPUT_CLASS}
                >
                  {menu.map(c => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>

              {drawer.error && (
                <div role="alert" className="px-3 py-2.5 rounded-[9px] bg-danger-50 border border-danger-200 text-danger-600 text-[13.5px] font-semibold">
                  {drawer.error}
                </div>
              )}
            </div>

            <div className="px-5 py-4 border-t border-soft bg-page flex flex-col gap-3 shrink-0">
              <button
                type="submit"
                disabled={drawer.saving}
                className="w-full min-h-[46px] rounded-[10px] bg-ink-900 text-white text-[15px] font-semibold hover:bg-[#303030] active:scale-[0.99] transition-all cursor-pointer disabled:opacity-60"
              >
                {drawer.saving ? 'Saving…' : drawer.mode === 'add' ? 'Add to menu' : 'Save changes'}
              </button>

              {drawer.mode === 'edit' && (
                <button
                  type="button"
                  disabled={drawer.saving}
                  onClick={handleRemoveFromDrawer}
                  className="w-full min-h-[44px] rounded-[10px] bg-danger-50 border border-danger-200 text-danger-600 text-[14.5px] font-semibold hover:bg-danger-100 active:scale-[0.99] transition-all cursor-pointer disabled:opacity-60"
                >
                  Remove from menu
                </button>
              )}
            </div>
          </form>
        </div>,
        document.body,
      )}
    </div>
  )
}
