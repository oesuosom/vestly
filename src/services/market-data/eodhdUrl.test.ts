// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Account, type Holding, type Settings } from '@/types'
import { eodhdProvider, eodhdUrl } from '@/services/market-data/eodhd'
import { fetchUpcomingDividends } from '@/services/market-data/eodhdDividends'
import { buildHistoricalPricesCache } from '@/services/market-data/yahooHistorical'
import { buildEMaklerImport } from '@/importers/eMaklerImport'
import type { EMaklerOrderRow, EMaklerPortfolioRow } from '@/importers/eMaklerParser'
import { todayISO } from '@/utils/today'

// Issue #112: the key and tickers in EODHD URLs are encoded.
// Made-up tickers and keys only.

const now = '2026-01-01T00:00:00.000Z'

const settingsWith = (apiKey: string): Settings => ({
  ...DEFAULT_SETTINGS,
  priceProvider: { id: 'eodhd', apiKey, enabled: true },
  exchangeRateProvider: { id: 'yahoo', enabled: false },
  nbpEnabled: false,
  coinGeckoEnabled: false,
})

const stock = (ticker: string): Holding => ({
  id: `h-${ticker}`, accountId: 'a1', name: 'Example', ticker, exchange: 'US', category: 'stock',
  quantity: 1, purchasePrice: 40, purchaseDate: '2026-01-02', currentPrice: 40, createdAt: now, updatedAt: now,
  currency: 'PLN', // chart history then needs no NBP rate
})

const fetchMock = vi.fn(async (input: unknown) => {
  const url = String(input)
  if (url.includes('/real-time/')) return Response.json({ close: 4 })
  if (url.includes('/eod/')) return Response.json([{ date: '2026-01-02', close: 4, adjusted_close: 4 }])
  if (url.includes('/div/')) return Response.json([])
  if (url.includes('/splits/')) return Response.json([])
  return new Response('not found', { status: 404 })
})

/** Every EODHD URL fetched since the last clear. */
const eodhdCalls = () => fetchMock.mock.calls.map(([url]) => String(url)).filter((u) => u.startsWith('/api/eodhd/'))

/**
 * Runs each of the six EODHD requests once: rate, live price, dividends, history and its splits, eMakler rate.
 * `orderDay` differs per test, since the eMakler import remembers a rate per currency and day.
 */
async function callEveryEodhdRequest(ticker: string, apiKey: string, orderDay: string) {
  const settings = settingsWith(apiKey)
  const holding = stock(ticker)
  await eodhdProvider.fetchExchangeRate!('USD', 'PLN', settings)
  await eodhdProvider.fetchPrices([{ holdingId: holding.id, ticker, exchange: 'US', currency: 'PLN' }], settings)
  await fetchUpcomingDividends([holding], settings)
  const account: Account = { id: 'a1', name: 'Test Broker', type: 'brokerage', createdAt: now, lastUpdated: now, holdings: [holding] }
  await buildHistoricalPricesCache([account], settings, null)
  const order: EMaklerOrderRow = {
    name: 'SAMPLE CORP', exchange: 'US', side: 'buy', quantityOrdered: 1, quantityExecuted: 1,
    price: 10, currency: 'USD', date: `${orderDay}T10:00:00.000Z`,
    deduplicationKey: `SAMPLE CORP|US|${orderDay}T10:00:00.000Z|1|10`,
  }
  const row: EMaklerPortfolioRow = {
    name: 'SAMPLE CORP', exchange: 'US', quantity: 1, currentPrice: 11, priceCurrency: 'USD', totalValuePLN: 44,
  }
  await buildEMaklerImport([row], [order], new Set(), settings)
  return eodhdCalls()
}

beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  vi.unstubAllGlobals()
  fetchMock.mockClear()
})

describe('eodhdUrl', () => {
  it('encodes the ticker as one path segment and every query value', () => {
    expect(eodhdUrl('real-time', 'A&B/C?D#E F.US', { api_token: 'k&y=1#2 3/4?', fmt: 'json' })).toBe(
      '/api/eodhd/real-time/A%26B%2FC%3FD%23E%20F.US?api_token=k%26y%3D1%232+3%2F4%3F&fmt=json',
    )
  })

  it('leaves normal tickers, keys and dates as they were', () => {
    expect(eodhdUrl('eod', 'USDPLN.FOREX', { api_token: 'fakekey123', from: '2026-03-09', to: '2026-03-09', fmt: 'json' })).toBe(
      '/api/eodhd/eod/USDPLN.FOREX?api_token=fakekey123&from=2026-03-09&to=2026-03-09&fmt=json',
    )
  })
})

describe('EODHD requests', () => {
  it('give the same URLs as before for normal tickers and keys', async () => {
    const urls = await callEveryEodhdRequest('EXMP', 'fakekey123', '2026-03-09')
    const today = todayISO()

    expect(urls).toHaveLength(6)
    expect(urls).toContain('/api/eodhd/real-time/USDPLN.FOREX?api_token=fakekey123&fmt=json')
    expect(urls).toContain('/api/eodhd/real-time/EXMP.US?api_token=fakekey123&fmt=json')
    expect(urls.some((u) => /^\/api\/eodhd\/div\/EXMP\.US\?api_token=fakekey123&from=\d{4}-\d\d-\d\d&to=\d{4}-\d\d-\d\d&fmt=json$/.test(u))).toBe(true)
    expect(urls).toContain(`/api/eodhd/eod/EXMP.US?api_token=fakekey123&fmt=json&from=2026-01-02&to=${today}`)
    expect(urls).toContain('/api/eodhd/splits/EXMP.US?api_token=fakekey123&fmt=json&from=2026-01-02')
    expect(urls).toContain('/api/eodhd/eod/USDPLN.FOREX?api_token=fakekey123&from=2026-03-09&to=2026-03-09&fmt=json')
  })

  it('encode a ticker and key with special characters in all six requests', async () => {
    const urls = await callEveryEodhdRequest('A&B#C', 'k&y #1/?', '2026-03-10')
    const paths = ['real-time/USDPLN.FOREX', 'real-time/A%26B%23C.US', 'div/A%26B%23C.US', 'eod/A%26B%23C.US', 'splits/A%26B%23C.US', 'eod/USDPLN.FOREX']

    expect(urls).toHaveLength(6)
    for (const path of paths) expect(urls.some((u) => u.startsWith(`/api/eodhd/${path}?`))).toBe(true)
    for (const url of urls) {
      const query = new URL(url, 'http://localhost').searchParams
      expect(query.get('api_token')).toBe('k&y #1/?')
      expect(query.get('fmt')).toBe('json')
    }
  })
})
