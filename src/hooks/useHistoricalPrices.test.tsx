// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Settings } from '@/types'
import { makeAccount, makeHolding } from '@/test/builders'
import { useHistoricalPrices } from '@/hooks/useHistoricalPrices'
import { loadHistoricalPricesCache } from '@/storage/historicalPriceStorage'

// Issue #183: one stock whose prices stopped (a delisted one, say) doesn't
// make every open ask for the others again. Made-up tickers and prices.

const settings: Settings = {
  ...DEFAULT_SETTINGS,
  priceProvider: { id: 'eodhd', apiKey: 'fake-eodhd', enabled: true },
  exchangeRateProvider: { id: 'yahoo', enabled: false },
  coinGeckoEnabled: false,
}
const stock = (ticker: string) => makeHolding({ id: ticker, ticker, exchange: 'PL', purchaseDate: '2026-01-05' })
const accounts = [makeAccount({ holdings: ['AAA', 'BBB', 'CCC', 'OLD'].map(stock) })]

/** The day each stock's prices end. */
let lastDay: Record<string, string>
let refuse: number | undefined
let asked: string[]
const askedSince = () => asked.splice(0)

beforeEach(() => {
  localStorage.clear()
  // Monday 2 February, before the day's close: the others end on Friday.
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 1, 2, 9, 0))
  lastDay = { AAA: '2026-01-30', BBB: '2026-01-30', CCC: '2026-01-30', OLD: '2026-01-15' }
  refuse = undefined
  asked = []
  vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
    const [, endpoint, ticker] = String(input).match(/eodhd\/(\w+)\/(\w+)/)!
    asked.push(`${endpoint} ${ticker}`)
    if (refuse) return new Response('refused', { status: refuse })
    return Response.json(endpoint === 'splits' ? [] : [{ date: '2026-01-05', close: 10 }, { date: lastDay[ticker], close: 11 }])
  }))
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/** Opens a page with the chart, waits for it to load, and leaves it again unless told to stay. */
async function open(with_: Settings = settings, of = accounts) {
  const page = renderHook((s: Settings) => useHistoricalPrices(of, s), { initialProps: with_ })
  await act(async () => { await vi.runAllTimersAsync() })
  return page
}
async function visit() {
  (await open()).unmount()
  return askedSince()
}

describe('opening a page with the chart', () => {
  it('asks for nothing again the same day when one stock’s prices stopped', async () => {
    expect(await visit()).toHaveLength(8) // prices and splits, for 4 stocks
    expect(await visit()).toEqual([])
    vi.setSystemTime(new Date(2026, 1, 2, 23, 0))
    expect(await visit()).toEqual([])
  })

  it('asks once for each the next day', async () => {
    await visit()
    vi.setSystemTime(new Date(2026, 1, 3, 9, 0))
    expect(await visit()).toEqual(['eod AAA', 'eod BBB', 'eod CCC', 'eod OLD'])
    expect(await visit()).toEqual([])
  })

  it('tries again after an hour when every request was refused, not on every open', async () => {
    await visit()
    vi.setSystemTime(new Date(2026, 1, 10, 9, 0)) // after a holiday, on the last day of the cache
    localStorage.setItem('ft_historical_prices_v7', localStorage.getItem('ft_historical_prices_v7')!.replace(/"expiresAt":"[^"]+"/, '"expiresAt":"2099-01-01T00:00:00.000Z"'))
    refuse = 402
    expect(await visit()).toHaveLength(4)
    expect(await visit()).toEqual([])

    vi.setSystemTime(new Date(2026, 1, 10, 10, 5))
    refuse = undefined
    lastDay = { AAA: '2026-02-09', BBB: '2026-02-09', CCC: '2026-02-09', OLD: '2026-01-15' }
    expect(await visit()).toHaveLength(4)
    expect(await visit()).toEqual([])
  })

  it('asks again at once with Retry, for what has no prices', async () => {
    refuse = 402
    const page = await open()
    expect(askedSince()).toHaveLength(4)
    refuse = undefined
    act(() => page.result.current.retry())
    await act(async () => { await vi.runAllTimersAsync() })
    expect(askedSince()).toHaveLength(8)
    expect(page.result.current.historicalPrices?.histories.every((h) => h.prices.length > 0)).toBe(true)
    expect(page.result.current.isRetrying).toBe(false)
  })

  it('asks again at once after a new key', async () => {
    await visit()
    vi.setSystemTime(new Date(2026, 1, 6, 9, 0))
    refuse = 401
    const page = await open()
    expect(askedSince()).toHaveLength(4)
    refuse = undefined
    page.rerender({ ...settings, priceProvider: { ...settings.priceProvider, apiKey: 'another-fake' } })
    await act(async () => { await vi.runAllTimersAsync() })
    expect(askedSince()).toHaveLength(4)
  })
})

describe('a holding with no price history to fetch', () => {
  const bond = makeHolding({ id: 'bond', category: 'bond', purchaseDate: '2026-01-31', purchasePrice: 100, currentPrice: 130 })
  const withBond = [makeAccount({ holdings: [stock('AAA'), bond] })]

  it('isn’t stored, and doesn’t make every open build again', async () => {
    const page = await open(settings, withBond)
    expect(page.result.current.historicalPrices?.histories.map((h) => h.holdingId)).toEqual(['AAA'])
    const { fetchedAt } = loadHistoricalPricesCache()!
    page.unmount()
    vi.setSystemTime(new Date(2026, 1, 2, 12, 0))
    ;(await open(settings, withBond)).unmount()
    expect(loadHistoricalPricesCache()!.fetchedAt).toBe(fetchedAt)
  })

  it('is fetched at once when it gets a ticker', async () => {
    ;(await open(settings, withBond)).unmount()
    askedSince()
    const listed = makeHolding({ ...bond, category: 'stock', ticker: 'BBB', exchange: 'PL' })
    ;(await open(settings, [makeAccount({ holdings: [stock('AAA'), listed] })])).unmount()
    expect(askedSince()).toEqual(['splits BBB', 'eod BBB'].sort((a) => (a.startsWith('eod') ? -1 : 1)))
  })
})

describe('the weekly full refresh', () => {
  const pricesOf = (id: string) => loadHistoricalPricesCache()?.histories.find((h) => h.holdingId === id)?.prices.length
  /** The four stocks, with AAA sold since. */
  const [account] = accounts
  const soldAAA = [{
    ...account,
    holdings: account.holdings.slice(1),
    closedHoldings: [{ ...account.holdings[0], closedAt: '2026-02-03' }],
  }]

  it('keeps the prices of a holding sold since: they are never fetched again', async () => {
    await visit()
    vi.setSystemTime(new Date(2026, 1, 10, 9, 0)) // 8 days on
    ;(await open(settings, soldAAA)).unmount()
    expect(askedSince().filter((a) => a.endsWith('AAA'))).toEqual([])
    expect(pricesOf('AAA')).toBe(2)
    expect(pricesOf('BBB')).toBe(2)
  })

  it('keeps the old prices when nothing can be fetched, and tries in full again the next day', async () => {
    await visit()
    vi.setSystemTime(new Date(2026, 1, 10, 9, 0))
    refuse = 402
    await visit()
    expect(pricesOf('BBB')).toBe(2)

    vi.setSystemTime(new Date(2026, 1, 11, 9, 30))
    refuse = undefined
    expect(await visit()).toHaveLength(8) // prices and splits again: in full
  })
})
