import type { Holding } from '@/types'
import type { DividendCacheEntry } from '@/storage/portfolioStore'
import { getNoDivCache, saveNoDivCache } from '@/storage/portfolioStore'
import { stockKey, toEODHDTicker } from './tickerUtils'
import { eodhdHasNone, eodhdProvider, eodhdUrl } from './eodhd'
import { currencyCode, holdingPriceCurrency, priceToPLN, rateCurrency } from '@/domain/priceCurrency'
import { isProviderOn, type ProviderSettings } from '@/services/providers'

const NO_DIV_TTL_MS = 7 * 24 * 60 * 60 * 1000

type EODHDDividend = {
  ex_date: string
  value: number
  currency: string
}

/**
 * The currency a dividend is paid in: what EODHD says (pence as GBX), else
 * the holding's own price currency (#109).
 */
export function dividendCurrency(reported: string | null | undefined, holding: Holding): string {
  return currencyCode(reported) ?? holdingPriceCurrency(holding)
}

export type UpcomingDividends = {
  dividends: DividendCacheEntry[]
  /**
   * A request (a stock's dividends, or a rate to convert one) was refused or
   * failed, so some may be missing: not the same as none coming up (#184).
   */
  incomplete: boolean
}

/**
 * Upcoming dividends from EODHD. Empty, with no request, while EODHD is off.
 * A stock held in several accounts is asked for and listed once, with the
 * amount for all its shares (#183).
 */
export async function fetchUpcomingDividends(
  holdings: Holding[],
  settings: ProviderSettings,
): Promise<UpcomingDividends> {
  const none: UpcomingDividends = { dividends: [], incomplete: false }
  if (!isProviderOn(settings, 'eodhd')) return none
  const eodhdApiKey = settings.priceProvider.apiKey

  const eligible = holdings.filter(
    (h) => h.ticker && !h.isSynthetic && h.category !== 'crypto' && h.exchange !== 'CC'
  )
  if (eligible.length === 0) return none

  const today = new Date()
  const from = today.toISOString().slice(0, 10)
  const to = new Date(today.getTime() + 45 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
  const cutoff = new Date(today.getTime() + 30 * 24 * 60 * 60 * 1000)

  // Skip tickers that returned 404 recently (no dividend data in EODHD)
  const noDivCache = getNoDivCache()
  const now = Date.now()
  const stocks = new Map<string, { holding: Holding; quantity: number }>()
  for (const h of eligible) {
    const exchange = h.exchange ?? 'US'
    const cachedAt = noDivCache.tickers[toEODHDTicker(h.ticker!, exchange)]
    if (cachedAt && now - new Date(cachedAt).getTime() < NO_DIV_TTL_MS) continue
    const key = stockKey(h.ticker!, exchange)
    const stock = stocks.get(key)
    stocks.set(key, { holding: stock?.holding ?? h, quantity: (stock?.quantity ?? 0) + h.quantity })
  }
  const toFetch = [...stocks.values()]

  if (toFetch.length === 0) return none

  // Each currency's PLN rate, fetched once when a dividend needs it. A rate
  // that can't be fetched is none: that dividend is left out, not guessed.
  const rates = new Map<string, Promise<number | undefined>>([['PLN', Promise.resolve(1)]])
  const rateFor = (currency: string): Promise<number | undefined> => {
    const code = rateCurrency(currency)
    let rate = rates.get(code)
    if (!rate) {
      rate = eodhdProvider.fetchExchangeRate!(code, 'PLN', settings).catch(() => undefined)
      rates.set(code, rate)
    }
    return rate
  }

  type FetchResult = { eodhdTicker: string; entry: DividendCacheEntry | null; is404: boolean; failed?: boolean }

  const results = await Promise.allSettled(
    toFetch.map(async ({ holding: h, quantity }): Promise<FetchResult> => {
      const eodhdTicker = toEODHDTicker(h.ticker!, h.exchange ?? 'US')
      const url = eodhdUrl('div', eodhdTicker, { api_token: eodhdApiKey, from, to, fmt: 'json' })
      const res = await fetch(url)
      if (!res.ok) return { eodhdTicker, entry: null, is404: res.status === 404, failed: !eodhdHasNone(res.status) }
      const data = (await res.json()) as EODHDDividend[]
      if (!Array.isArray(data) || data.length === 0) return { eodhdTicker, entry: null, is404: false }

      const next = data.find((d) => {
        const exDate = new Date(d.ex_date)
        return exDate >= today && exDate <= cutoff
      })
      if (!next) return { eodhdTicker, entry: null, is404: false }

      const currency = dividendCurrency(next.currency, h)
      const rate = await rateFor(currency)
      if (rate === undefined) return { eodhdTicker, entry: null, is404: false, failed: true }
      const valueInPln = priceToPLN(next.value, currency, rate)
      const exDate = new Date(next.ex_date)
      const daysUntil = Math.round((exDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24))

      return {
        eodhdTicker,
        entry: {
          ticker: h.ticker!,
          name: h.name,
          exDividendDate: next.ex_date,
          daysUntil,
          estimatedPLN: Math.round(valueInPln * quantity * 100) / 100,
        },
        is404: false,
      }
    })
  )

  // Cache tickers that returned 404 to avoid re-fetching for 7 days
  const updatedTickers = { ...noDivCache.tickers }
  let noDivChanged = false
  for (const r of results) {
    if (r.status === 'fulfilled' && r.value.is404) {
      updatedTickers[r.value.eodhdTicker] = new Date().toISOString()
      noDivChanged = true
    }
  }
  if (noDivChanged) saveNoDivCache({ tickers: updatedTickers })

  const incomplete = results.some((r) => r.status === 'rejected' || r.value.failed)
  const dividends = results
    .filter(
      (r): r is PromiseFulfilledResult<FetchResult> =>
        r.status === 'fulfilled' && r.value.entry !== null
    )
    .map((r) => r.value.entry!)
    .sort((a, b) => a.daysUntil - b.daysUntil)
    .slice(0, 5)
  return { dividends, incomplete }
}
