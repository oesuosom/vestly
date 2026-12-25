// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Account, type HistoricalPricesCache, type Holding, type Settings } from '@/types'
import { buildHistoricalPricesCache } from '@/services/market-data/yahooHistorical'

// Issue #119: a stock's price history uses actual closes, comes from one
// provider only, and reaches back to the purchase date.
// Made-up tickers and prices only; PLN prices, so no exchange rate is needed.

const now = '2026-01-01T00:00:00.000Z'

const bothOn: Settings = {
  ...DEFAULT_SETTINGS,
  priceProvider: { id: 'eodhd', apiKey: 'fake-eodhd', enabled: true },
  exchangeRateProvider: { id: 'yahoo', enabled: true },
  nbpEnabled: false,
  coinGeckoEnabled: false,
}
const yahooOnly: Settings = { ...bothOn, priceProvider: { ...bothOn.priceProvider, enabled: false } }
const eodhdOnly: Settings = { ...bothOn, exchangeRateProvider: { id: 'yahoo', enabled: false } }

const holding = (extra: Partial<Holding> = {}): Holding => ({
  id: 'h', accountId: 'a1', name: 'Example', ticker: 'EXMP', exchange: 'US', currency: 'PLN', category: 'stock',
  quantity: 1, purchasePrice: 10, currentPrice: 10, purchaseDate: '2026-01-02', createdAt: now, updatedAt: now, ...extra,
})
const account = (h: Holding): Account => ({
  id: 'a1', name: 'Test Broker', type: 'brokerage', createdAt: now, lastUpdated: now, holdings: [h],
})

/** Daily bars both providers serve: actual closes, and EODHD's dividend-adjusted ones. */
let bars: { date: string; close: number; adjusted_close: number }[]
let eodhdFails: boolean
/** What Yahoo answers other than its chart: 404 when it doesn't have the stock, 429 when it refuses. */
let yahooStatus: number | null

const fetchMock = vi.fn(async (input: unknown) => {
  const url = String(input)
  if (url.includes('/api/eodhd/splits/')) return Response.json([])
  if (url.includes('/api/eodhd/eod/')) {
    if (eodhdFails) return new Response('error', { status: 500 })
    return Response.json(bars)
  }
  if (url.includes('/v8/finance/chart/')) {
    if (yahooStatus !== null) return new Response('no', { status: yahooStatus })
    const from = Number(new URL(url, 'http://localhost').searchParams.get('period1')) * 1000
    const served = bars.filter((b) => Date.parse(`${b.date}T00:00:00Z`) >= from)
    return Response.json({
      chart: { result: [{
        meta: { currency: 'PLN' },
        timestamp: served.map((b) => Date.parse(`${b.date}T00:00:00Z`) / 1000),
        indicators: { quote: [{ close: served.map((b) => b.close) }] },
      }] },
    })
  }
  return new Response('not found', { status: 404 })
})

const urls = () => fetchMock.mock.calls.map(([u]) => String(u))
const period1Of = (date: string) => `period1=${Date.parse(`${date}T00:00:00Z`) / 1000}&`

/** A cache whose series for `h` ends on `lastDate`, from `source`, built with `providers` on. */
const cacheOf = (source: 'eodhd' | 'yahoo' | undefined, providers: string, lastDate = '2026-01-05'): HistoricalPricesCache => ({
  histories: [{ holdingId: 'h', prices: [{ date: '2026-01-02', pricePLN: 1 }, { date: lastDate, pricePLN: 1 }], currency: 'PLN', splits: [], ...(source && { source }) }],
  fetchedAt: '2026-01-05T12:00:00.000Z',
  expiresAt: '2099-01-01T00:00:00.000Z',
  providers,
})

beforeEach(() => {
  localStorage.clear()
  eodhdFails = false
  yahooStatus = null
  bars = [
    { date: '2026-01-02', close: 100, adjusted_close: 90 },
    { date: '2026-01-05', close: 102, adjusted_close: 92 },
    { date: '2026-01-06', close: 104, adjusted_close: 104 },
  ]
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  vi.unstubAllGlobals()
  fetchMock.mockClear()
})

const ACTUAL = [
  { date: '2026-01-02', pricePLN: 100 },
  { date: '2026-01-05', pricePLN: 102 },
  { date: '2026-01-06', pricePLN: 104 },
]

describe('price history sources (#119)', () => {
  it('gives the same actual closes from EODHD and Yahoo, not EODHD’s dividend-adjusted ones', async () => {
    const fromEodhd = await buildHistoricalPricesCache([account(holding())], eodhdOnly, null)
    const fromYahoo = await buildHistoricalPricesCache([account(holding())], yahooOnly, null)
    expect(fromEodhd.histories[0]).toMatchObject({ prices: ACTUAL, source: 'eodhd' })
    expect(fromYahoo.histories[0]).toMatchObject({ prices: ACTUAL, source: 'yahoo' })
  })

  it('fetches the whole history when a catch-up comes from the other provider, instead of joining them', async () => {
    eodhdFails = true
    const cache = await buildHistoricalPricesCache([account(holding())], bothOn, cacheOf('eodhd', 'eodhd,yahoo'))
    expect(cache.histories[0]).toEqual({ holdingId: 'h', prices: ACTUAL, currency: 'PLN', source: 'yahoo', reportedCurrency: 'PLN', splits: [], stock: 'EXMP.US', askedFrom: '2026-01-02', askedAt: expect.any(String) })
    const chart = urls().filter((u) => u.includes('/chart/'))
    expect(chart[0]).toContain(period1Of('2026-01-05')) // the catch-up
    expect(chart.at(-1)).toContain(period1Of('2026-01-02')) // then in full
  })

  it('extends a history from the same provider, keeping the cached days', async () => {
    const cache = await buildHistoricalPricesCache([account(holding())], yahooOnly, cacheOf('yahoo', 'yahoo'))
    expect(cache.histories[0]).toMatchObject({
      prices: [{ date: '2026-01-02', pricePLN: 1 }, { date: '2026-01-05', pricePLN: 102 }, { date: '2026-01-06', pricePLN: 104 }],
      source: 'yahoo',
    })
    expect(urls().filter((u) => u.includes('/chart/'))).toEqual([expect.stringContaining(period1Of('2026-01-05'))])
  })

  it('keeps where the cached days came from when a catch-up brings no new days', async () => {
    bars = []
    const cache = await buildHistoricalPricesCache([account(holding())], bothOn, cacheOf('eodhd', 'eodhd,yahoo'))
    expect(cache.histories[0]).toMatchObject({ prices: cacheOf('eodhd', '').histories[0].prices, source: 'eodhd' })
  })

  it('switching Yahoo on fetches an EODHD history again in full from Yahoo, even one that reaches today', async () => {
    const cache = await buildHistoricalPricesCache([account(holding())], bothOn, cacheOf('eodhd', 'eodhd', '2099-12-31'))
    expect(cache.histories[0]).toMatchObject({ prices: ACTUAL, source: 'yahoo' })
    expect(urls().some((u) => u.includes('/api/eodhd/'))).toBe(false)
  })

  it('switching EODHD on keeps a Yahoo history, and asks nobody for one that reaches today', async () => {
    const cache = await buildHistoricalPricesCache([account(holding())], bothOn, cacheOf('yahoo', 'yahoo', '2099-12-31'))
    expect(cache.histories[0]).toMatchObject({ source: 'yahoo' })
    expect(urls()).toEqual([])
  })

  it('asks Yahoo first, and EODHD not at all when Yahoo answers', async () => {
    const cache = await buildHistoricalPricesCache([account(holding())], bothOn, null)
    expect(cache.histories[0]).toMatchObject({ prices: ACTUAL, source: 'yahoo' })
    expect(urls().some((u) => u.includes('/api/eodhd/'))).toBe(false)
  })

  it('asks EODHD for a stock Yahoo doesn’t have', async () => {
    yahooStatus = 404
    const cache = await buildHistoricalPricesCache([account(holding())], bothOn, null)
    expect(cache.histories[0]).toMatchObject({ prices: ACTUAL, source: 'eodhd' })
    expect(cache.histories[0].failed).toBeUndefined()
  })

  it('asks EODHD when Yahoo refuses, without saying Yahoo refused', async () => {
    yahooStatus = 429
    const cache = await buildHistoricalPricesCache([account(holding())], bothOn, null)
    expect(cache.histories[0]).toMatchObject({ prices: ACTUAL, source: 'eodhd' })
    expect(cache.histories[0].refusedBy).toBeUndefined()
  })

  it('tries again soon when Yahoo refuses and EODHD has nothing', async () => {
    yahooStatus = 429
    bars = []
    const cache = await buildHistoricalPricesCache([account(holding())], bothOn, null)
    expect(cache.histories[0]).toMatchObject({ prices: [], failed: true })
  })

  it('asks EODHD for nothing more on a catch-up Yahoo answers with no new days (a weekend)', async () => {
    bars = []
    await buildHistoricalPricesCache([account(holding())], bothOn, cacheOf('yahoo', 'eodhd,yahoo'))
    expect(urls().some((u) => u.includes('/api/eodhd/'))).toBe(false)
  })

  it('fetches a history again in full when its provider is switched off', async () => {
    const cache = await buildHistoricalPricesCache([account(holding())], yahooOnly, cacheOf('eodhd', 'eodhd,yahoo', '2099-12-31'))
    expect(cache.histories[0]).toMatchObject({ prices: ACTUAL, source: 'yahoo' })
  })

  it('fetches the history in full when the cached one has no source: a straight line from before the holding had a ticker', async () => {
    const cache = await buildHistoricalPricesCache([account(holding())], bothOn, cacheOf(undefined, 'eodhd,yahoo', '2099-12-31'))
    expect(cache.histories[0]).toMatchObject({ prices: ACTUAL, source: 'yahoo' })
  })

  it('asks Yahoo for the whole history of a holding bought more than 5 years ago', async () => {
    bars = [{ date: '2015-03-02', close: 50, adjusted_close: 40 }, ...bars]
    const cache = await buildHistoricalPricesCache([account(holding({ purchaseDate: '2015-03-02' }))], yahooOnly, null)
    expect(urls().find((u) => u.includes('/chart/'))).toContain(period1Of('2015-03-02'))
    expect(cache.histories[0].prices[0]).toEqual({ date: '2015-03-02', pricePLN: 50 })
  })
})
