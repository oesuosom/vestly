import type { HistoricalPricesCache, HoldingPriceHistory } from '@/types'

/**
 * The price history cache: one price per day for each holding, downloaded
 * again whenever it's missing, so it's never in backups.
 *
 * Stored compactly (#150): per holding, the first date, the days between each
 * price and the one before, and the prices rounded (see `roundPrice`). Written
 * out as `{ date, pricePLN }` objects it took about 50 characters a day and
 * most of the browser's ~5 MB; this is about 4.7× smaller. Only `load` and
 * `save` see the stored form; the rest of the app gets `{ date, pricePLN }`.
 *
 * The version in the key changes when a stored cache can't be read the new way,
 * so it's downloaded again: v6 dropped histories with EODHD's current price
 * mixed in, v7 is the compact form. Earlier versions' keys are removed on start
 * (`removeOldHistoricalPriceKeys`) so they don't take up space.
 */
export const HISTORICAL_PRICES_STORAGE_KEY = 'ft_historical_prices_v7'
const KEY_FAMILY = 'ft_historical_prices'
const TTL_DAYS = 7

// Fired after the cache is written so mounted consumers (e.g. the chart hook) can pick up
// writes made from elsewhere in the tree — like the "Rebuild" button in the settings overlay
// — without a full page reload.
export const HISTORICAL_PRICES_UPDATED_EVENT = 'ft:historical-prices-updated'

/** A holding's history as stored: its first date, then days since the previous price for each later one. */
type StoredHistory = Omit<HoldingPriceHistory, 'prices'> & {
  from?: string
  gaps: number[]
  prices: number[]
}
type StoredCache = Omit<HistoricalPricesCache, 'histories'> & { histories: StoredHistory[] }

const DAY_MS = 86_400_000
const dayNumber = (date: string) => Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10)) / DAY_MS
const dateOf = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10)

/**
 * 4 decimals, which is well under a grosz for anything worth 1 PLN or more.
 * Below that (cheap coins), 6 significant digits, so a price like 0.0000812
 * keeps its digits instead of rounding to 0.0001.
 */
export function roundPrice(price: number): number {
  return Math.abs(price) >= 1 ? Math.round(price * 1e4) / 1e4 : Number(price.toPrecision(6))
}

export function toStored(cache: HistoricalPricesCache): StoredCache {
  return {
    ...cache,
    histories: cache.histories.map(({ prices, ...rest }) => {
      const days = prices.map((p) => dayNumber(p.date))
      return {
        ...rest,
        ...(prices.length > 0 && { from: prices[0].date }),
        gaps: days.slice(1).map((day, i) => day - days[i]),
        prices: prices.map((p) => roundPrice(p.pricePLN)),
      }
    }),
  }
}

/** The cache as the app uses it, or null when the stored value isn't in the expected form. */
export function fromStored(stored: StoredCache): HistoricalPricesCache | null {
  if (!stored || !Array.isArray(stored.histories)) return null
  const histories: HoldingPriceHistory[] = []
  for (const { from, gaps, prices, ...rest } of stored.histories) {
    if (!Array.isArray(gaps) || !Array.isArray(prices) || !gaps.every(Number.isFinite)) return null
    if (prices.length > 0 ? gaps.length !== prices.length - 1 || typeof from !== 'string' : gaps.length !== 0) return null
    let day = prices.length > 0 ? dayNumber(from as string) : 0
    if (Number.isNaN(day)) return null
    histories.push({
      ...rest,
      prices: prices.map((pricePLN, i) => {
        if (i > 0) day += gaps[i - 1]
        return { date: dateOf(day), pricePLN }
      }),
    })
  }
  return { ...stored, histories }
}

export function loadHistoricalPricesCache(): HistoricalPricesCache | null {
  try {
    const raw = localStorage.getItem(HISTORICAL_PRICES_STORAGE_KEY)
    if (!raw) return null
    return fromStored(JSON.parse(raw) as StoredCache)
  } catch {
    return null
  }
}

export function saveHistoricalPricesCache(cache: HistoricalPricesCache): void {
  const json = JSON.stringify(toStored(cache))
  try {
    localStorage.setItem(HISTORICAL_PRICES_STORAGE_KEY, json)
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event(HISTORICAL_PRICES_UPDATED_EVENT))
    }
  } catch (err) {
    // Storage is full. The chart still works from what it downloaded; it just
    // downloads it again next time.
    console.error(
      `[storage] Price history for ${cache.histories.length} holdings (${Math.round(json.length / 1024)} KB) didn't fit in the browser's storage, so it will be downloaded again next time.`,
      err,
    )
  }
}

/** Remove price history saved under an earlier version's key. */
export function removeOldHistoricalPriceKeys(): void {
  const old: string[] = []
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)
    if (key?.startsWith(KEY_FAMILY) && key !== HISTORICAL_PRICES_STORAGE_KEY) old.push(key)
  }
  for (const key of old) localStorage.removeItem(key)
}

export function isHistoricalCacheFresh(cache: HistoricalPricesCache | null): boolean {
  if (!cache) return false
  return new Date(cache.expiresAt) > new Date()
}

/**
 * Have every open holding's history fetched again in full the next time it's
 * needed. What's saved stays until then: closed holdings' can't be fetched again.
 */
export function expireHistoricalPricesCache(): void {
  const cache = loadHistoricalPricesCache()
  if (cache) saveHistoricalPricesCache({ ...cache, expiresAt: new Date(0).toISOString() })
}

export { TTL_DAYS }
