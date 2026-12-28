// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Account, type HistoricalPricesCache, type Holding, type Settings, type Transaction } from '@/types'
import { buildHistoricalPricesCache } from '@/services/market-data/yahooHistorical'
import { buildChartData, rangeFlows } from '@/components/charts/chartData'
import { getHistoryCoverage } from '@/domain/historyCoverage'
import { buildSplitBook } from '@/domain/splits'

// Issue #123: a stock split doesn't halve the chart's value before or after
// it. 10 shares bought on 2 Jan are 20 after a 2-for-1 split on 6 Jan.
// Made-up ticker, prices and quantities only; PLN prices, so no exchange rate is needed.

const now = '2026-01-01T00:00:00.000Z'

const bothOn: Settings = {
  ...DEFAULT_SETTINGS,
  priceProvider: { id: 'eodhd', apiKey: 'fake-eodhd', enabled: true },
  exchangeRateProvider: { id: 'yahoo', enabled: true },
  nbpEnabled: false,
  coinGeckoEnabled: false,
}
/** EODHD alone: with Yahoo on too, Yahoo answers first. */
const eodhdOn: Settings = { ...bothOn, exchangeRateProvider: { id: 'yahoo', enabled: false } }
const yahooOnly: Settings = { ...bothOn, priceProvider: { ...bothOn.priceProvider, enabled: false } }

const holding = (quantity = 24): Holding => ({
  id: 'h', accountId: 'a1', name: 'Example', ticker: 'EXMP', exchange: 'US', currency: 'PLN', category: 'stock',
  quantity, purchasePrice: 50, currentPrice: 54, purchaseDate: '2026-01-02', createdAt: now, updatedAt: now,
})
const account = (h = holding()): Account => ({
  id: 'a1', name: 'Test Broker', type: 'brokerage', createdAt: now, lastUpdated: now, holdings: [h],
})
const buy = (id: string, date: string, quantity: number, amountPLN: number): Transaction => ({
  id, externalId: id, accountId: 'a1', type: 'buy', date: `${date}T10:00:00.000Z`, ticker: 'EXMP', instrument: 'Example',
  quantity, amountPLN, source: 'xtb_import', createdAt: now,
})
/** 10 shares before the split, 4 more after it: 24 today. */
const ROWS = [buy('b1', '2026-01-02', 10, -1000), buy('b2', '2026-01-07', 4, -212)]

const SPLIT_DAY = '2026-01-06'
/** Actual closes (EODHD's `close`) and split-adjusted ones (Yahoo's `close`, EODHD's `adjusted_close`: no dividends here). */
const BARS = [
  { date: '2026-01-02', actual: 100, adjusted: 50 },
  { date: '2026-01-05', actual: 102, adjusted: 51 },
  { date: '2026-01-06', actual: 52, adjusted: 52 },
  { date: '2026-01-07', actual: 53, adjusted: 53 },
]
const ADJUSTED = BARS.map((b) => ({ date: b.date, pricePLN: b.adjusted }))
const SPLITS = [{ date: SPLIT_DAY, ratio: 2 }]

const ts = (date: string) => Date.parse(`${date}T00:00:00Z`) / 1000
let eodhdSplitsFail: boolean

const fetchMock = vi.fn(async (input: unknown) => {
  const url = new URL(String(input), 'http://localhost')
  if (url.pathname.startsWith('/api/eodhd/splits/')) {
    if (eodhdSplitsFail) return new Response('error', { status: 500 })
    const from = url.searchParams.get('from') ?? ''
    return Response.json(SPLIT_DAY > from ? [{ date: SPLIT_DAY, split: '2.000000/1.000000' }] : [])
  }
  if (url.pathname.startsWith('/api/eodhd/eod/')) {
    const from = url.searchParams.get('from') ?? ''
    return Response.json(BARS.filter((b) => b.date >= from).map((b) => ({ date: b.date, close: b.actual, adjusted_close: b.adjusted })))
  }
  if (url.pathname.includes('/v8/finance/chart/')) {
    const from = Number(url.searchParams.get('period1'))
    const served = BARS.filter((b) => ts(b.date) >= from)
    const events = url.searchParams.get('events') === 'split' && ts(SPLIT_DAY) >= from
      ? { splits: { [ts(SPLIT_DAY)]: { date: ts(SPLIT_DAY), numerator: 2, denominator: 1, splitRatio: '2:1' } } }
      : undefined
    return Response.json({
      chart: { result: [{
        meta: { currency: 'PLN' },
        timestamp: served.map((b) => ts(b.date)),
        indicators: { quote: [{ close: served.map((b) => b.adjusted) }] },
        ...(events && { events }),
      }] },
    })
  }
  return new Response('not found', { status: 404 })
})

const urls = () => fetchMock.mock.calls.map(([u]) => String(u))
const eodhdUrls = () => urls().filter((u) => u.startsWith('/api/eodhd/'))
const yahooUrls = () => urls().filter((u) => u.includes('/chart/'))

/** The chart's value on each day up to today (8 Jan), with the cache built from `settings`. */
function chartValues(cache: HistoricalPricesCache, accounts: Account[], transactions: Transaction[], splits = buildSplitBook(accounts, cache, {})) {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-01-08T12:00:00.000Z'))
  try {
    const points = buildChartData({
      snapshots: [], accounts, transactions, dateRange: '1M',
      historicalPrices: cache, coverage: getHistoryCoverage(accounts, bothOn, cache), splits,
    })
    return Object.fromEntries(points.map((p) => [p.date, p.totalValue]))
  } finally {
    vi.useRealTimers()
  }
}

beforeEach(() => {
  localStorage.clear()
  eodhdSplitsFail = false
  vi.stubGlobal('fetch', fetchMock)
  // The pauses between requests pass at once.
  vi.useFakeTimers({ toFake: ['setTimeout'] })
  vi.setTimerTickMode('nextTimerAsync')
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  fetchMock.mockClear()
})

describe.each([
  ['EODHD', eodhdOn, 'eodhd'],
  ['Yahoo', yahooOnly, 'yahoo'],
] as const)('a 2-for-1 split, priced from %s', (_, settings, source) => {
  it('stores split-adjusted prices and the split', async () => {
    const cache = await buildHistoricalPricesCache([account()], settings, null)
    expect(cache.histories[0]).toMatchObject({ prices: ADJUSTED, splits: SPLITS, source })
  })

  it('values the holding right before and after the split, counting the earlier buy in the new share count', async () => {
    const cache = await buildHistoricalPricesCache([account()], settings, null)
    expect(chartValues(cache, [account()], ROWS)).toEqual({
      '2026-01-02': 20 * 50, // 10 shares then, 20 in today's count, at 50 in today's count
      '2026-01-03': 20 * 50,
      '2026-01-04': 20 * 50,
      '2026-01-05': 20 * 51,
      '2026-01-06': 20 * 52,
      '2026-01-07': 24 * 53, // a buy after the split is already in the new count
      '2026-01-08': 24 * 54, // today: quantity × current price
    })
  })

  it('values a holding entered by hand (no rows) at its quantity every day', async () => {
    const byHand = account(holding(20))
    const cache = await buildHistoricalPricesCache([byHand], settings, null)
    const values = chartValues(cache, [byHand], [])
    expect([values['2026-01-02'], values['2026-01-05'], values['2026-01-07']]).toEqual([20 * 50, 20 * 51, 20 * 53])
  })

  it('fetches the whole history again when the stock split between two catch-ups', async () => {
    // Cached on 5 Jan, before the split: in the old share count.
    const before: HistoricalPricesCache = {
      histories: [{
        holdingId: 'h', currency: 'PLN', source, splits: [],
        prices: [{ date: '2026-01-02', pricePLN: 100 }, { date: '2026-01-05', pricePLN: 102 }],
      }],
      fetchedAt: '2026-01-05T12:00:00.000Z',
      expiresAt: '2099-01-01T00:00:00.000Z',
      providers: source === 'eodhd' ? 'eodhd,yahoo' : 'yahoo',
    }
    const cache = await buildHistoricalPricesCache([account()], settings, before)
    expect(cache.histories[0]).toMatchObject({ prices: ADJUSTED, splits: SPLITS, source })
    // The catch-up from 5 Jan, then in full from the purchase date, from the same provider.
    const asked = source === 'eodhd' ? eodhdUrls().filter((u) => u.includes('/eod/')) : yahooUrls()
    expect(asked).toHaveLength(2)
    expect(asked[0]).toContain(source === 'eodhd' ? 'from=2026-01-05' : `period1=${ts('2026-01-05')}&`)
    expect(asked[1]).toContain(source === 'eodhd' ? 'from=2026-01-02' : `period1=${ts('2026-01-02')}&`)
    if (source === 'eodhd') expect(yahooUrls()).toEqual([])
  })
})

describe('stock splits and the rest of the chart', () => {
  it('counts the rows in the new share count for money in and out too, so a sale after the split isn’t money coming in', async () => {
    // 10 shares bought, 15 sold after the split: 5 left. In the old count the
    // rows net below zero, so the 5 held would have come from nowhere.
    const rows = [buy('b1', '2026-01-02', 10, -1000), { ...buy('s1', '2026-01-07', 15, 795), type: 'sell' as const }]
    const fiveLeft = account(holding(5))
    const cache = await buildHistoricalPricesCache([fiveLeft], eodhdOn, null)
    expect(rangeFlows([fiveLeft], rows, new Set(), buildSplitBook([fiveLeft], cache, {})).map((f) => f.amountPLN)).toEqual([1000, -795])
    expect(chartValues(cache, [fiveLeft], rows)['2026-01-07']).toBe(5 * 53)
  })

  it('counts a split that is only known from its own lookup, as for a closed holding with no cached prices', () => {
    // 10 bought for 1,000, 2-for-1 split, 20 sold for 1,100: 100 PLN gained.
    const rows = [buy('b1', '2026-01-02', 10, -1000), { ...buy('s1', '2026-01-07', 20, 1100), type: 'sell' as const }]
    const closed: Account = { ...account(), holdings: [], closedHoldings: [{ ...holding(20), currentPrice: 55, closedAt: '2026-01-07' }] }
    const noPrices: HistoricalPricesCache = { histories: [], fetchedAt: now, expiresAt: now }
    const splits = buildSplitBook([closed], noPrices, { EXMP: { splits: SPLITS, from: '2026-01-02', checkedAt: now } })
    expect(chartValues(noPrices, [closed], rows, splits)['2026-01-06']).toBeCloseTo(20 * 54, 6)
    // Everything the rows brought in was sold, so the lot moves money only when it was bought and sold.
    expect(rangeFlows([closed], rows, new Set(), splits).map((f) => f.amountPLN)).toEqual([1000, -1100])
  })

  it('a daily catch-up without a split makes no extra EODHD request and keeps the splits', async () => {
    const cached: HistoricalPricesCache = {
      histories: [{ holdingId: 'h', currency: 'PLN', source: 'eodhd', splits: SPLITS, prices: ADJUSTED.slice(0, 3) }],
      fetchedAt: '2026-01-06T12:00:00.000Z',
      expiresAt: '2099-01-01T00:00:00.000Z',
      providers: 'eodhd,yahoo',
    }
    const cache = await buildHistoricalPricesCache([account()], eodhdOn, cached)
    expect(cache.histories[0]).toMatchObject({ prices: ADJUSTED, splits: SPLITS, source: 'eodhd' })
    expect(eodhdUrls()).toEqual([expect.stringContaining('/eod/EXMP.US?')])
  })

  it('takes the history and its splits from Yahoo when both are on, with no EODHD request', async () => {
    const cache = await buildHistoricalPricesCache([account()], bothOn, null)
    expect(cache.histories[0]).toMatchObject({ prices: ADJUSTED, splits: SPLITS, source: 'yahoo' })
    expect(eodhdUrls()).toEqual([])
  })

  it('tries again soon when EODHD alone can’t load the splits', async () => {
    eodhdSplitsFail = true
    const cache = await buildHistoricalPricesCache([account()], eodhdOn, null)
    expect(cache.histories[0]).toMatchObject({ prices: [], failed: true })
  })
})
