import { stockKey, toEODHDTicker } from './tickerUtils'
import { holdingPriceCurrency, priceToPLN, rateCurrency } from '@/domain/priceCurrency'
import type { NormalizedTicker, PriceProvider, PriceResult } from './types'
import { assertProviderOn, type ProviderSettings } from '@/services/providers'

// ─────────────────────────────────────────
// EODHD API base URL
//
// In development, requests are proxied through Vite (/api/eodhd → https://eodhd.com/api)
// to avoid the browser CORS restriction (EODHD does not return Access-Control-Allow-Origin).
// In production you would similarly need a server-side proxy or serverless function.
// ─────────────────────────────────────────

const EODHD_BASE = '/api/eodhd'

/**
 * The URL of an EODHD request: `/api/eodhd/<endpoint>/<ticker>?<params>`. The
 * ticker is encoded as one path segment and every query value is encoded, so a
 * `&`, `#`, `/`, `?` or space in a ticker or key can't break the request or
 * change what it asks for (#112). Params keep the order given.
 */
export function eodhdUrl(endpoint: 'real-time' | 'eod' | 'div' | 'splits', ticker: string, params: Record<string, string>): string {
  return `${EODHD_BASE}/${endpoint}/${encodeURIComponent(ticker)}?${new URLSearchParams(params)}`
}

/**
 * Whether EODHD answered that it has nothing for a ticker, rather than
 * refusing or failing for now. Refusals pass: 402 is the daily limit (reset at
 * midnight GMT; a refused request doesn't count towards it), 429 too many a
 * minute, 401 a wrong key, 5xx trouble on its side.
 */
export function eodhdHasNone(status: number): boolean {
  return status === 403 || status === 404 || status === 422
}

// ─────────────────────────────────────────
// EODHD API response shapes
// ─────────────────────────────────────────

type EODHDQuote = {
  code: string
  close: number
  previousClose: number
  open: number
  high: number
  low: number
  volume: number
  timestamp: number
}

// ─────────────────────────────────────────
// EODHD Provider
// ─────────────────────────────────────────

export const eodhdProvider: PriceProvider = {
  id: 'eodhd',
  name: 'EODHD',
  supported: {
    polishStocks: true,
    exchangeRates: true,
    crypto: false,   // EODHD crypto endpoint requires a paid plan; handled via Yahoo Finance
  },

  async fetchExchangeRate(from: string, to: string, settings: ProviderSettings): Promise<number> {
    assertProviderOn(settings, 'eodhd')
    const apiKey = settings.priceProvider.apiKey
    const pair = `${from}${to}.FOREX`
    const url = eodhdUrl('real-time', pair, { api_token: apiKey, fmt: 'json' })
    const res = await fetch(url)
    if (!res.ok) throw new Error(`EODHD exchange rate fetch failed: ${res.status}`)
    const data = await res.json() as EODHDQuote
    const rate = data.close ?? data.previousClose
    if (!rate || isNaN(rate)) throw new Error(`EODHD returned invalid rate for ${pair}`)
    return rate
  },

  async fetchPrices(tickers: NormalizedTicker[], settings: ProviderSettings): Promise<PriceResult[]> {
    assertProviderOn(settings, 'eodhd')
    const apiKey = settings.priceProvider.apiKey
    const now = new Date().toISOString()

    // Each ticker converts from its own price currency (GBX at the GBP rate ÷ 100),
    // falling back to its market's default when the holding doesn't know it.
    const currencyOf = (t: NormalizedTicker) => holdingPriceCurrency(t)

    // Fetch each rate the tickers need, once (USD/PLN, EUR/PLN, GBP/PLN, …).
    const needed = [...new Set(tickers.map((t) => rateCurrency(currencyOf(t))).filter((c) => c !== 'PLN'))]
    const rates = new Map<string, number>([['PLN', 1]])
    const rateErrors = new Map<string, string>()
    for (const currency of needed) {
      try {
        rates.set(currency, await eodhdProvider.fetchExchangeRate!(currency, 'PLN', settings))
      } catch (err) {
        console.error(`[EODHD] Failed to fetch ${currency}/PLN rate:`, err)
        rateErrors.set(currency, `Failed to fetch ${currency}/PLN exchange rate`)
      }
    }

    // One request per stock, however many holdings have it (#183).
    type Quote = { rawPrice: number } | { error: string; noPrice?: boolean }
    const quotes = new Map<string, Promise<Quote>>()
    const quoteFor = (t: NormalizedTicker): Promise<Quote> => {
      const key = stockKey(t.ticker, t.exchange)
      const quote = quotes.get(key) ?? fetchQuote(t)
      quotes.set(key, quote)
      return quote
    }
    const fetchQuote = async (t: NormalizedTicker): Promise<Quote> => {
      const url = eodhdUrl('real-time', toEODHDTicker(t.ticker, t.exchange), { api_token: apiKey, fmt: 'json' })
      try {
        const res = await fetch(url)
        if (!res.ok) return { error: `HTTP ${res.status}`, noPrice: eodhdHasNone(res.status) }
        const data = await res.json() as EODHDQuote
        const rawPrice = data.close ?? data.previousClose
        if (!rawPrice || isNaN(rawPrice)) return { error: 'No price returned', noPrice: true }
        return { rawPrice }
      } catch (err) {
        return { error: err instanceof Error ? err.message : 'Unknown error' }
      }
    }

    return Promise.all(
      tickers.map(async (t): Promise<PriceResult> => {
        const currency = currencyOf(t)
        const result = { holdingId: t.holdingId, currency, fetchedAt: now }
        const rateError = rateErrors.get(rateCurrency(currency))
        // No rate, no price: a price converted with another currency's rate would be wrong.
        if (rateError) return { ...result, price: 0, error: rateError }
        const quote = await quoteFor(t)
        if ('error' in quote) return { ...result, price: 0, ...quote }
        return { ...result, price: priceToPLN(quote.rawPrice, currency, rates.get(rateCurrency(currency))!) }
      })
    )
  },
}
