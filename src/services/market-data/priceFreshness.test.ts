// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Holding, type Settings } from '@/types'
import { makeAccount, makeHolding } from '@/test/builders'
import { fetchUpcomingDividends } from '@/services/market-data/eodhdDividends'
import { fetchAllPrices, forgetPriceMisses } from '@/services/market-data/priceFetcher'

// Issue #184: each holding has its own "last updated", and a price that
// couldn't be fetched isn't saved as up to date. Made-up tickers and prices.

// EODHD alone: with Yahoo on, Yahoo is asked first (yahooPrices.test.ts).
const settings: Settings = {
  ...DEFAULT_SETTINGS,
  priceProvider: { id: 'eodhd', apiKey: 'fake-eodhd', enabled: true },
  exchangeRateProvider: { id: 'yahoo', enabled: false },
  coinGeckoEnabled: false,
}

/** EODHD's answer for a ticker that isn't priced normally: an HTTP status, or 'offline'. */
let trouble: Record<string, number | 'offline'>
/** The tickers asked for since the last look, sorted. */
let asked: string[]
const askedSince = () => asked.splice(0).sort()

beforeEach(() => {
  localStorage.clear()
  trouble = {}
  asked = []
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 10, 9, 0))
  vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
    const ticker = String(input).match(/\/(?:real-time|div)\/([^?.]+)/)![1]
    asked.push(ticker)
    const problem = trouble[ticker] ?? trouble.ALL
    if (problem === 'offline') throw new TypeError('Failed to fetch')
    if (problem) return new Response('refused', { status: problem })
    return Response.json(String(input).includes('/div/') ? [] : { close: 50 })
  }))
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const later = (hours: number) => vi.setSystemTime(Date.now() + hours * 3_600_000)
const stock = (ticker: string, fields: Partial<Holding> = {}) => makeHolding({ id: ticker, ticker, exchange: 'PL', name: ticker, ...fields })
const aaa = stock('AAA')
const bbb = stock('BBB')
const ccc = stock('CCC')

/** What Overview does when it opens: asks only for what's missing or old. */
const open = (...holdings: Holding[]) => fetchAllPrices([makeAccount({ holdings })], settings)
/** A refresh by hand: asks for all it's given. */
const refresh = (...holdings: Holding[]) => fetchAllPrices([makeAccount({ holdings })], settings, { forceRefresh: true })

describe('opening Overview', () => {
  it('asks for every price once a day', async () => {
    const first = await open(aaa, bbb)
    expect(askedSince()).toEqual(['AAA', 'BBB'])
    expect(first.updates?.map((u) => u.price)).toEqual([50, 50])

    later(22)
    expect((await open(aaa, bbb)).updates).toBeUndefined()
    expect(askedSince()).toEqual([])

    later(2)
    await open(aaa, bbb)
    expect(askedSince()).toEqual(['AAA', 'BBB'])
  })

  it('asks for the others after only one holding or account was refreshed by hand', async () => {
    await refresh(aaa)
    askedSince()

    const result = await open(aaa, bbb, ccc)
    expect(askedSince()).toEqual(['BBB', 'CCC'])
    expect(result.updates?.map((u) => u.holdingId)).toEqual(['BBB', 'CCC'])

    await open(aaa, bbb, ccc)
    expect(askedSince()).toEqual([])
  })

  it('asks again for a holding whose ticker or price currency changed, and no other', async () => {
    await open(aaa, bbb)
    askedSince()

    await open(stock('AAB', { id: 'AAA' }), bbb)
    expect(askedSince()).toEqual(['AAB'])

    await open(stock('AAB', { id: 'AAA' }), { ...bbb, chosenCurrency: 'EUR' })
    expect(askedSince()).toEqual(['BBB', 'EURPLN'])
  })

  it('asks for everything once after an update from a version that kept one time for all', async () => {
    const now = new Date().toISOString()
    localStorage.setItem('ft_price_cache_v3', JSON.stringify({
      entries: [{ holdingId: 'AAA', price: 50, currency: 'PLN', fetchedAt: now }], cachedAt: now, providers: 'eodhd',
    }))
    await open(aaa, bbb)
    expect(askedSince()).toEqual(['AAA', 'BBB'])
  })
})

describe('a price that could not be fetched', () => {
  it.each([
    ['the daily limit is used up', 402],
    ['too many requests a minute', 429],
    ['EODHD is down', 503],
    ['no connection', 'offline'],
  ] as const)('%s: waits an hour, then asks for every one again', async (_why, problem) => {
    trouble = { ALL: problem }
    expect((await open(aaa, bbb)).updates).toEqual([])
    askedSince()

    later(0.9)
    await open(aaa, bbb)
    expect(askedSince()).toEqual([])

    later(0.2)
    trouble = {}
    expect((await open(aaa, bbb)).updates).toHaveLength(2)
    expect(askedSince()).toEqual(['AAA', 'BBB'])
  })

  it('asks only for the ones that failed', async () => {
    trouble = { BBB: 402 }
    await open(aaa, bbb)
    askedSince()

    later(1.1)
    trouble = {}
    await open(aaa, bbb)
    expect(askedSince()).toEqual(['BBB'])
  })

  it('waits a day when EODHD has no price for it, so it does not use up the daily limit', async () => {
    trouble = { BBB: 404 }
    await open(aaa, bbb)
    askedSince()

    later(22)
    await open(aaa, bbb)
    expect(askedSince()).toEqual([])

    later(2)
    await open(aaa, bbb)
    expect(askedSince()).toEqual(['AAA', 'BBB'])
  })

  it('keeps counting on a price from earlier today when a refresh by hand fails', async () => {
    await open(aaa)
    later(2)
    trouble = { ALL: 402 }
    await refresh(aaa)
    askedSince()

    later(1.5)
    await open(aaa)
    expect(askedSince()).toEqual([])
  })

  it('a refresh by hand, or a new key, does not wait', async () => {
    trouble = { ALL: 401 }
    await open(aaa)
    askedSince()

    await refresh(aaa)
    expect(askedSince()).toEqual(['AAA'])

    trouble = {}
    forgetPriceMisses()
    expect((await open(aaa)).updates).toHaveLength(1)
  })
})

describe('upcoming dividends', () => {
  it('says when a request was refused or failed, apart from having none', async () => {
    expect(await fetchUpcomingDividends([aaa, bbb], settings)).toEqual({ dividends: [], incomplete: false })
    trouble = { BBB: 402 }
    expect(await fetchUpcomingDividends([aaa, bbb], settings)).toEqual({ dividends: [], incomplete: true })
    trouble = { BBB: 'offline' }
    expect(await fetchUpcomingDividends([aaa, bbb], settings)).toEqual({ dividends: [], incomplete: true })
  })

  it('a stock EODHD has nothing for is an answer, not a failure', async () => {
    trouble = { BBB: 404 }
    expect(await fetchUpcomingDividends([aaa, bbb], settings)).toEqual({ dividends: [], incomplete: false })
  })
})
