import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HistoricalPricesCache, HoldingPricePoint } from '@/types'
import {
  HISTORICAL_PRICES_STORAGE_KEY,
  loadHistoricalPricesCache,
  removeOldHistoricalPriceKeys,
  roundPrice,
  saveHistoricalPricesCache,
} from './historicalPriceStorage'

// Price history is stored compactly (#150). Made-up prices only.

class MemoryStorage {
  #data = new Map<string, string>()
  getItem(key: string): string | null { return this.#data.get(key) ?? null }
  setItem(key: string, value: string): void { this.#data.set(key, String(value)) }
  removeItem(key: string): void { this.#data.delete(key) }
  clear(): void { this.#data.clear() }
  get length(): number { return this.#data.size }
  key(index: number): string | null { return [...this.#data.keys()][index] ?? null }
}
Object.defineProperty(globalThis, 'localStorage', { value: new MemoryStorage(), configurable: true })

/** Weekday prices from `from` for `days` calendar days, with the long decimals a PLN conversion gives. */
function weekdayPrices(from: string, days: number, start = 401.2345678901234): HoldingPricePoint[] {
  const points: HoldingPricePoint[] = []
  let price = start
  for (let i = 0; i < days; i++) {
    const d = new Date(Date.parse(from) + i * 86_400_000)
    if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue
    price *= 1 + Math.sin(i) / 97
    points.push({ date: d.toISOString().slice(0, 10), pricePLN: price })
  }
  return points
}

const cache = (prices: HoldingPricePoint[]): HistoricalPricesCache => ({
  histories: [{
    holdingId: 'h1', prices, source: 'yahoo', splits: [{ date: '2024-06-10', ratio: 2 }], currency: 'USD', reportedCurrency: 'USD',
  }],
  fetchedAt: '2026-12-01T08:00:00.000Z',
  expiresAt: '2026-12-08T08:00:00.000Z',
  providers: 'yahoo,nbp,coingecko',
})

describe('price history storage (#150)', () => {
  beforeEach(() => localStorage.clear())
  afterEach(() => vi.restoreAllMocks())

  it('loads back the same dates, prices to 4 decimals, and every other field', () => {
    const prices = weekdayPrices('2024-01-01', 400)
    saveHistoricalPricesCache(cache(prices))

    const loaded = loadHistoricalPricesCache()!
    const [history] = loaded.histories
    expect(history.prices.map((p) => p.date)).toEqual(prices.map((p) => p.date))
    history.prices.forEach((p, i) => expect(p.pricePLN).toBeCloseTo(prices[i].pricePLN, 4))
    expect(history).toMatchObject({ holdingId: 'h1', source: 'yahoo', splits: [{ date: '2024-06-10', ratio: 2 }], currency: 'USD', reportedCurrency: 'USD' })
    expect(loaded).toMatchObject({ fetchedAt: '2026-12-01T08:00:00.000Z', expiresAt: '2026-12-08T08:00:00.000Z', providers: 'yahoo,nbp,coingecko' })
  })

  it('keeps dates right across daylight saving changes, month ends and leap days', () => {
    const dates = ['2024-02-28', '2024-02-29', '2024-03-01', '2024-03-29', '2024-04-02', '2024-10-25', '2024-10-28', '2025-01-02']
    saveHistoricalPricesCache(cache(dates.map((date, i) => ({ date, pricePLN: 10 + i }))))
    expect(loadHistoricalPricesCache()!.histories[0].prices.map((p) => p.date)).toEqual(dates)
  })

  it('stores the first date, the gaps between days and plain numbers', () => {
    saveHistoricalPricesCache(cache([
      { date: '2026-01-02', pricePLN: 401.2345678 },
      { date: '2026-01-05', pricePLN: 402.5 },
      { date: '2026-01-06', pricePLN: 0.0000812345678 },
    ]))
    const stored = JSON.parse(localStorage.getItem(HISTORICAL_PRICES_STORAGE_KEY)!)
    expect(stored.histories[0]).toMatchObject({ from: '2026-01-02', gaps: [3, 1], prices: [401.2346, 402.5, 0.0000812346] })
  })

  it('keeps an empty history, such as one Yahoo refused', () => {
    saveHistoricalPricesCache({ ...cache([]), histories: [{ holdingId: 'h2', prices: [], refusedBy: 'yahoo' }] })
    expect(loadHistoricalPricesCache()!.histories).toEqual([{ holdingId: 'h2', prices: [], refusedBy: 'yahoo' }])
  })

  it('rounds to 4 decimals from 1 PLN up, and keeps 6 significant digits below', () => {
    expect(roundPrice(401.23456789)).toBe(401.2346)
    expect(roundPrice(1.00004)).toBe(1)
    expect(roundPrice(0.123456789)).toBe(0.123457)
    expect(roundPrice(0.0000812345678)).toBe(0.0000812346)
    expect(roundPrice(0)).toBe(0)
  })

  it('takes over 4× less space for 8 years of daily prices', () => {
    const prices = weekdayPrices('2018-12-01', 8 * 365)
    const before = JSON.stringify(cache(prices)).length
    saveHistoricalPricesCache(cache(prices))
    const after = localStorage.getItem(HISTORICAL_PRICES_STORAGE_KEY)!.length
    expect(before / after).toBeGreaterThan(4)
  })

  it('treats a stored value in another form as missing, so it is downloaded again', () => {
    localStorage.setItem(HISTORICAL_PRICES_STORAGE_KEY, JSON.stringify(cache([{ date: '2026-01-02', pricePLN: 40 }])))
    expect(loadHistoricalPricesCache()).toBeNull()
    localStorage.setItem(HISTORICAL_PRICES_STORAGE_KEY, JSON.stringify({ histories: [{ holdingId: 'h1', from: '2026-01-02', gaps: [1, 1], prices: [1, 2] }] }))
    expect(loadHistoricalPricesCache()).toBeNull()
    localStorage.setItem(HISTORICAL_PRICES_STORAGE_KEY, 'not json')
    expect(loadHistoricalPricesCache()).toBeNull()
  })

  it('logs the size when the price history does not fit, instead of failing quietly', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError') })

    expect(() => saveHistoricalPricesCache(cache(weekdayPrices('2024-01-01', 30)))).not.toThrow()
    expect(error).toHaveBeenCalledOnce()
    expect(error.mock.calls[0][0]).toMatch(/^\[storage\] Price history for 1 holdings \(\d+ KB\) didn't fit/)
  })

  it('removes price history saved under earlier keys, and nothing else', () => {
    for (const key of ['ft_historical_prices', 'ft_historical_prices_v5', 'ft_historical_prices_v6', HISTORICAL_PRICES_STORAGE_KEY, 'ft_price_cache_v3', 'other_app_key']) {
      localStorage.setItem(key, '{}')
    }
    removeOldHistoricalPriceKeys()
    expect([...Array(localStorage.length).keys()].map((i) => localStorage.key(i)).sort())
      .toEqual([HISTORICAL_PRICES_STORAGE_KEY, 'ft_price_cache_v3', 'other_app_key'].sort())
  })
})
