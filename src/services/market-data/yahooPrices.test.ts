// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Holding, type Settings } from '@/types'
import { makeAccount, makeHolding } from '@/test/builders'
import { fetchAllPrices } from '@/services/market-data/priceFetcher'

// Current prices come from Yahoo first and from EODHD only for what Yahoo
// couldn't price, since EODHD's free plan has 20 requests a day.
// Made-up tickers, prices and rates.

const bothOn: Settings = {
  ...DEFAULT_SETTINGS,
  priceProvider: { id: 'eodhd', apiKey: 'fake-eodhd', enabled: true },
  exchangeRateProvider: { id: 'yahoo', enabled: true },
  coinGeckoEnabled: false,
}
const yahooOnly: Settings = { ...bothOn, priceProvider: { ...bothOn.priceProvider, enabled: false } }

/** Yahoo's answer for a symbol other than a price: an HTTP status. */
let yahooTrouble: Record<string, number>
/** EODHD's answer for a ticker other than a price. */
let eodhdTrouble: Record<string, number>
/** The currency Yahoo reports for each symbol, when not the default. */
let reported: Record<string, string>

const YAHOO_PRICES: Record<string, number> = { 'AAA': 10, 'BBB': 20, 'PLX.WA': 30, 'LON.L': 250, 'USDPLN=X': 4, 'GBPPLN=X': 5 }

const fetchMock = vi.fn(async (input: unknown) => {
  const url = String(input)
  const yahoo = url.match(/^\/api\/yahoo\/v8\/finance\/chart\/([^?]+)\?/)
  if (yahoo) {
    const symbol = decodeURIComponent(yahoo[1])
    if (yahooTrouble[symbol]) return new Response('no', { status: yahooTrouble[symbol] })
    const price = YAHOO_PRICES[symbol]
    if (price === undefined) return new Response('not found', { status: 404 })
    return Response.json({ chart: { result: [{ meta: { currency: reported[symbol] ?? 'USD', regularMarketPrice: price } }] } })
  }
  const eodhd = url.match(/^\/api\/eodhd\/real-time\/([^?]+)\?/)
  if (eodhd) {
    const ticker = decodeURIComponent(eodhd[1])
    if (eodhdTrouble[ticker]) return new Response('no', { status: eodhdTrouble[ticker] })
    return Response.json({ close: ticker === 'USDPLN.FOREX' ? 3 : 7 })
  }
  return new Response('not found', { status: 404 })
})

const asked = () => fetchMock.mock.calls.map(([u]) => String(u))
const askedEodhd = () => asked().filter((u) => u.startsWith('/api/eodhd/'))

beforeEach(() => {
  localStorage.clear()
  yahooTrouble = {}
  eodhdTrouble = {}
  reported = { 'PLX.WA': 'PLN', 'LON.L': 'GBp' }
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

const us = (ticker: string, fields: Partial<Holding> = {}) =>
  makeHolding({ id: ticker, ticker, exchange: 'US', name: ticker, ...fields })
const refresh = (settings: Settings, ...holdings: Holding[]) =>
  fetchAllPrices([makeAccount({ holdings })], settings, { forceRefresh: true })
const priceOf = (result: Awaited<ReturnType<typeof refresh>>, id: string) => result.results.find((r) => r.holdingId === id)

describe('current prices: Yahoo first, then EODHD', () => {
  it('prices a US stock from Yahoo at Yahoo’s rate, without asking EODHD', async () => {
    const result = await refresh(bothOn, us('AAA'))
    expect(priceOf(result, 'AAA')).toMatchObject({ price: 40, currency: 'USD' })
    expect(result.updates).toEqual([expect.objectContaining({ holdingId: 'AAA', price: 40 })])
    expect(askedEodhd()).toEqual([])
  })

  it('prices a Warsaw stock in PLN without asking for a rate', async () => {
    const result = await refresh(bothOn, makeHolding({ id: 'PLX', ticker: 'PLX', exchange: 'PL', name: 'PLX' }))
    expect(priceOf(result, 'PLX')).toMatchObject({ price: 30, currency: 'PLN' })
    expect(asked()).toEqual([expect.stringContaining('/chart/PLX.WA?')])
  })

  it('reads pence when Yahoo reports GBp, at the pound’s rate', async () => {
    const result = await refresh(bothOn, makeHolding({ id: 'LON', ticker: 'LON', exchange: 'UK', name: 'LON' }))
    expect(priceOf(result, 'LON')).toMatchObject({ price: 12.5, currency: 'GBX' }) // 250p = £2.50, × 5
  })

  it('asks once for a stock held twice', async () => {
    await refresh(bothOn, us('AAA'), us('AAA', { id: 'AAA-2' }))
    expect(asked().filter((u) => u.includes('/chart/AAA?'))).toHaveLength(1)
  })

  it('asks EODHD only for the stock Yahoo doesn’t have', async () => {
    const result = await refresh(bothOn, us('AAA'), us('ZZZ'))
    expect(priceOf(result, 'AAA')).toMatchObject({ price: 40 })
    expect(priceOf(result, 'ZZZ')).toMatchObject({ price: 21 }) // EODHD: 7 × its own rate, 3
    expect(askedEodhd().filter((u) => u.includes('/real-time/') && !u.includes('FOREX'))).toEqual([expect.stringContaining('/real-time/ZZZ.US?')])
  })

  it('asks EODHD when Yahoo refuses', async () => {
    yahooTrouble = { AAA: 429 }
    const result = await refresh(bothOn, us('AAA'))
    expect(priceOf(result, 'AAA')).toMatchObject({ price: 21 })
    expect(priceOf(result, 'AAA')?.error).toBeUndefined()
  })

  it('asks EODHD when Yahoo has no rate for the price', async () => {
    yahooTrouble = { 'USDPLN=X': 500 }
    const result = await refresh(bothOn, us('AAA'))
    expect(priceOf(result, 'AAA')).toMatchObject({ price: 21 })
  })

  it('says there’s no price only when both have none, so it waits a day', async () => {
    eodhdTrouble = { 'ZZZ.US': 404 }
    const result = await refresh(bothOn, us('ZZZ'))
    expect(priceOf(result, 'ZZZ')).toMatchObject({ price: 0, noPrice: true })
    expect(priceOf(result, 'ZZZ')?.error).toContain('Yahoo Finance')
    expect(priceOf(result, 'ZZZ')?.error).toContain('EODHD')
  })

  it('tries again soon when Yahoo refused, even if EODHD has none', async () => {
    yahooTrouble = { AAA: 429 }
    eodhdTrouble = { 'AAA.US': 404 }
    const result = await refresh(bothOn, us('AAA'))
    expect(priceOf(result, 'AAA')).toMatchObject({ price: 0, noPrice: false })
  })

  it('with EODHD off, a stock Yahoo doesn’t have has no price, and EODHD isn’t asked', async () => {
    const result = await refresh(yahooOnly, us('ZZZ'))
    expect(priceOf(result, 'ZZZ')).toMatchObject({ price: 0, noPrice: true })
    expect(askedEodhd()).toEqual([])
  })

  it('with Yahoo off, asks EODHD alone', async () => {
    const result = await refresh({ ...bothOn, exchangeRateProvider: { id: 'yahoo', enabled: false } }, us('AAA'))
    expect(priceOf(result, 'AAA')).toMatchObject({ price: 21 })
    expect(asked().some((u) => u.startsWith('/api/yahoo/'))).toBe(false)
  })
})
