import { stockKey, toYahooTicker } from './tickerUtils'
import { currencyFromYahoo, holdingPriceCurrency, priceToPLN, rateCurrency } from '@/domain/priceCurrency'
import type { NormalizedTicker, PriceProvider, PriceResult } from './types'
import { assertProviderOn, type ProviderSettings } from '@/services/providers'

// ─────────────────────────────────────────
// Yahoo Finance current prices
//
// The latest price of a stock and of each exchange rate, from the chart
// endpoint's `meta` (`regularMarketPrice`), through the dev proxy, which
// connects like Chrome (vite.config.ts). Free and without a daily limit, so it
// comes before EODHD, whose free plan has 20 requests a day (priceFetcher.ts).
// ─────────────────────────────────────────

const YAHOO_BASE = '/api/yahoo'

/** Between two requests, so a refresh of many stocks doesn't arrive at once. */
const SPACING_MS = 250

type YahooChartMeta = {
  /** "USD", "EUR", "GBp" for pence, … */
  currency?: string | null
  regularMarketPrice?: number | null
  chartPreviousClose?: number | null
}

type YahooChartResponse = {
  chart?: { result?: { meta?: YahooChartMeta }[] | null }
}

type Quote =
  | { price: number; reportedCurrency?: string }
  | { error: string; noPrice?: boolean }

/** A symbol's latest price and the currency Yahoo reports for it. */
async function fetchQuote(symbol: string): Promise<Quote> {
  try {
    const res = await fetch(`${YAHOO_BASE}/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=5d`)
    // 404: Yahoo doesn't have it. 429: Yahoo refused (#126), worth trying again later.
    if (res.status === 404) return { error: 'Yahoo has no price for it', noPrice: true }
    if (!res.ok) return { error: `Yahoo: HTTP ${res.status}` }
    const meta = ((await res.json()) as YahooChartResponse).chart?.result?.[0]?.meta
    const price = meta?.regularMarketPrice ?? meta?.chartPreviousClose
    if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) return { error: 'Yahoo returned no price', noPrice: true }
    const reportedCurrency = currencyFromYahoo(meta?.currency)
    return { price, ...(reportedCurrency && { reportedCurrency }) }
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Yahoo request failed' }
  }
}

const pause = () => new Promise((r) => setTimeout(r, SPACING_MS))

export const yahooProvider: PriceProvider = {
  id: 'yahoo',
  name: 'Yahoo Finance',
  supported: {
    polishStocks: true,
    exchangeRates: true,
    crypto: false,
  },

  /** `from` in `to`, e.g. USD → PLN from `USDPLN=X`. Throws when Yahoo has no rate. */
  async fetchExchangeRate(from: string, to: string, settings: ProviderSettings): Promise<number> {
    assertProviderOn(settings, 'yahoo')
    const quote = await fetchQuote(`${from}${to}=X`)
    if ('error' in quote) throw new Error(`Yahoo ${from}/${to} rate: ${quote.error}`)
    return quote.price
  },

  async fetchPrices(tickers: NormalizedTicker[], settings: ProviderSettings): Promise<PriceResult[]> {
    assertProviderOn(settings, 'yahoo')
    const now = new Date().toISOString()

    // One request per stock, however many holdings have it (#183), one at a time.
    const quotes = new Map<string, Quote>()
    for (const t of tickers) {
      const key = stockKey(t.ticker, t.exchange)
      if (quotes.has(key)) continue
      if (quotes.size > 0) await pause()
      quotes.set(key, await fetchQuote(toYahooTicker(t.ticker, t.exchange)))
    }
    const quoteOf = (t: NormalizedTicker) => quotes.get(stockKey(t.ticker, t.exchange))!

    // The holding's own currency, else what Yahoo reports, else the market's
    // default: the same order as the price history (yahooHistorical.ts).
    const currencyOf = (t: NormalizedTicker) => {
      const quote = quoteOf(t)
      return t.currency ?? ('price' in quote ? quote.reportedCurrency : undefined) ?? holdingPriceCurrency(t)
    }

    // Each rate the prices need, once (USD/PLN, GBP/PLN for pence, …).
    const needed = new Set(tickers.filter((t) => 'price' in quoteOf(t)).map((t) => rateCurrency(currencyOf(t))))
    needed.delete('PLN')
    const rates = new Map<string, number>([['PLN', 1]])
    for (const currency of needed) {
      await pause()
      try {
        rates.set(currency, await yahooProvider.fetchExchangeRate!(currency, 'PLN', settings))
      } catch (err) {
        console.error(`[Yahoo] Failed to fetch ${currency}/PLN rate:`, err)
      }
    }

    return tickers.map((t): PriceResult => {
      const currency = currencyOf(t)
      const result = { holdingId: t.holdingId, currency, fetchedAt: now }
      const quote = quoteOf(t)
      if ('error' in quote) return { ...result, price: 0, ...quote }
      const rate = rates.get(rateCurrency(currency))
      // No rate, no price: a price converted with another currency's rate would be wrong.
      if (rate === undefined) return { ...result, price: 0, error: `Failed to fetch ${rateCurrency(currency)}/PLN exchange rate` }
      return { ...result, price: priceToPLN(quote.price, currency, rate) }
    })
  },
}
