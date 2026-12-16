// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Account, type HistoricalPricesCache, type Holding, type HoldingPriceHistory, type Settings } from '@/types'
import { makeAccount, makeHolding } from '@/test/builders'
import { fetchUpcomingDividends } from '@/services/market-data/eodhdDividends'
import { fetchAllPrices } from '@/services/market-data/priceFetcher'
import { buildHistoricalPricesCache } from '@/services/market-data/yahooHistorical'

// Issue #183: a stock held in several accounts is asked for once, and a
// history asked for today isn't asked for again. Made-up tickers and prices.

const eodhd: Settings = {
  ...DEFAULT_SETTINGS,
  priceProvider: { id: 'eodhd', apiKey: 'fake-eodhd', enabled: true },
  exchangeRateProvider: { id: 'yahoo', enabled: false },
  coinGeckoEnabled: false,
}

type Bar = { date: string; close: number; adjusted_close?: number }
let bars: Record<string, Bar[]>
let splits: Record<string, { date: string; split: string }[]>
let trouble: Record<string, number>
/** Every EODHD request since the last look, e.g. "eod AAA 2026-01-02". */
let asked: string[]
const askedSince = () => asked.splice(0)

beforeEach(() => {
  localStorage.clear()
  bars = {}
  splits = {}
  trouble = {}
  asked = []
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 0, 12, 9, 0))
  vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
    const url = new URL(String(input), 'http://localhost')
    const [, , , endpoint, symbol] = url.pathname.split('/')
    const ticker = symbol.split('.')[0]
    const from = url.searchParams.get('from') ?? ''
    asked.push([endpoint, ticker, from].join(' ').trim())
    if (trouble[ticker]) return new Response('refused', { status: trouble[ticker] })
    if (endpoint === 'real-time') return Response.json({ close: ticker === 'GBPPLN' ? 5 : 250 })
    if (endpoint === 'splits') return Response.json((splits[ticker] ?? []).filter((s) => s.date >= from))
    if (endpoint === 'div') return Response.json([{ ex_date: '2026-01-20', value: 2, currency: 'PLN' }])
    return Response.json((bars[ticker] ?? []).filter((b) => b.date >= from))
  }))
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const lot = (id: string, fields: Partial<Holding> = {}) => makeHolding({ id, ticker: 'AAA', exchange: 'PL', purchaseDate: '2026-01-05', ...fields })
const inTwoAccounts = (a: Holding, b: Holding): Account[] => [
  makeAccount({ id: 'one', holdings: [a] }),
  makeAccount({ id: 'two', holdings: [b] }),
]

async function build(accounts: Account[], cache: HistoricalPricesCache | null = null, options?: { retryFailed?: boolean }) {
  const running = buildHistoricalPricesCache(accounts, eodhd, cache, options)
  await vi.runAllTimersAsync()
  return running
}
const historyOf = (cache: HistoricalPricesCache, id: string) => cache.histories.find((h) => h.holdingId === id)!
const cacheOf = (...histories: HoldingPriceHistory[]): HistoricalPricesCache => ({
  histories, fetchedAt: '2026-01-09T09:00:00.000Z', expiresAt: '2099-01-01T00:00:00.000Z', providers: 'eodhd,nbp',
})
/** A history as cached on 9 January, ending on `last`. */
const cached = (holdingId: string, last: string, price = 100): HoldingPriceHistory => ({
  holdingId, prices: [{ date: '2026-01-05', pricePLN: price }, { date: last, pricePLN: price }], currency: 'PLN', source: 'eodhd', splits: [],
})

const DAYS: Bar[] = ['2026-01-05', '2026-01-07', '2026-01-08', '2026-01-09'].map((date, i) => ({ date, close: 101 + i }))

describe('a stock in two accounts: current price', () => {
  it('is asked for once, and both holdings get it', async () => {
    const result = await fetchAllPrices(inTwoAccounts(lot('a'), lot('b')), eodhd)
    expect(askedSince()).toEqual(['real-time AAA'])
    expect(result.updates?.map((u) => [u.holdingId, u.price])).toEqual([['a', 250], ['b', 250]])
  })

  it('converts it from each holding’s own price currency', async () => {
    const result = await fetchAllPrices(inTwoAccounts(lot('a', { exchange: 'UK', currency: 'GBX' }), lot('b', { exchange: 'UK', currency: 'GBP' })), eodhd)
    expect(askedSince()).toEqual(['real-time GBPPLN', 'real-time AAA'])
    expect(result.updates?.map((u) => u.price)).toEqual([12.5, 1250])
  })

  it('the same ticker on two exchanges is two stocks', async () => {
    await fetchAllPrices(inTwoAccounts(lot('a'), lot('b', { exchange: 'XETRA', currency: 'PLN' })), eodhd)
    expect(askedSince()).toEqual(['real-time AAA', 'real-time AAA'])
  })
})

describe('a stock in two accounts: chart history', () => {
  it('is asked for once, with its splits, from the earliest purchase; each holding gets its own days', async () => {
    bars = { AAA: [{ date: '2026-01-05', close: 200 }, { date: '2026-01-07', close: 100 }, { date: '2026-01-09', close: 110 }] }
    splits = { AAA: [{ date: '2026-01-07', split: '2/1' }] }
    const cache = await build(inTwoAccounts(lot('late', { purchaseDate: '2026-01-08' }), lot('early')))
    expect(askedSince()).toEqual(['eod AAA 2026-01-05', 'splits AAA 2026-01-05'])
    expect(historyOf(cache, 'early')).toMatchObject({
      prices: [{ date: '2026-01-05', pricePLN: 100 }, { date: '2026-01-07', pricePLN: 100 }, { date: '2026-01-09', pricePLN: 110 }],
      splits: [{ date: '2026-01-07', ratio: 2 }],
    })
    // Bought after the split, so it isn't one of its own.
    expect(historyOf(cache, 'late')).toMatchObject({ prices: [{ date: '2026-01-09', pricePLN: 110 }], splits: [] })
  })

  it('catches both up with one request, from the earlier of their last days', async () => {
    bars = { AAA: DAYS }
    const cache = await build(inTwoAccounts(lot('a'), lot('b')), cacheOf(cached('a', '2026-01-08'), cached('b', '2026-01-07')))
    expect(askedSince()).toEqual(['eod AAA 2026-01-07'])
    expect(historyOf(cache, 'a').prices.map((p) => p.pricePLN)).toEqual([100, 103, 104])
    expect(historyOf(cache, 'b').prices.map((p) => p.pricePLN)).toEqual([100, 102, 103, 104])
  })

  it('fetches both again in full, once, when the stock split since', async () => {
    bars = { AAA: [{ date: '2026-01-05', close: 200, adjusted_close: 100 }, { date: '2026-01-08', close: 200, adjusted_close: 100 }, { date: '2026-01-09', close: 100, adjusted_close: 100 }] }
    splits = { AAA: [{ date: '2026-01-09', split: '2/1' }] }
    const cache = await build(inTwoAccounts(lot('a'), lot('b')), cacheOf(cached('a', '2026-01-08', 200), cached('b', '2026-01-08', 200)))
    expect(askedSince()).toEqual(['eod AAA 2026-01-08', 'eod AAA 2026-01-05', 'splits AAA 2026-01-05'])
    for (const id of ['a', 'b']) {
      expect(historyOf(cache, id)).toMatchObject({ splits: [{ date: '2026-01-09', ratio: 2 }] })
      expect(historyOf(cache, id).prices.map((p) => p.pricePLN)).toEqual([100, 100, 100])
    }
  })

  it('keeps the first holding’s days when the request for a second one is refused', async () => {
    trouble = { AAA: 402 }
    const before = cached('a', '2026-01-08')
    const cache = await build(inTwoAccounts(lot('a'), lot('new')), cacheOf(before))
    expect(askedSince()).toEqual(['eod AAA 2026-01-05'])
    expect(historyOf(cache, 'a')).toMatchObject(before)
    expect(historyOf(cache, 'new').prices).toEqual([])
  })
})

describe('a history asked for today', () => {
  it('isn’t asked for again when a holding is added the same day', async () => {
    bars = { AAA: DAYS, BBB: DAYS }
    const first = await build([makeAccount({ holdings: [lot('a')] })])
    askedSince()
    const second = await build([makeAccount({ holdings: [lot('a'), lot('b', { ticker: 'BBB' })] })], first)
    expect(askedSince()).toEqual(['eod BBB 2026-01-05', 'splits BBB 2026-01-05'])
    expect(historyOf(second, 'a')).toEqual(historyOf(first, 'a'))
  })

  it('is asked for again the next day', async () => {
    bars = { AAA: DAYS }
    const accounts = [makeAccount({ holdings: [lot('a')] })]
    const first = await build(accounts)
    askedSince()
    vi.setSystemTime(new Date(2026, 0, 13, 0, 5))
    await build(accounts, first)
    expect(askedSince()).toEqual(['eod AAA 2026-01-09'])
  })

  it('waits an hour after a refused request, or not at all when told to try again', async () => {
    trouble = { AAA: 402 }
    const accounts = [makeAccount({ holdings: [lot('a')] })]
    const refused = await build(accounts, cacheOf(cached('a', '2026-01-08')))
    expect(historyOf(refused, 'a')).toMatchObject({ ...cached('a', '2026-01-08'), failed: true })
    askedSince()

    trouble = {}
    bars = { AAA: DAYS }
    await build(accounts, refused)
    expect(askedSince()).toEqual([])

    const retried = await build(accounts, refused, { retryFailed: true })
    expect(askedSince()).toEqual(['eod AAA 2026-01-08'])
    expect(historyOf(retried, 'a').failed).toBeUndefined()

    vi.setSystemTime(Date.now() + 61 * 60_000)
    await build(accounts, refused)
    expect(askedSince()).toEqual(['eod AAA 2026-01-08'])
  })
})

describe('a stock in two accounts: upcoming dividends', () => {
  it('is asked for and listed once, for all its shares', async () => {
    const { dividends } = await fetchUpcomingDividends([lot('a', { quantity: 10 }), lot('b', { quantity: 5 }), lot('c', { ticker: 'BBB', quantity: 1 })], eodhd)
    expect(askedSince()).toEqual([expect.stringMatching(/^div AAA/), expect.stringMatching(/^div BBB/)])
    expect(dividends.map((d) => [d.ticker, d.estimatedPLN])).toEqual([['AAA', 30], ['BBB', 2]])
  })
})
