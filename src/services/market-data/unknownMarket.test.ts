// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Holding, type Settings } from '@/types'
import { makeAccount, makeHolding } from '@/test/builders'
import { canFetchHistory, needsFetchedHistory } from '@/domain/historyCoverage'
import { fetchAllPrices } from './priceFetcher'
import { stocksToLookUp } from './splitLookup'
import { buildHistoricalPricesCache } from './yahooHistorical'

// A ticker on a market Vestly doesn't know must not be asked for: without the
// market it is another company's ticker. Crypto added by hand is a coin, not
// the US fund with the same ticker. Made-up prices.

const settings: Settings = {
  ...DEFAULT_SETTINGS,
  priceProvider: { id: 'eodhd', apiKey: 'fake-eodhd', enabled: true },
  exchangeRateProvider: { id: 'yahoo', enabled: true },
  coinGeckoEnabled: true,
}

let asked: string[]
beforeEach(() => {
  localStorage.clear()
  asked = []
  vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
    const url = String(input)
    asked.push(url)
    if (url.includes('/simple/price')) return Response.json({ bitcoin: { pln: 350_000 } })
    if (url.includes('/market_chart')) return Response.json({ prices: [[Date.now(), 350_000]] })
    return Response.json({ chart: { result: [{ meta: { currency: 'USD', regularMarketPrice: 60 }, timestamp: [], indicators: { quote: [{ close: [] }] } }] } })
  }))
})
afterEach(() => vi.unstubAllGlobals())

const refresh = (holding: Holding) => fetchAllPrices([makeAccount({ holdings: [holding] })], settings, { forceRefresh: true })

describe.each(['FR', 'Other'])('a stock on the market "%s"', (exchange) => {
  const holding = makeHolding({ ticker: 'MC', exchange, category: 'stock', currentPrice: 2550 })

  it('keeps its price: no provider is asked', async () => {
    expect((await refresh(holding)).updates).toBeUndefined()
    expect(asked).toEqual([])
  })

  it('has no history or splits fetched, and counts in the chart like one without a ticker', async () => {
    const cache = await buildHistoricalPricesCache([makeAccount({ holdings: [holding] })], settings)
    expect(cache.histories[0].prices.length).toBeGreaterThan(0)
    expect(stocksToLookUp([makeAccount({ holdings: [holding] })], [], null, {})).toEqual([])
    expect(asked).toEqual([])
    expect(needsFetchedHistory(holding)).toBe(false)
    expect(canFetchHistory(holding, settings)).toBe(true)
  })
})

describe.each([undefined, 'Other', 'US', 'CC'])('Bitcoin with the exchange %s', (exchange) => {
  it('gets its price from CoinGecko', async () => {
    const holding = makeHolding({ ticker: 'BTC', exchange, category: 'crypto', currentPrice: 1 })
    expect((await refresh(holding)).updates?.map((u) => u.price)).toEqual([350_000])
    expect(asked).toHaveLength(1)
    expect(asked[0]).toContain('coingecko')
  })
})
