import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../utils/supabaseClient'
import { getAllDishStock } from '../../utils/stock'
import {
  getBookItems, getRestaurantStockOut, getStockIn, getStockOut, readStockInExpenses,
  type BookItem, type RestaurantOutGroup, type StockInLine, type StockOutLine,
} from '../../utils/stockBook'

/** The logbook's data, following the database live: the kitchen and the restaurant change the counts too
 *  (a sale takes its dish's pcs recipe off), and several staff use the screen at once. */
export function useInventoryBook(day: string) {
  const [items, setItems] = useState<BookItem[]>([])
  const [lines, setLines] = useState<StockInLine[]>([])
  const [outLines, setOutLines] = useState<StockOutLine[]>([])
  const [restaurantOut, setRestaurantOut] = useState<RestaurantOutGroup[]>([])
  const [linkedItemIds, setLinkedItemIds] = useState<Set<string>>(new Set())
  const [expensesOn, setExpensesOn] = useState(true)
  const [loaded, setLoaded] = useState(false)

  const reload = useCallback(() => Promise.all([
    getBookItems(),
    getStockIn(),
    getStockOut(),
    getRestaurantStockOut(day),
    getAllDishStock(),
    readStockInExpenses(),
  ])
    .then(([i, l, o, r, recipes, e]) => {
      setItems(i)
      setLines(l)
      setOutLines(o)
      setRestaurantOut(r)
      setLinkedItemIds(new Set(recipes.map(x => x.item_id)))
      setExpensesOn(e)
      setLoaded(true)
    })
    .catch(() => {}), [day])

  useEffect(() => {
    void reload()
    const channel = supabase.channel('inventory-book-' + Math.random().toString(36).slice(2))
    for (const table of ['inventory_items', 'stock_in', 'stock_out', 'stock_movements', 'menu_item_stock', 'app_settings'])
      channel.on('postgres_changes', { event: '*', schema: 'public', table }, () => { void reload() })
    channel.subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [reload])

  return {
    items, setItems,
    lines, setLines,
    outLines, setOutLines,
    restaurantOut,
    linkedItemIds,
    expensesOn, setExpensesOn,
    loaded, reload,
  }
}
