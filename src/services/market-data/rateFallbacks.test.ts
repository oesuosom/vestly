// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Account, type HistoricalPricesCache, type Holding, type Settings } from '@/types'
import { getNBPRateRange } from '@/services/nbp'
import { buildHistoricalPricesCache, convertAtNbpRates } from '@/services/market-data/yahooHistorical'
import { fetchUpcomingDividends } from '@/services/market-data/eodhdDividends'
import { buildEMaklerImport } from '@/importers/eMaklerImport'
import type { EMaklerOrderRow, EMaklerPortfolioRow } from '@/importers/eMaklerParser'

// Issue #109: a missing exchange rate is never replaced by a made-up one.
// Synthetic tickers, prices and rates only.

const now = '2026-01-01T00:00:00.000Z'

/** EODHD and NBP on, with a fake key; Yahoo and CoinGecko off. */
const settings: Settings = {
  ...DEFAULT_SETTINGS,
  priceProvider: { id: 'eodhd', apiKey: 'fake-eodhd', enabled: true },
  exchangeRateProvider: { id: 'yahoo', enabled: false },
  nbpEnabled: true,
  coinGeckoEnabled: false,
}

/** What the mocked services answer; each test sets its own. */
let nbp: { status: number; rates?: Record<string, number> }
let eodhdBars: { date: string; close: number }[]
let fx: Record<string, number>
let dividends: Record<string, { ex_date: string; value: number; currency: string }[]>

const fetchMock = vi.fn(async (input: unknown) => {
  const url = String(input)
  const range = url.match(/rates\/a\/\w+\/(\d{4}-\d\d-\d\d)\/(\d{4}-\d\d-\d\d)\//)
  if (range) {
    if (nbp.status !== 200) return new Response('error', { status: nbp.status })
    const [, from, to] = range
    const rates = Object.entries(nbp.rates ?? {})
      .filter(([day]) => day >= from && day <= to)
      .map(([effectiveDate, mid]) => ({ effectiveDate, mid }))
    // NBP answers 404 when a range has no rates at all.
    return rates.length ? Response.json({ rates }) : new Response('Brak danych', { status: 404 })
  }
  if (url.includes('api.nbp.pl')) return new Response('error', { status: nbp.status === 200 ? 404 : nbp.status })
  const pair = url.match(/real-time\/([A-Z]{3})PLN\.FOREX/)
  if (pair) return fx[pair[1]] ? Response.json({ close: fx[pair[1]] }) : new Response('error', { status: 500 })
  if (url.includes('/api/eodhd/splits/')) return Response.json([])
  if (url.includes('/api/eodhd/eod/')) return Response.json(eodhdBars)
  const div = url.match(/\/div\/([^?]+)\?/)
  if (div) return Response.json(dividends[div[1]] ?? [])
  return new Response('not found', { status: 404 })
})

beforeEach(() => {
  localStorage.clear()
  nbp = { status: 200, rates: {} }
  eodhdBars = []
  fx = {}
  dividends = {}
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  vi.unstubAllGlobals()
  fetchMock.mockClear()
})

describe('getNBPRateRange', () => {
  it('throws when NBP fails, instead of returning what it has as complete', async () => {
    nbp = { status: 500 }
    await expect(getNBPRateRange('USD', '2026-01-01', '2026-01-10', settings)).rejects.toThrow('HTTP 500')
  })

  it('returns nothing, without an error, for a range NBP has no rates for', async () => {
    nbp = { status: 200, rates: {} }
    await expect(getNBPRateRange('USD', '2026-01-03', '2026-01-04', settings)).resolves.toEqual(new Map())
  })
})

describe('convertAtNbpRates', () => {
  const rates = new Map([['2026-01-02', 4], ['2026-01-09', 5]])

  it("uses the latest rate on or before each day, e.g. Friday's over a weekend", () => {
    const points = [
      { date: '2026-01-02', priceNative: 10 },
      { date: '2026-01-05', priceNative: 10 },
      { date: '2026-01-09', priceNative: 10 },
    ]
    expect(convertAtNbpRates(points, 'USD', rates).map((p) => p.pricePLN)).toEqual([40, 40, 50])
  })

  it('leaves out a day with no rate before it, or none in the last two weeks', () => {
    const points = [
      { date: '2026-01-01', priceNative: 10 },
      { date: '2026-01-30', priceNative: 10 },
    ]
    expect(convertAtNbpRates(points, 'USD', rates)).toEqual([])
  })

  it('converts pence at the GBP rate divided by 100', () => {
    expect(convertAtNbpRates([{ date: '2026-01-02', priceNative: 1000 }], 'GBX', rates)).toEqual([
      { date: '2026-01-02', pricePLN: 40 },
    ])
  })
})

describe('chart history while NBP fails', () => {
  const holding: Holding = {
    id: 'h-us', accountId: 'a1', name: 'Example', ticker: 'EXMP', exchange: 'US', category: 'stock',
    quantity: 1, purchasePrice: 40, currentPrice: 40, purchaseDate: '2026-01-02', createdAt: now, updatedAt: now,
  }
  const account: Account = {
    id: 'a1', name: 'Test Broker', type: 'brokerage', createdAt: now, lastUpdated: now, holdings: [holding],
  }
  const bars = [
    { date: '2026-01-02', close: 10 },
    { date: '2026-01-05', close: 11 },
  ]

  it('converts nothing at a rate of 1: the series is empty, so the chart says it is missing', async () => {
    nbp = { status: 500 }
    eodhdBars = bars
    const cache = await buildHistoricalPricesCache([account], settings, null)
    expect(cache.histories.find((h) => h.holdingId === 'h-us')?.prices).toEqual([])
  })

  it('converts at the right rates once NBP answers', async () => {
    nbp = { status: 200, rates: { '2025-12-31': 4, '2026-01-05': 4.5 } }
    eodhdBars = bars
    const cache = await buildHistoricalPricesCache([account], settings, null)
    expect(cache.histories.find((h) => h.holdingId === 'h-us')?.prices).toEqual([
      { date: '2026-01-02', pricePLN: 40 },
      { date: '2026-01-05', pricePLN: 49.5 },
    ])
  })

  it('keeps the cached series as it was when extending it fails', async () => {
    const cached = [{ date: '2026-01-02', pricePLN: 40 }]
    const existing: HistoricalPricesCache = {
      histories: [{ holdingId: 'h-us', prices: cached, currency: 'USD', source: 'eodhd', splits: [] }],
      fetchedAt: now,
      expiresAt: '2099-01-01T00:00:00.000Z',
    }
    nbp = { status: 503 }
    eodhdBars = bars
    const cache = await buildHistoricalPricesCache([account], settings, existing)
    expect(cache.histories.find((h) => h.holdingId === 'h-us')?.prices).toEqual(cached)
  })
})

describe('dividend amounts', () => {
  const inDays = (days: number) => {
    const d = new Date()
    d.setDate(d.getDate() + days)
    return d.toISOString().slice(0, 10)
  }
  const stock = (id: string, ticker: string, exchange: string, currency?: string): Holding => ({
    id, accountId: 'a1', name: id, ticker, exchange, category: 'stock', quantity: 10,
    purchasePrice: 1, currentPrice: 1, purchaseDate: '2026-01-02', createdAt: now, updatedAt: now,
    ...(currency && { currency }),
  })

  it("use each dividend's own currency and leave out one whose rate can't be fetched", async () => {
    fx = { EUR: 4.25, GBP: 5 } // no USD rate
    dividends = {
      'EURS.XETRA': [{ ex_date: inDays(5), value: 1, currency: 'EUR' }],
      'NOCR.XETRA': [{ ex_date: inDays(6), value: 2, currency: '' }],
      'PNCE.LSE': [{ ex_date: inDays(7), value: 50, currency: 'GBX' }],
      'USDS.US': [{ ex_date: inDays(8), value: 1, currency: 'USD' }],
    }
    const result = await fetchUpcomingDividends(
      [
        stock('eur', 'EURS', 'XETRA'),
        stock('eur-unsaid', 'NOCR', 'XETRA'),
        stock('gbx', 'PNCE', 'UK', 'GBX'),
        stock('usd', 'USDS', 'US'),
      ],
      settings,
    )

    expect(Object.fromEntries(result.dividends.map((d) => [d.ticker, d.estimatedPLN]))).toEqual({
      EURS: 42.5, // 1 EUR × 4.25 × 10, not at the USD rate
      NOCR: 85, // no currency given: the holding's own, EUR
      PNCE: 25, // 50 pence = 0.50 GBP × 5 × 10
    })
    expect(result.incomplete).toBe(true)
  })
})

describe('eMakler purchase-date rate', () => {
  const order: EMaklerOrderRow = {
    name: 'SAMPLE CORP', exchange: 'US', side: 'buy', quantityOrdered: 10, quantityExecuted: 10,
    price: 100, currency: 'USD', date: '2026-03-09T10:00:00.000Z',
    deduplicationKey: 'SAMPLE CORP|US|2026-03-09T10:00:00.000Z|10|100',
  }
  const row: EMaklerPortfolioRow = {
    name: 'SAMPLE CORP', exchange: 'US', quantity: 10, currentPrice: 110, priceCurrency: 'USD', totalValuePLN: 4400,
  }

  it("warns when NBP has no rate for the day, and doesn't use today's", async () => {
    nbp = { status: 500 }
    const { holdings, warnings } = await buildEMaklerImport([row], [order], new Set(), DEFAULT_SETTINGS)

    expect(holdings[0]).toMatchObject({ purchasePrice: 0, status: 'missing_cost_basis' })
    expect(warnings).toEqual([
      'Could not resolve USD/PLN rate for SAMPLE CORP on 2026-03-09. Enter purchase price manually.',
      expect.stringContaining("its 1 order isn't imported"),
    ])
    expect(fetchMock.mock.calls.map(([url]) => String(url)).filter((u) => u.includes('/today/'))).toEqual([])
  })
})
