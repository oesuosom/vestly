// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Account, type Holding, type Settings } from '@/types'
import { fetchAllPrices } from '@/services/market-data/priceFetcher'
import { buildHistoricalPricesCache } from '@/services/market-data/yahooHistorical'

// Issue #67: a holding is valued in its own listing currency, not its market's.
// Synthetic tickers, prices and rates only.

const now = '2026-01-01T00:00:00.000Z'
const base: Holding = {
  id: 'h', accountId: 'a1', name: 'Example', ticker: 'EXMP', exchange: 'UK', category: 'stock',
  quantity: 1, purchasePrice: 1, currentPrice: 1, purchaseDate: '2026-01-02', createdAt: now, updatedAt: now,
}
const account = (holdings: Holding[]): Account => ({
  id: 'a1', name: 'Test Broker', type: 'brokerage', createdAt: now, lastUpdated: now, holdings,
})

/** EODHD and NBP on, with a fake key; Yahoo and CoinGecko off. */
const settings: Settings = {
  ...DEFAULT_SETTINGS,
  priceProvider: { id: 'eodhd', apiKey: 'fake-eodhd', enabled: true },
  exchangeRateProvider: { id: 'yahoo', enabled: false },
  nbpEnabled: true,
  coinGeckoEnabled: false,
}

/** Made-up PLN rates, far enough apart that the wrong one shows. */
const RATES: Record<string, number> = { USD: 4, EUR: 4.25, GBP: 5 }
/** Made-up raw quotes, in each listing's own unit. */
const QUOTES: Record<string, number> = {
  'GBPS.LSE': 10,     // a London share quoted in pounds
  'PNCE.LSE': 1000,   // a London share quoted in pence: 10 GBP
  'USDE.LSE': 10,     // a London ETF quoted in dollars
  'EXGL.XETRA': 10,
  'VBLD.AS': 10,
}

const fetchMock = vi.fn(async (input: unknown) => {
  const url = String(input)
  const fx = url.match(/real-time\/([A-Z]{3})PLN\.FOREX/)
  if (fx) return Response.json({ close: RATES[fx[1]] })
  const quote = url.match(/real-time\/([^?]+)\?/)
  if (quote && QUOTES[quote[1]] !== undefined) return Response.json({ close: QUOTES[quote[1]] })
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

async function pricesFor(holdings: Holding[]) {
  const r = await fetchAllPrices([account(holdings)], settings, { forceRefresh: true })
  return new Map(r.results.map((p) => [p.holdingId, p]))
}

describe('London listings are valued in their own currency', () => {
  it('a GBP-quoted share uses the GBP rate, and a GBX-quoted one is divided by 100 first', async () => {
    const prices = await pricesFor([
      { ...base, id: 'gbp', ticker: 'GBPS', currency: 'GBP' },
      { ...base, id: 'gbx', ticker: 'PNCE', currency: 'GBX' },
    ])
    expect(prices.get('gbp')).toMatchObject({ price: 50, currency: 'GBP' })
    expect(prices.get('gbx')).toMatchObject({ price: 50, currency: 'GBX' })
  })
})

describe('XTB market suffixes', () => {
  it('XETRA and Amsterdam holdings with no known currency convert with EUR', async () => {
    const prices = await pricesFor([
      { ...base, id: 'de', ticker: 'EXGL', exchange: 'XETRA' },
      { ...base, id: 'nl', ticker: 'VBLD', exchange: 'NL' },
    ])
    expect(prices.get('de')).toMatchObject({ price: 42.5, currency: 'EUR' })
    expect(prices.get('nl')).toMatchObject({ price: 42.5, currency: 'EUR' })
  })
})

describe('price history: where the currency comes from', () => {
  const yahooOnly: Settings = {
    ...settings,
    priceProvider: { ...settings.priceProvider, enabled: false },
    exchangeRateProvider: { id: 'yahoo', enabled: true },
  }
  const day = Date.UTC(2026, 0, 5) / 1000
  /** Yahoo reports `currency` for every symbol; NBP answers with the made-up rates. */
  function serve(currency: string, close: number) {
    fetchMock.mockImplementation(async (input: unknown) => {
      const url = String(input)
      if (url.includes('/v8/finance/chart/')) {
        return Response.json({ chart: { result: [{ meta: { currency }, timestamp: [day], indicators: { quote: [{ close: [close] }] } }], error: null } })
      }
      const nbp = url.match(/exchangerates\/rates\/a\/([a-z]{3})\//)
      if (nbp) return Response.json({ rates: [{ effectiveDate: '2026-01-05', mid: RATES[nbp[1].toUpperCase()] }] })
      return new Response('not found', { status: 404 })
    })
  }
  const nbpCurrencies = () => fetchMock.mock.calls.map((c) => String(c[0])).flatMap((u) => u.match(/rates\/a\/([a-z]{3})\//)?.[1] ?? [])
  const uk = (extra: Partial<Holding> = {}): Holding => ({ ...base, id: 'uk', ticker: 'UNKN', purchaseDate: '2026-01-01', ...extra })

  it('uses what Yahoo reports when the holding has no currency, and says so', async () => {
    serve('GBp', 1000)
    const cache = await buildHistoricalPricesCache([account([uk()])], yahooOnly)
    expect(cache.histories[0]).toEqual({ holdingId: 'uk', prices: [{ date: '2026-01-05', pricePLN: 50 }], currency: 'GBX', reportedCurrency: 'GBX', source: 'yahoo', splits: [], stock: 'UNKN.LSE', askedFrom: '2026-01-01', askedAt: expect.any(String) })
    expect(nbpCurrencies()).toEqual(['gbp'])
  })

  it('a holding known to be in pence converts at the GBP rate ÷ 100', async () => {
    serve('GBp', 1000)
    const cache = await buildHistoricalPricesCache([account([uk({ currency: 'GBX' })])], yahooOnly)
    expect(cache.histories[0].prices).toEqual([{ date: '2026-01-05', pricePLN: 50 }])
  })

  it('the statement’s currency wins over what Yahoo reports', async () => {
    serve('GBp', 10)
    const cache = await buildHistoricalPricesCache([account([uk({ currency: 'USD' })])], yahooOnly)
    expect(cache.histories[0]).toMatchObject({ prices: [{ date: '2026-01-05', pricePLN: 40 }], currency: 'USD', reportedCurrency: 'GBX' })
  })

  it('a series cached in another currency is fetched again in full, not extended', async () => {
    serve('GBP', 10)
    const stale = {
      histories: [{ holdingId: 'uk', prices: [{ date: '2026-01-02', pricePLN: 40 }], source: 'yahoo' as const }], // converted at USD before #67
      fetchedAt: '2026-01-03T00:00:00.000Z', expiresAt: '2099-01-01T00:00:00.000Z',
    }
    const cache = await buildHistoricalPricesCache([account([uk({ currency: 'GBP' })])], yahooOnly, stale)
    expect(cache.histories[0].prices).toEqual([{ date: '2026-01-05', pricePLN: 50 }])
    // In full: from the purchase date, not the last cached day.
    expect(fetchMock.mock.calls.map((c) => String(c[0])).find((u) => u.includes('/chart/'))).toContain(`period1=${Date.parse(`${uk().purchaseDate}T00:00:00Z`) / 1000}&`)
  })

  it('EODHD’s history converts from the holding’s currency: pence at the GBP rate ÷ 100', async () => {
    fetchMock.mockImplementation(async (input: unknown) => {
      const url = String(input)
      if (url.includes('/splits/PNCE.LSE')) return Response.json([])
      if (url.includes('/eod/PNCE.LSE')) return Response.json([{ date: '2026-01-05', close: 1000, adjusted_close: 1000 }])
      const nbp = url.match(/exchangerates\/rates\/a\/([a-z]{3})\//)
      if (nbp) return Response.json({ rates: [{ effectiveDate: '2026-01-05', mid: RATES[nbp[1].toUpperCase()] }] })
      return new Response('not found', { status: 404 })
    })
    const h: Holding = { ...base, id: 'gbx', ticker: 'PNCE', currency: 'GBX', purchaseDate: '2026-01-01' }
    const cache = await buildHistoricalPricesCache([account([h])], settings)
    expect(cache.histories[0]).toEqual({ holdingId: 'gbx', prices: [{ date: '2026-01-05', pricePLN: 50 }], currency: 'GBX', source: 'eodhd', splits: [], stock: 'PNCE.LSE', askedFrom: '2026-01-01', askedAt: expect.any(String) })
  })
})

describe('provider switches still hold', () => {
  it('a missing GBP rate fails only the GBP holdings; nothing falls back to another rate', async () => {
    fetchMock.mockImplementation(async (input: unknown) => {
      const url = String(input)
      if (url.includes('GBPPLN.FOREX')) return new Response('error', { status: 500 })
      const fx = url.match(/real-time\/([A-Z]{3})PLN\.FOREX/)
      if (fx) return Response.json({ close: RATES[fx[1]] })
      const quote = url.match(/real-time\/([^?]+)\?/)
      if (quote && QUOTES[quote[1]] !== undefined) return Response.json({ close: QUOTES[quote[1]] })
      return new Response('not found', { status: 404 })
    })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const prices = await pricesFor([
      { ...base, id: 'gbp', ticker: 'GBPS', currency: 'GBP' },
      { ...base, id: 'usd', ticker: 'USDE', currency: 'USD' },
    ])
    expect(prices.get('gbp')).toMatchObject({ price: 0, error: 'Failed to fetch GBP/PLN exchange rate' })
    expect(prices.get('usd')).toMatchObject({ price: 40, currency: 'USD' })
    // The GBP holding's quote is never fetched without its rate.
    expect(fetchMock.mock.calls.map((c) => String(c[0])).some((u) => u.includes('GBPS.LSE'))).toBe(false)
  })
})
