// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Account, type HistoricalPricesCache, type Holding, type Settings } from '@/types'
import { fetchAllPrices } from '@/services/market-data/priceFetcher'
import { buildHistoricalPricesCache, seriesCurrencyIsStale } from '@/services/market-data/yahooHistorical'

// Issue #69: a price currency chosen in the holding form. Synthetic tickers,
// prices and rates only.

const now = '2026-01-01T00:00:00.000Z'
const base: Holding = {
  id: 'h', accountId: 'a1', name: 'Example', ticker: 'EXMP', exchange: 'UK', category: 'stock',
  quantity: 1, purchasePrice: 1, currentPrice: 1, purchaseDate: '2026-01-01', createdAt: now, updatedAt: now,
}
const account = (holdings: Holding[]): Account => ({
  id: 'a1', name: 'Test Broker', type: 'brokerage', createdAt: now, lastUpdated: now, holdings,
})

const RATES: Record<string, number> = { USD: 4, EUR: 4.25, GBP: 5 }

/** EODHD and NBP on, with a fake key. */
const eodhd: Settings = {
  ...DEFAULT_SETTINGS,
  priceProvider: { id: 'eodhd', apiKey: 'fake-eodhd', enabled: true },
  exchangeRateProvider: { id: 'yahoo', enabled: false },
  nbpEnabled: true,
  coinGeckoEnabled: false,
}
/** Yahoo on, EODHD off: history comes from Yahoo, rates from NBP. */
const yahooOnly: Settings = {
  ...eodhd,
  priceProvider: { ...eodhd.priceProvider, enabled: false },
  exchangeRateProvider: { id: 'yahoo', enabled: true },
}

const day = Date.UTC(2026, 0, 5) / 1000
const fetchMock = vi.fn(async (input: unknown) => {
  const url = String(input)
  // EODHD: every listing quotes 1 000 in its own unit.
  const fx = url.match(/real-time\/([A-Z]{3})PLN\.FOREX/)
  if (fx) return Response.json({ close: RATES[fx[1]] })
  if (url.includes('/real-time/')) return Response.json({ close: 1000 })
  // Yahoo reports pence for everything.
  if (url.includes('/v8/finance/chart/')) {
    return Response.json({ chart: { result: [{ meta: { currency: 'GBp' }, timestamp: [day], indicators: { quote: [{ close: [1000] }] } }], error: null } })
  }
  const nbp = url.match(/exchangerates\/rates\/a\/([a-z]{3})\//)
  if (nbp) return Response.json({ rates: [{ effectiveDate: '2026-01-05', mid: RATES[nbp[1].toUpperCase()] }] })
  return new Response('not found', { status: 404 })
})
beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  vi.unstubAllGlobals()
  fetchMock.mockClear()
})

describe('a currency chosen by hand', () => {
  it('prices convert from it, over the learned currency', async () => {
    const h: Holding = { ...base, chosenCurrency: 'GBX', currency: 'GBP', currencySource: 'xtb' }
    const r = await fetchAllPrices([account([h])], eodhd, { forceRefresh: true })
    // 1 000 pence at a GBP rate of 5 is 50 PLN (as GBP it would be 5 000).
    expect(r.results[0]).toMatchObject({ price: 50, currency: 'GBX' })
  })

  it('history converts from it, over what Yahoo reports, which is still recorded', async () => {
    const h: Holding = { ...base, chosenCurrency: 'GBP' }
    const cache = await buildHistoricalPricesCache([account([h])], yahooOnly)
    expect(cache.histories[0]).toMatchObject({
      prices: [{ date: '2026-01-05', pricePLN: 5000 }], currency: 'GBP', reportedCurrency: 'GBX',
    })
  })
})

describe('changing the currency reaches the cached history', () => {
  // A series that already reaches today, so nothing needs fetching for it.
  const cached = (currency: string): HistoricalPricesCache => ({
    histories: [{ holdingId: 'h', prices: [{ date: '2026-01-05', pricePLN: 50 }, { date: '2099-12-31', pricePLN: 60 }], currency, source: 'yahoo', splits: [] }],
    fetchedAt: '2026-01-05T00:00:00.000Z',
    expiresAt: '2099-01-01T00:00:00.000Z',
    providers: 'yahoo,nbp',
  })

  it('GBX → GBP is rescaled by 100, with no request', async () => {
    const h: Holding = { ...base, currency: 'GBX', currencySource: 'yahoo', chosenCurrency: 'GBP' }
    expect(seriesCurrencyIsStale(h, cached('GBX').histories[0])).toBe(true)
    const cache = await buildHistoricalPricesCache([account([h])], yahooOnly, cached('GBX'))
    expect(cache.histories[0]).toMatchObject({
      prices: [{ date: '2026-01-05', pricePLN: 5000 }, { date: '2099-12-31', pricePLN: 6000 }], currency: 'GBP',
    })
    expect(seriesCurrencyIsStale(h, cache.histories[0])).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('resetting back to the learned GBX rescales it back', async () => {
    const h: Holding = { ...base, currency: 'GBX', currencySource: 'yahoo' }
    const fromGBP: HistoricalPricesCache = {
      ...cached('GBP'),
      histories: [{ holdingId: 'h', prices: [{ date: '2099-12-31', pricePLN: 6000 }], currency: 'GBP', source: 'yahoo', splits: [] }],
    }
    const cache = await buildHistoricalPricesCache([account([h])], yahooOnly, fromGBP)
    expect(cache.histories[0]).toMatchObject({ prices: [{ date: '2099-12-31', pricePLN: 60 }], currency: 'GBX' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('USD → GBP needs another rate: the series is fetched again in full', async () => {
    const h: Holding = { ...base, chosenCurrency: 'GBP' }
    expect(seriesCurrencyIsStale(h, cached('USD').histories[0])).toBe(true)
    const cache = await buildHistoricalPricesCache([account([h])], yahooOnly, cached('USD'))
    expect(cache.histories[0]).toMatchObject({ prices: [{ date: '2026-01-05', pricePLN: 5000 }], currency: 'GBP' })
    // In full: from the purchase date.
    expect(fetchMock.mock.calls.map((c) => String(c[0])).find((u) => u.includes('/chart/'))).toContain(`period1=${Date.parse(`${base.purchaseDate}T00:00:00Z`) / 1000}&`)
  })

  it('a holding without a currency keeps its series in the market default, as before', () => {
    expect(seriesCurrencyIsStale({ ...base }, cached('USD').histories[0])).toBe(false)
  })

  it('is stale without a currency: the straight line of a holding that just got its ticker', () => {
    const line = { holdingId: base.id, prices: [{ date: '2026-01-05', pricePLN: 100 }] }
    expect(seriesCurrencyIsStale({ ...base, exchange: 'US' }, line)).toBe(true)
  })
})
