// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Account, type Holding, type Settings } from '@/types'
import { buildHistoricalPricesCache } from '@/services/market-data/yahooHistorical'
import { fetchYahooNews } from '@/services/news/yahooNews'

// #126: Yahoo answers 429 to anything that doesn't connect like a browser.
// Made-up tickers and prices only; PLN prices, so no exchange rate is needed.

const now = '2026-01-01T00:00:00.000Z'
const eodhdOn: Settings = {
  ...DEFAULT_SETTINGS,
  priceProvider: { id: 'eodhd', apiKey: 'fake-eodhd', enabled: true },
  exchangeRateProvider: { id: 'yahoo', enabled: true },
  nbpEnabled: false,
  coinGeckoEnabled: false,
}
const yahooOnly: Settings = { ...eodhdOn, priceProvider: { ...eodhdOn.priceProvider, enabled: false } }

const holding: Holding = {
  id: 'h', accountId: 'a1', name: 'Example', ticker: 'EXMP', exchange: 'US', currency: 'PLN', category: 'stock',
  quantity: 1, purchasePrice: 10, currentPrice: 10, purchaseDate: '2026-01-02', createdAt: now, updatedAt: now,
}
const accounts: Account[] = [{ id: 'a1', name: 'Test Broker', type: 'brokerage', createdAt: now, lastUpdated: now, holdings: [holding] }]

let yahooRefuses: boolean
const fetchMock = vi.fn(async (input: unknown) => {
  const url = String(input)
  if (url.includes('/api/eodhd/')) return new Response('error', { status: 500 })
  if (url.startsWith('/api/yahoo')) {
    if (yahooRefuses) return new Response('Too Many Requests', { status: 429 })
    if (url.includes('/v8/finance/chart/')) {
      return Response.json({ chart: { result: [{
        meta: { currency: 'PLN' },
        timestamp: [Date.parse('2026-01-02T00:00:00Z') / 1000],
        indicators: { quote: [{ close: [100] }] },
      }] } })
    }
  }
  return new Response('not found', { status: 404 })
})
const yahooCalls = () => fetchMock.mock.calls.map(([u]) => String(u)).filter((u) => u.startsWith('/api/yahoo'))

beforeEach(() => {
  localStorage.clear()
  yahooRefuses = true
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  vi.unstubAllGlobals()
  fetchMock.mockClear()
})

describe('Yahoo refusing price history (#126)', () => {
  it('asks once, without waiting, and records that Yahoo refused when EODHD is off', async () => {
    const started = Date.now()
    const cache = await buildHistoricalPricesCache(accounts, yahooOnly, null)

    expect(Date.now() - started).toBeLessThan(1000)
    expect(yahooCalls()).toEqual([expect.stringMatching(/^\/api\/yahoo\/v8\/finance\/chart\/EXMP\?/)])
    expect(cache.histories[0]).toMatchObject({ holdingId: 'h', prices: [], refusedBy: 'yahoo' })
  })

  it('doesn’t record a refusal when EODHD is on, since Yahoo was only the backup', async () => {
    const cache = await buildHistoricalPricesCache(accounts, eodhdOn, null)

    expect(cache.histories[0].prices).toEqual([])
    expect(cache.histories[0].refusedBy).toBeUndefined()
  })

  it('drops the refusal once Yahoo answers again', async () => {
    const refused = await buildHistoricalPricesCache(accounts, yahooOnly, null)
    yahooRefuses = false
    const answered = await buildHistoricalPricesCache(accounts, yahooOnly, { ...refused, expiresAt: '2000-01-01T00:00:00.000Z' })

    expect(answered.histories[0].prices).toEqual([{ date: '2026-01-02', pricePLN: 100 }])
    expect(answered.histories[0].refusedBy).toBeUndefined()
  })

  it('leaves the AI insight’s headlines empty instead of failing', async () => {
    await expect(fetchYahooNews([{ ticker: 'EXMP', name: 'Example' }], yahooOnly)).resolves.toEqual([])
  })
})
