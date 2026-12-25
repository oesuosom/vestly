import type { Account, Settings } from '@/types'
import { isPricedExchange } from '@/domain/exchanges'
import { knownPriceCurrency } from '@/domain/priceCurrency'
import { pricedAs, priceBasis, type PriceUpdate } from '@/domain/priceUpdates'
import { eodhdProvider } from './eodhd'
import { yahooProvider } from './yahooPrices'
import { fetchCoinGeckoSpotPrices, getCoinGeckoId } from './coinGecko'
import type { NormalizedTicker, PriceCache, PriceCacheEntry, PriceMiss, PriceProvider, PriceResult } from './types'
import { describeOff, isProviderOn, type ProviderId, type ProviderSettings } from '@/services/providers'

// ─────────────────────────────────────────
// CoinGecko spot-price fetcher (all crypto / exchange === 'CC')
// Free, no API key, returns PLN natively — no rate-limit issues.
// ─────────────────────────────────────────

async function fetchCryptoPrices(tickers: NormalizedTicker[], settings: ProviderSettings): Promise<PriceResult[]> {
  if (tickers.length === 0) return []
  const now = new Date().toISOString()

  const unknown = tickers.filter((t) => !getCoinGeckoId(t.ticker))
  const known   = tickers.filter((t) =>  getCoinGeckoId(t.ticker) !== null)

  const unknownResults: PriceResult[] = unknown.map((t) => ({
    holdingId: t.holdingId, price: 0, currency: 'PLN', fetchedAt: now,
    error: `Unknown crypto ticker: ${t.ticker} — add it to the CoinGecko ID map`,
    noPrice: true,
  }))

  if (known.length === 0) return unknownResults

  try {
    const priceMap = await fetchCoinGeckoSpotPrices(known.map((t) => t.ticker), settings)
    const knownResults: PriceResult[] = known.map((t) => {
      const base = t.ticker.toUpperCase().replace(/-USD$/, '')
      const price = priceMap.get(base)
      return {
        holdingId: t.holdingId,
        price: price ?? 0,
        currency: 'PLN',
        fetchedAt: now,
        error: price == null ? `CoinGecko returned no price for ${t.ticker}` : undefined,
        noPrice: price == null,
      }
    })
    return [...knownResults, ...unknownResults]
  } catch (err) {
    return tickers.map((t) => ({
      holdingId: t.holdingId, price: 0, currency: 'PLN', fetchedAt: now,
      error: err instanceof Error ? err.message : 'CoinGecko fetch failed',
    }))
  }
}

// ─────────────────────────────────────────
// Provider registry
// ─────────────────────────────────────────

const PROVIDERS: Record<string, PriceProvider> = {
  eodhd: eodhdProvider,
}

/**
 * Stocks and ETFs: Yahoo first, since it's free and has no daily limit, then
 * EODHD for each one Yahoo couldn't price (its free plan has 20 requests a
 * day). Either alone when only it is on. A price is missing for good
 * (`noPrice`) only when every provider asked has none.
 */
async function fetchStockPrices(
  tickers: NormalizedTicker[],
  settings: ProviderSettings,
  eodhd: PriceProvider | undefined,
): Promise<PriceResult[]> {
  if (tickers.length === 0) return []
  const yahooOn = isProviderOn(settings, 'yahoo')
  const eodhdOn = eodhd !== undefined && isProviderOn(settings, 'eodhd')
  if (!yahooOn) return eodhdOn ? eodhd.fetchPrices(tickers, settings) : []

  const fromYahoo = await yahooProvider.fetchPrices(tickers, settings)
  const missing = fromYahoo.filter((r) => r.error)
  if (!eodhdOn || missing.length === 0) return fromYahoo

  const missingIds = new Set(missing.map((r) => r.holdingId))
  const fromEodhd = new Map((await eodhd.fetchPrices(tickers.filter((t) => missingIds.has(t.holdingId)), settings))
    .map((r) => [r.holdingId, r]))
  return fromYahoo.map((yahoo) => {
    const other = yahoo.error ? fromEodhd.get(yahoo.holdingId) : undefined
    if (!other) return yahoo
    if (!other.error) return other
    return {
      ...other,
      error: `Yahoo Finance: ${yahoo.error}; EODHD: ${other.error}`,
      noPrice: yahoo.noPrice === true && other.noPrice === true,
    }
  })
}

// ─────────────────────────────────────────
// Cache helpers
// ─────────────────────────────────────────

// Bump this version whenever a breaking change is made to exchange-code mapping
// or currency-conversion logic so old cached prices are automatically discarded.
// v1 → v2: fixed UK→LSE exchange code; added per-exchange EUR/PLN conversion.
// v2 → v3: each holding converts from its own price currency (GBP, GBX, …); XTB's
// "DE" became XETRA and Amsterdam was added, so prices cached under v2 may be wrong.
const CACHE_KEY = 'ft_price_cache_v3'
const CACHE_MAX_AGE_MS = 23 * 60 * 60 * 1000  // 23 hours
/** How long to leave a price alone after a refused or failed request, as the split lookup does. */
const RETRY_AFTER_MS = 60 * 60 * 1000

function readCache(): PriceCache | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    if (!raw) return null
    const cache = JSON.parse(raw) as PriceCache | null
    return Array.isArray(cache?.entries) ? cache : null
  } catch {
    return null
  }
}

/** Save the cache. Best-effort: without it, the prices are fetched again next time. */
function writeCache(cache: PriceCache): void {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(cache))
  } catch {
    // Storage full or unavailable.
  }
}

const isFresh = (entry: PriceCacheEntry, now: number) => now - Date.parse(entry.fetchedAt) < CACHE_MAX_AGE_MS
const isWaiting = (miss: PriceMiss, now: number) => now < Date.parse(miss.retryAt)

/**
 * Add what was just fetched to what's saved, holding by holding (#184): a
 * refresh of one holding or account leaves the others' times alone, and a
 * price that couldn't be fetched is saved as missing, not as up to date,
 * unless a recent one is saved already. Read again here, not before the
 * request, so two refreshes at once both count.
 */
function saveResults(results: PriceResult[], pricedAsById: Map<string, string>): void {
  const now = Date.now()
  const saved = readCache()
  const entries = new Map((saved?.entries ?? []).filter((e) => isFresh(e, now)).map((e) => [e.holdingId, e]))
  const misses = new Map((saved?.misses ?? []).filter((m) => isWaiting(m, now)).map((m) => [m.holdingId, m]))
  for (const { holdingId, price, currency, fetchedAt, error, noPrice } of results) {
    const pricedAs = pricedAsById.get(holdingId) ?? ''
    misses.delete(holdingId)
    if (!error) {
      entries.set(holdingId, { holdingId, price, currency, fetchedAt, pricedAs })
    } else if (entries.get(holdingId)?.pricedAs !== pricedAs) {
      entries.delete(holdingId)
      const wait = noPrice ? CACHE_MAX_AGE_MS : RETRY_AFTER_MS
      misses.set(holdingId, { holdingId, pricedAs, retryAt: new Date(now + wait).toISOString() })
    }
  }
  writeCache({ entries: [...entries.values()], misses: [...misses.values()] })
}

/** Ask again for prices that couldn't be fetched, without the wait: for when a key was changed. */
export function forgetPriceMisses(): void {
  const saved = readCache()
  if (saved?.misses?.length) writeCache({ entries: saved.entries })
}

// ─────────────────────────────────────────
// Fetch result type
// ─────────────────────────────────────────

export type FetchAllPricesResult = {
  results: PriceResult[]
  warnings: string[]
  /** Nothing was asked for: every price is saved and recent, or waiting to be tried again. */
  fromCache: boolean
  /**
   * The new prices, for `applyPriceUpdates` (`domain/priceUpdates`). Undefined when results came from
   * cache. Nothing is saved here: the request takes time, and the accounts it
   * was handed may have changed by the time it returns.
   */
  updates?: PriceUpdate[]
}

// ─────────────────────────────────────────
// Main orchestrator
// ─────────────────────────────────────────

/**
 * Fetch prices for all eligible holdings across all accounts.
 *
 * Eligible: a ticker, on a market we know or for crypto, and not synthetic.
 *
 * On success: returns the new prices as `updates`, for the caller to apply to
 * the current accounts with `applyPriceUpdates`.
 *
 * Unless `forceRefresh` is set, only holdings whose price is missing or older
 * than 23 hours are asked for. One that couldn't be fetched waits an hour, or
 * 23 when the provider has no price for it (#184).
 */
export async function fetchAllPrices(
  accounts: Account[],
  settings: Settings,
  options: { forceRefresh?: boolean } = {}
): Promise<FetchAllPricesResult> {
  const warnings: string[] = []

  // Resolve active provider. Keyed by string, not PriceProviderId, so a corrupted
  // or out-of-date localStorage value falls through to the warning below.
  const providerId: string = settings.priceProvider?.id ?? 'eodhd'
  const provider = PROVIDERS[providerId]
  if (!provider) {
    return {
      results: [],
      warnings: [`Unknown price provider: "${providerId}"`],
      fromCache: false,
    }
  }

  // Build list of eligible tickers
  const tickers: NormalizedTicker[] = []
  const basisByHolding = new Map<string, string>()
  const pricedAsById = new Map<string, string>()
  for (const account of accounts) {
    for (const holding of account.holdings) {
      if (holding.isSynthetic) continue
      // Crypto is a coin whatever its exchange says: the holding form can't set 'CC'.
      const exchange = holding.category === 'crypto' ? 'CC' : holding.exchange
      if (!holding.ticker || !isPricedExchange(exchange)) continue
      const currency = knownPriceCurrency(holding)
      basisByHolding.set(holding.id, priceBasis(holding))
      pricedAsById.set(holding.id, pricedAs(holding))
      tickers.push({
        holdingId: holding.id,
        ticker: holding.ticker,
        exchange,
        ...(currency && { currency }),
      })
    }
  }

  if (tickers.length === 0) {
    return {
      results: [],
      warnings: ['No holdings with ticker and exchange set. Add exchange info to holdings to enable price fetching.'],
      fromCache: false,
    }
  }

  // Warn if provider doesn't support Polish stocks but user has Polish holdings
  const polishTickers = tickers.filter((t) => t.exchange === 'PL')
  if (polishTickers.length > 0 && !provider.supported.polishStocks) {
    warnings.push(
      `Provider "${provider.name}" does not support Polish stocks. ` +
      `${polishTickers.length} holding(s) on Warsaw Stock Exchange will be skipped.`
    )
  }

  // Separate crypto (CC) tickers — Yahoo and EODHD aren't asked for them; they
  // go to CoinGecko (see fetchCryptoPrices above), which returns PLN directly.
  // A provider that's switched off is skipped: its holdings keep their price,
  // and are asked for as soon as it's switched on.
  const stocksOn = isProviderOn(settings, 'yahoo') || isProviderOn(settings, 'eodhd')
  const coinGeckoOn = isProviderOn(settings, 'coingecko')
  let cryptoTickers = coinGeckoOn ? tickers.filter((t) => t.exchange === 'CC') : []
  let nonCryptoTickers = stocksOn ? tickers.filter((t) => t.exchange !== 'CC') : []

  // Unless forced, leave out what's saved and recent, or waiting to be tried again.
  if (!options.forceRefresh && cryptoTickers.length + nonCryptoTickers.length > 0) {
    const cache = readCache()
    const now = Date.now()
    const isFor = (saved: { holdingId: string; pricedAs?: string }) => pricedAsById.get(saved.holdingId) === saved.pricedAs
    const saved = (cache?.entries ?? []).filter((e) => isFor(e) && isFresh(e, now))
    const settled = new Set([
      ...saved,
      ...(cache?.misses ?? []).filter((m) => isFor(m) && isWaiting(m, now)),
    ].map((x) => x.holdingId))
    cryptoTickers = cryptoTickers.filter((t) => !settled.has(t.holdingId))
    nonCryptoTickers = nonCryptoTickers.filter((t) => !settled.has(t.holdingId))
    if (cryptoTickers.length + nonCryptoTickers.length === 0) {
      return {
        results: saved.map(({ holdingId, price, currency, fetchedAt }) => ({ holdingId, price, currency, fetchedAt })),
        warnings,
        fromCache: true,
      }
    }
  }

  // Filter non-crypto tickers by what provider supports (e.g. Polish stocks)
  const supportedTickers = provider.supported.polishStocks
    ? nonCryptoTickers
    : nonCryptoTickers.filter((t) => t.exchange !== 'PL')

  // Stocks (Yahoo, then EODHD) and crypto (CoinGecko) in parallel
  const [stockResults, cryptoResults] = await Promise.all([
    fetchStockPrices(supportedTickers, settings, provider),
    fetchCryptoPrices(cryptoTickers, settings),
  ])

  const results = [...stockResults, ...cryptoResults]

  if (results.length === 0) {
    const off: ProviderId[] = []
    if (!stocksOn && tickers.some((t) => t.exchange !== 'CC')) off.push('yahoo', 'eodhd')
    if (!coinGeckoOn && tickers.some((t) => t.exchange === 'CC')) off.push('coingecko')
    return {
      results: [],
      warnings: [
        ...warnings,
        off.length > 0
          ? `${describeOff(off)}, so no prices were updated. Switch ${off.length > 1 ? 'them' : 'it'} on in Settings › Market Data.`
          : 'No supported holdings for this provider after filtering.',
      ],
      fromCache: false,
    }
  }

  const updates: PriceUpdate[] = results
    .filter((r) => !r.error)
    .flatMap((r) => {
      const basis = basisByHolding.get(r.holdingId)
      return basis === undefined ? [] : [{ holdingId: r.holdingId, price: r.price, basis }]
    })

  saveResults(results, pricedAsById)

  return {
    results,
    warnings,
    fromCache: false,
    updates,
  }
}
