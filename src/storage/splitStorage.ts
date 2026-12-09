import type { Account } from '@/types'
import { buildSplitBook, type SplitBook, type SplitLookup } from '@/domain/splits'
import { loadHistoricalPricesCache } from './historicalPriceStorage'

/**
 * Splits looked up on their own, by position key (#124): for a stock bought
 * in an import before it has a price history, or a closed holding, which
 * never fetches one. A cache: anything lost is looked up again.
 */
export const STOCK_SPLITS_STORAGE_KEY = 'ft_stock_splits'

/** Fired after the lookups are written, so the split book is built again. */
export const STOCK_SPLITS_UPDATED_EVENT = 'ft:stock-splits-updated'

export function loadSplitLookups(): Record<string, SplitLookup> {
  try {
    const raw = localStorage.getItem(STOCK_SPLITS_STORAGE_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : null
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, SplitLookup>) : {}
  } catch {
    return {}
  }
}

/** Adds `lookups` to the saved ones, replacing those of the same keys. */
export function saveSplitLookups(lookups: Record<string, SplitLookup>): void {
  if (Object.keys(lookups).length === 0) return
  try {
    localStorage.setItem(STOCK_SPLITS_STORAGE_KEY, JSON.stringify({ ...loadSplitLookups(), ...lookups }))
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(STOCK_SPLITS_UPDATED_EVENT))
  } catch {
    // localStorage quota exceeded: they are looked up again next time
  }
}

/**
 * The split book as saved right now: the cached price histories' splits and
 * the looked-up ones (see `buildSplitBook`). Read when it's needed rather than
 * from React state, so an import that has just looked splits up uses them.
 */
export function loadSplitBook(accounts: Account[]): SplitBook {
  return buildSplitBook(accounts, loadHistoricalPricesCache(), loadSplitLookups())
}
