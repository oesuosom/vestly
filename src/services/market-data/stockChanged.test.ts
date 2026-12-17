// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Account, type HistoricalPricesCache, type Holding, type HoldingPriceHistory, type Settings } from '@/types'
import { makeAccount, makeHolding } from '@/test/builders'
import { buildHistoricalPricesCache } from '@/services/market-data/yahooHistorical'
import { useHistoricalPrices } from '@/hooks/useHistoricalPrices'

// Issue #188: after a holding's ticker, exchange, purchase date or coin is
// changed, the chart shows only the new one's prices. Made-up stocks: AAA
// always costs 10 and BBB always 999, so a mix shows at once.

const settings: Settings = {
  ...DEFAULT_SETTINGS,
  priceProvider: { id: 'eodhd', apiKey: 'fake-eodhd', enabled: true },
  exchangeRateProvider: { id: 'yahoo', enabled: false },
  coinGeckoEnabled: true,
}

const DAYS = ['2026-01-02', '2026-01-05', '2026-01-07', '2026-01-09', '2026-01-12']
const PRICE: Record<string, number> = { AAA: 10, BBB: 999, bitcoin: 400_000, ethereum: 12_000 }
let splits: Record<string, { date: string; split: string }[]>
let refuse: number | undefined
/** Every request since the last look, e.g. "eod AAA.WAR 2026-01-05" or "coingecko bitcoin". */
let asked: string[]
const askedSince = () => asked.splice(0)
/** The made-up days up to today: a fake provider has no prices from the future. */
const daysSoFar = () => {
  const now = new Date()
  const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-')
  return DAYS.filter((d) => d <= today)
}

beforeEach(() => {
  localStorage.clear()
  splits = { AAA: [{ date: '2026-01-07', split: '2/1' }] }
  refuse = undefined
  asked = []
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 0, 12, 9, 0))
  vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
    const url = new URL(String(input), 'http://localhost')
    const coin = url.pathname.match(/\/coins\/([\w-]+)\/market_chart/)?.[1]
    if (coin) {
      asked.push(`coingecko ${coin}`)
      if (refuse) return new Response('refused', { status: refuse })
      return Response.json({ prices: daysSoFar().map((d) => [Date.parse(`${d}T12:00:00Z`), PRICE[coin]]) })
    }
    const [, , , endpoint, symbol] = url.pathname.split('/')
    const from = url.searchParams.get('from') ?? ''
    asked.push(`${endpoint} ${symbol} ${from}`)
    if (refuse) return new Response('refused', { status: refuse })
    const ticker = symbol.split('.')[0]
    if (endpoint === 'splits') return Response.json((splits[ticker] ?? []).filter((s) => s.date >= from))
    return Response.json(daysSoFar().filter((d) => d >= from).map((date) => ({ date, close: PRICE[ticker] })))
  }))
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const stock = (fields: Partial<Holding> = {}) => makeHolding({ id: 'h', ticker: 'AAA', exchange: 'PL', purchaseDate: '2026-01-05', ...fields })
const coin = (fields: Partial<Holding> = {}) => makeHolding({ id: 'c', category: 'crypto', ticker: 'BTC', exchange: 'CC', purchaseDate: '2026-01-05', ...fields })
const accountWith = (...holdings: Holding[]): Account[] => [makeAccount({ id: 'one', holdings })]

async function build(accounts: Account[], cache: HistoricalPricesCache | null = null, with_: Settings = settings) {
  const running = buildHistoricalPricesCache(accounts, with_, cache)
  await vi.runAllTimersAsync()
  return running
}
const historyOf = (cache: HistoricalPricesCache | null, id: string) => cache!.histories.find((h) => h.holdingId === id)!
const pricesOf = (cache: HistoricalPricesCache | null, id: string) => historyOf(cache, id).prices.map((p) => `${p.date.slice(5)}=${p.pricePLN}`)
/** The cache as it was saved on Friday 9 January, before the edit. */
async function builtOnFriday(...holdings: Holding[]) {
  vi.setSystemTime(new Date(2026, 0, 9, 18, 0))
  const cache = await build(accountWith(...holdings))
  askedSince()
  vi.setSystemTime(new Date(2026, 0, 12, 9, 0))
  return cache
}

describe('chart history after an edit', () => {
  it('a changed ticker: only the new stock’s prices and splits, fetched in full', async () => {
    const before = await builtOnFriday(stock())
    expect(historyOf(before, 'h')).toMatchObject({ stock: 'AAA.WAR', askedFrom: '2026-01-05', splits: [{ date: '2026-01-07', ratio: 2 }] })

    const after = await build(accountWith(stock({ ticker: 'BBB' })), before)
    expect(askedSince()).toEqual(['eod BBB.WAR 2026-01-05', 'splits BBB.WAR 2026-01-05'])
    expect(pricesOf(after, 'h')).toEqual(['01-05=999', '01-07=999', '01-09=999', '01-12=999'])
    expect(historyOf(after, 'h')).toMatchObject({ stock: 'BBB.WAR', askedFrom: '2026-01-05', splits: [] })
  })

  it('a changed ticker the same day it was fetched: fetched again at once', async () => {
    const before = await build(accountWith(stock()))
    askedSince()
    const after = await build(accountWith(stock({ ticker: 'BBB' })), before)
    expect(askedSince()).toEqual(['eod BBB.WAR 2026-01-05', 'splits BBB.WAR 2026-01-05'])
    expect(pricesOf(after, 'h')).toEqual(['01-05=999', '01-07=999', '01-09=999', '01-12=999'])
  })

  it('a changed exchange: fetched again from the new one', async () => {
    const before = await builtOnFriday(stock())
    await build(accountWith(stock({ exchange: 'XETRA', currency: 'PLN' })), before)
    expect(askedSince()).toEqual(['eod AAA.XETRA 2026-01-05', 'splits AAA.XETRA 2026-01-05'])
  })

  it('a purchase date moved earlier: fetched again from it, so the added days have prices', async () => {
    const before = await builtOnFriday(stock())
    const after = await build(accountWith(stock({ purchaseDate: '2026-01-02' })), before)
    expect(askedSince()).toEqual(['eod AAA.WAR 2026-01-02', 'splits AAA.WAR 2026-01-02'])
    expect(pricesOf(after, 'h')[0]).toBe('01-02=5') // before the split, in today's share count
    expect(historyOf(after, 'h').askedFrom).toBe('2026-01-02')
  })

  it('a purchase date moved later, or another field changed: only the usual catch-up', async () => {
    const before = await builtOnFriday(stock())
    await build(accountWith(stock({ purchaseDate: '2026-01-07', name: 'Renamed', quantity: 99 })), before)
    expect(askedSince()).toEqual(['eod AAA.WAR 2026-01-09'])
  })

  it('a changed coin: only the new coin’s prices', async () => {
    const before = await builtOnFriday(coin())
    expect(historyOf(before, 'c').stock).toBe('coin:bitcoin')
    const after = await build(accountWith(coin({ ticker: 'ETH' })), before)
    expect(askedSince()).toEqual(['coingecko ethereum'])
    expect(new Set(historyOf(after, 'c').prices.map((p) => p.pricePLN))).toEqual(new Set([12_000]))
    expect(historyOf(after, 'c').stock).toBe('coin:ethereum')
  })

  it('the new prices refused: no prices, not the old stock’s', async () => {
    const before = await builtOnFriday(stock())
    refuse = 402
    const after = await build(accountWith(stock({ ticker: 'BBB' })), before)
    expect(historyOf(after, 'h')).toMatchObject({ prices: [], stock: 'BBB.WAR', failed: true })
  })

  it('its provider off: no prices, not the old stock’s', async () => {
    const before = await builtOnFriday(stock())
    const off = { ...settings, priceProvider: { ...settings.priceProvider, enabled: false } }
    const after = await build(accountWith(stock({ ticker: 'BBB' })), before, off)
    expect(askedSince()).toEqual([])
    expect(historyOf(after, 'h').prices).toEqual([])
  })

  it('another holding of the old stock keeps its prices, with no request', async () => {
    const other = stock({ id: 'other' })
    const before = await builtOnFriday(stock(), other)
    vi.setSystemTime(new Date(2026, 0, 9, 19, 0)) // the same day: the other is up to date
    const after = await build(accountWith(stock({ ticker: 'BBB' }), other), before)
    expect(askedSince()).toEqual(['eod BBB.WAR 2026-01-05', 'splits BBB.WAR 2026-01-05'])
    expect(historyOf(after, 'other')).toEqual(historyOf(before, 'other'))
  })

  it('a history saved before this is caught up as before, still unmarked', async () => {
    const before = await builtOnFriday(stock())
    const { stock: _stock, askedFrom: _askedFrom, ...unmarked } = historyOf(before, 'h') as HoldingPriceHistory
    const after = await build(accountWith(stock()), { ...before, histories: [unmarked] })
    expect(askedSince()).toEqual(['eod AAA.WAR 2026-01-09'])
    expect(historyOf(after, 'h').stock).toBeUndefined()
    expect(historyOf(after, 'h').askedFrom).toBeUndefined()
  })
})

describe('the chart after an edit in the holding form', () => {
  it('shows the new stock at once, without a reload, and asks for nothing on other edits', async () => {
    const page = renderHook((accounts: Account[]) => useHistoricalPrices(accounts, settings), { initialProps: accountWith(stock()) })
    await act(async () => { await vi.runAllTimersAsync() })
    askedSince()

    page.rerender(accountWith(stock({ ticker: 'BBB' })))
    await act(async () => { await vi.runAllTimersAsync() })
    expect(askedSince()).toEqual(['eod BBB.WAR 2026-01-05', 'splits BBB.WAR 2026-01-05'])
    expect(pricesOf(page.result.current.historicalPrices, 'h')).toEqual(['01-05=999', '01-07=999', '01-09=999', '01-12=999'])

    page.rerender(accountWith(stock({ ticker: 'BBB', name: 'Renamed', quantity: 99 })))
    await act(async () => { await vi.runAllTimersAsync() })
    expect(askedSince()).toEqual([])
  })

  it('fetches the added days at once when the purchase date is moved earlier', async () => {
    const page = renderHook((accounts: Account[]) => useHistoricalPrices(accounts, settings), { initialProps: accountWith(stock()) })
    await act(async () => { await vi.runAllTimersAsync() })
    askedSince()

    page.rerender(accountWith(stock({ purchaseDate: '2026-01-02' })))
    await act(async () => { await vi.runAllTimersAsync() })
    expect(askedSince()).toEqual(['eod AAA.WAR 2026-01-02', 'splits AAA.WAR 2026-01-02'])
    expect(pricesOf(page.result.current.historicalPrices, 'h')[0]).toBe('01-02=5')
  })
})
