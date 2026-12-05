import { addDays, differenceInDays, format, parseISO } from 'date-fns'
import type { Account, Holding, HistoricalPricesCache, HoldingPriceHistory, HoldingPricePoint } from '@/types'
import { toEODHDTicker, toYahooTicker } from './tickerUtils'
import { currencyFromYahoo, holdingPriceCurrency, knownPriceCurrency, priceToPLN, rateCurrency, rescaleFactor } from '@/domain/priceCurrency'
import { getNBPRateRange } from '@/services/nbp'
import { fetchCoinGeckoHistory, getCoinGeckoId } from './coinGecko'
import { assertProviderOn, isProviderOn, type ProviderSettings } from '@/services/providers'
import { canFetchHistory } from '@/domain/historyCoverage'
import { todayISO } from '@/utils/today'

const EODHD_BASE = '/api/eodhd'

// Rotate between query1 and query2 on 429 — they share backends but separate rate-limit buckets.
const YAHOO_BASES = ['/api/yahoo', '/api/yahoo2']

// ─────────────────────────────────────────
// Yahoo v8/finance/chart historical response
// ─────────────────────────────────────────

type YahooHistoricalResponse = {
  chart: {
    result: {
      /** The listing's currency: "USD", "EUR", "GBP", "GBp" for pence, … */
      meta: { currency?: string | null }
      timestamp: number[]
      indicators: { quote: [{ close: (number | null)[] }] }
    }[] | null
    error: { code: string; description: string } | null
  }
}

// ─────────────────────────────────────────
// NBP rate lookup helper
// ─────────────────────────────────────────

/**
 * How far back a day may borrow NBP's rate. NBP publishes none on weekends
 * and Polish holidays, so a trading day abroad can need the rate from a few
 * days before; anything older is no rate at all.
 */
export const MAX_RATE_AGE_DAYS = 14

/** `yyyy-MM-dd` `days` days before `date`. */
function daysBefore(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - days)
  return d.toISOString().slice(0, 10)
}

/**
 * Each point's PLN price at NBP's latest rate on or before its day, no older
 * than {@link MAX_RATE_AGE_DAYS}. A point with no such rate is left out, never
 * converted at a made-up one (#109). `points` are sorted by date.
 */
export function convertAtNbpRates(
  points: { date: string; priceNative: number }[],
  currency: string,
  rates: Map<string, number>,
): HoldingPricePoint[] {
  const rateDays = [...rates.keys()].sort()
  const converted: HoldingPricePoint[] = []
  let next = 0
  let latest: string | undefined
  for (const p of points) {
    while (next < rateDays.length && rateDays[next] <= p.date) latest = rateDays[next++]
    if (latest === undefined || latest < daysBefore(p.date, MAX_RATE_AGE_DAYS)) continue
    converted.push({ date: p.date, pricePLN: priceToPLN(p.priceNative, currency, rates.get(latest)!) })
  }
  return converted
}

// ─────────────────────────────────────────
// Ticker-based: fetch from Yahoo Finance
// ─────────────────────────────────────────

/** A fetched series, and the currency it was converted from. */
type FetchedSeries = {
  prices: HoldingPricePoint[]
  currency: string
  /** The currency the price data reported, when it did (Yahoo). */
  reportedCurrency?: string
}

/**
 * Native prices in PLN. A PLN series is returned as it is; otherwise NBP's
 * rates for the currency's rate currency (GBP for GBX) over the series' dates,
 * from a little before the first so it has a rate too. Throws when NBP can't
 * be reached, so the series fails as a whole and nothing half-converted is
 * cached; days NBP has no recent rate for are left out.
 */
async function nativeToPLN(
  rawPoints: { date: string; priceNative: number }[],
  currency: string,
  settings: ProviderSettings,
): Promise<HoldingPricePoint[]> {
  if (currency === 'PLN') return rawPoints.map((p) => ({ date: p.date, pricePLN: p.priceNative }))
  const first = rawPoints[0].date
  const last = rawPoints[rawPoints.length - 1].date
  const rates = await getNBPRateRange(rateCurrency(currency), daysBefore(first, MAX_RATE_AGE_DAYS), last, settings)
  return convertAtNbpRates(rawPoints, currency, rates)
}

async function fetchTickerHistory(holding: Holding, settings: ProviderSettings, range = '5y', retries = 1, attempt = 0): Promise<FetchedSeries> {
  assertProviderOn(settings, 'yahoo')
  const base = YAHOO_BASES[attempt % YAHOO_BASES.length]
  const symbol = toYahooTicker(holding.ticker!, holding.exchange!)
  const url = `${base}/v8/finance/chart/${symbol}?interval=1d&range=${range}`

  const res = await fetch(url)

  if (res.status === 429 && retries > 0) {
    await new Promise((r) => setTimeout(r, 3000))
    return fetchTickerHistory(holding, settings, range, retries - 1, attempt + 1)
  }

  if (!res.ok) throw new Error(`Yahoo historical: HTTP ${res.status} for ${symbol}`)

  const data = (await res.json()) as YahooHistoricalResponse
  const result = data.chart?.result?.[0]
  if (!result) throw new Error(`Yahoo historical: no result for ${symbol}`)

  const timestamps = result.timestamp ?? []
  const closes = result.indicators?.quote?.[0]?.close ?? []

  // Build raw price points in native currency
  type RawPoint = { date: string; priceNative: number }
  const rawPoints: RawPoint[] = []
  for (let i = 0; i < timestamps.length; i++) {
    const close = closes[i]
    if (close === null || close === undefined || isNaN(close)) continue
    const date = new Date(timestamps[i] * 1000).toISOString().slice(0, 10)
    // Only include points on or after the holding's purchase date
    if (date >= holding.purchaseDate) {
      rawPoints.push({ date, priceNative: close })
    }
  }

  // A hand choice, then the statement, then what Yahoo reports, then the market's default.
  const reportedCurrency = currencyFromYahoo(result.meta?.currency)
  const currency = knownPriceCurrency(holding) ?? reportedCurrency ?? holdingPriceCurrency(holding)
  const reported = reportedCurrency ? { reportedCurrency } : {}
  if (rawPoints.length === 0) return { prices: [], currency, ...reported }
  return { prices: await nativeToPLN(rawPoints, currency, settings), currency, ...reported }
}

// ─────────────────────────────────────────
// EODHD historical (primary when an API key is set; Yahoo otherwise)
// ─────────────────────────────────────────

type EODHDBar = { date: string; adjusted_close: number; close: number }

// `from` defaults to the holding's purchase date (full history); pass a later date to fetch
// only the recent tail when extending an already-cached series.
async function fetchEodhdHistory(holding: Holding, settings: ProviderSettings, from = holding.purchaseDate): Promise<FetchedSeries> {
  assertProviderOn(settings, 'eodhd')
  const apiKey = settings.priceProvider.apiKey
  const eodhdTicker = toEODHDTicker(holding.ticker!, holding.exchange!)
  const to = todayISO()
  const url = `${EODHD_BASE}/eod/${eodhdTicker}?api_token=${apiKey}&fmt=json&from=${from}&to=${to}`

  const res = await fetch(url)
  if (!res.ok) throw new Error(`EODHD historical: HTTP ${res.status} for ${eodhdTicker}`)

  // EODHD's bars don't say their currency: the holding's, else the market's default.
  const currency = holdingPriceCurrency(holding)
  const data = await res.json() as EODHDBar[]
  if (!Array.isArray(data) || data.length === 0) return { prices: [], currency }

  const rawPoints = data
    .map((d) => ({ date: d.date, priceNative: d.adjusted_close ?? d.close }))
    .filter((p) => p.priceNative && !isNaN(p.priceNative))

  if (rawPoints.length === 0) return { prices: [], currency }
  return { prices: await nativeToPLN(rawPoints, currency, settings), currency }
}

// ─────────────────────────────────────────
// Non-ticker: linear interpolation (bonds)
// ─────────────────────────────────────────

function interpolateBondHistory(holding: Holding): HoldingPricePoint[] {
  const purchaseDate = parseISO(holding.purchaseDate)
  const today = new Date()
  const totalDays = differenceInDays(today, purchaseDate)

  if (totalDays <= 0) {
    return [{ date: holding.purchaseDate, pricePLN: holding.purchasePrice }]
  }

  const points: HoldingPricePoint[] = []

  // Daily ticks from purchaseDate through today
  let cursor = purchaseDate
  while (cursor <= today) {
    const dateStr = format(cursor, 'yyyy-MM-dd')
    const days = differenceInDays(cursor, purchaseDate)
    const t = Math.max(0, Math.min(1, days / totalDays))
    const price = holding.purchasePrice + (holding.currentPrice - holding.purchasePrice) * t
    points.push({ date: dateStr, pricePLN: price })
    cursor = addDays(cursor, 1)
  }

  return points
}

// ─────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────

/**
 * Merge freshly fetched price points onto an existing series.
 * Points are deduped by date with the fresh value winning on overlap, then
 * sorted ascending. Both inputs come from the *same* provider (Yahoo or
 * CoinGecko) with the same NBP FX logic, so this never mixes price sources.
 */
function mergeHistories(
  existing: HoldingPricePoint[],
  fresh: HoldingPricePoint[],
): HoldingPricePoint[] {
  if (fresh.length === 0) return existing
  const byDate = new Map(existing.map((p) => [p.date, p]))
  for (const p of fresh) byDate.set(p.date, p)
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date))
}

// ─────────────────────────────────────────
// Build full cache for all accounts
// ─────────────────────────────────────────

// Smallest Yahoo `range` that comfortably covers the gap since the last cached point.
// Keeps the daily catch-up cheap (1mo) while still fully backfilling a series that was
// frozen for a long time (e.g. caches left stale by the previous freeze bug).
function rangeForGap(lastDate: string): string {
  const days = differenceInDays(new Date(), parseISO(lastDate))
  if (days <= 25) return '1mo'
  if (days <= 80) return '3mo'
  if (days <= 170) return '6mo'
  if (days <= 350) return '1y'
  return '5y'
}

/**
 * The currency a cached ticker series was converted from. Caches built before
 * it was recorded converted with the market's currency as it was then: PLN for
 * Warsaw, EUR for XETRA, USD for everything else.
 */
export function cachedSeriesCurrency(entry: HoldingPriceHistory | undefined, holding: Holding): string {
  if (entry?.currency) return entry.currency
  return holding.exchange === 'PL' ? 'PLN' : holding.exchange === 'XETRA' ? 'EUR' : 'USD'
}

/**
 * The currency a ticker holding's series should be converted from: the
 * holding's own (chosen, else learned), else what the price data reported
 * for the cached series (it counts until it's saved on the holding), else
 * the market's default.
 */
export function expectedSeriesCurrency(holding: Holding, entry: HoldingPriceHistory | undefined): string {
  return knownPriceCurrency(holding) ?? entry?.reportedCurrency ?? holdingPriceCurrency(holding)
}

/**
 * A cached ticker series converted from another currency than the holding's
 * now (e.g. its price currency was just changed in the holding form), when
 * that can be put right without a request: GBX ↔ GBP only rescales by 100
 * (`rescaleFactor`). Undefined when the series is fine or has to be fetched
 * again.
 */
export function rescaledSeries(holding: Holding, entry: HoldingPriceHistory | undefined): HoldingPriceHistory | undefined {
  if (!entry || entry.prices.length === 0 || holding.category === 'crypto') return undefined
  const from = cachedSeriesCurrency(entry, holding)
  const to = expectedSeriesCurrency(holding, entry)
  if (from === to) return undefined
  const factor = rescaleFactor(from, to)
  if (factor === undefined) return undefined
  return { ...entry, prices: entry.prices.map((p) => ({ ...p, pricePLN: p.pricePLN * factor })), currency: to }
}

/**
 * Whether a cached ticker series was converted from another currency than the
 * holding's now, so the cache has to be built again: rescaled when only the
 * unit differs (GBX ↔ GBP), fetched again otherwise.
 */
export function seriesCurrencyIsStale(holding: Holding, entry: HoldingPriceHistory | undefined): boolean {
  if (!entry || entry.prices.length === 0 || holding.category === 'crypto') return false
  if (!holding.ticker || !holding.exchange) return false
  return cachedSeriesCurrency(entry, holding) !== expectedSeriesCurrency(holding, entry)
}

/** Which history providers are on — stored with the cache so switching one on refetches. */
export function historyProviderSignature(settings: ProviderSettings): string {
  return (['eodhd', 'yahoo', 'nbp', 'coingecko'] as const).filter((id) => isProviderOn(settings, id)).join(',')
}

export async function buildHistoricalPricesCache(
  accounts: Account[],
  settings: ProviderSettings,
  existingCache?: HistoricalPricesCache | null,
): Promise<HistoricalPricesCache> {
  const allHoldings = accounts.flatMap((a) => a.holdings)
  const todayStr = todayISO()

  // Reuse any holding that already has non-empty price history in the existing cache.
  // Empty histories are always re-fetched (e.g. first fetch without a key, now key is set).
  const reuseMap = new Map<string, HoldingPriceHistory>()
  if (existingCache) {
    for (const h of existingCache.histories) {
      reuseMap.set(h.holdingId, h)
    }
  }

  /** A cached entry as it is, prices and currency, for a holding that isn't fetched now. */
  const kept = (holdingId: string): HoldingPriceHistory => {
    const entry = reuseMap.get(holdingId)
    return entry ? { ...entry, holdingId } : { holdingId, prices: [] }
  }

  const histories: HoldingPriceHistory[] = []
  // Tasks needing a network fetch. `existing` empty → full history fetch (new holding
  // or a previous fetch that failed). `existing` non-empty → incremental extend: fetch a
  // short recent range and merge, so the series advances to today instead of freezing at
  // the date it was first fetched.
  const fetchTasks: { holding: Holding; existing: HoldingPricePoint[]; existingCurrency?: string }[] = []
  for (const holding of allHoldings) {
    const hasTicker = !!(holding.ticker && holding.exchange)
    const isCrypto = holding.category === 'crypto'

    if (!hasTicker && !isCrypto) {
      // Bonds / manually-entered / synthetic holdings — linear interpolation, synchronous.
      histories.push({ holdingId: holding.id, prices: interpolateBondHistory(holding) })
      continue
    }

    // A series converted from GBX when the holding is now in GBP (or the other
    // way round) only needs rescaling: no request, so the chart follows a
    // currency change at once, even with its provider off.
    const rescaled = rescaledSeries(holding, reuseMap.get(holding.id))
    if (rescaled) reuseMap.set(holding.id, rescaled)

    const cachedPrices = reuseMap.get(holding.id)?.prices ?? []
    if (!canFetchHistory(holding, settings)) {
      // Its provider is off: no request. Keep what's cached so switching it back
      // on only has to catch up; the chart leaves it out meanwhile.
      histories.push(kept(holding.id))
      continue
    }
    // A series converted from another currency than the holding's is wrong as a
    // whole (e.g. a GBP listing converted at the USD rate): fetch it again in full.
    // The price data's own report counts until it's saved on the holding.
    const cachedEntry = reuseMap.get(holding.id)
    const cachedCurrency = cachedSeriesCurrency(cachedEntry, holding)
    const expectedCurrency = expectedSeriesCurrency(holding, cachedEntry)
    if (cachedPrices.length === 0 || (!isCrypto && cachedCurrency !== expectedCurrency)) {
      // New holding, or a previous fetch that failed / was rate-limited — fetch full history.
      fetchTasks.push({ holding, existing: [] })
      continue
    }

    const lastDate = cachedPrices[cachedPrices.length - 1].date
    if (lastDate >= todayStr) {
      // Series already reaches today — reuse as-is, no network call. (currentPrice is never
      // appended here: it comes from EODHD with a live FX rate and would create a
      // mixed-source spike; the chart shows today separately via liveTotal.)
      histories.push(kept(holding.id))
    } else {
      // Series is behind (cache built on an earlier day) — extend it with the missing days.
      fetchTasks.push({ holding, existing: cachedPrices, existingCurrency: cachedCurrency })
    }
  }

  // Closed holdings are never fetched — they have no price to refresh — but the
  // series cached while they were open is kept, so the chart's history before
  // the close date stays on real prices. Without one the chart interpolates
  // up to the close date (computePortfolioAt).
  for (const holding of accounts.flatMap((a) => a.closedHoldings ?? [])) {
    const cachedPrices = reuseMap.get(holding.id)?.prices ?? []
    if (cachedPrices.length > 0) histories.push(kept(holding.id))
  }

  // Process one at a time with per-provider throttling to stay within rate limits.
  // Demo CoinGecko key: 100 req/min → 750ms between calls keeps us at ~80 req/min.
  // EODHD (keyed): generous limits → light spacing. Yahoo (public): 429s hard → 2.5s spacing.
  const CONCURRENCY = 1
  const YAHOO_DELAY_MS = 2500
  const EODHD_DELAY_MS = 250
  const COINGECKO_DELAY_MS = 750
  let lastYahooFetch = 0
  let lastEodhdFetch = 0
  let lastCoinGeckoFetch = 0

  const throttle = async (last: number, delay: number) => {
    const elapsed = Date.now() - last
    if (last > 0 && elapsed < delay) await new Promise((r) => setTimeout(r, delay - elapsed))
  }

  // Stocks/ETFs: prefer EODHD when a key is set (keyed, reliable, no 429s) and fall back to
  // the public Yahoo endpoint; with no key, Yahoo is the only option. Either way the loser is
  // a fallback, so a single provider failing never blanks the series.
  const eodhdOn = isProviderOn(settings, 'eodhd')
  const yahooOn = isProviderOn(settings, 'yahoo')
  const fetchTicker = async (holding: Holding, range: string, from: string): Promise<FetchedSeries> => {
    const none: FetchedSeries = { prices: [], currency: holdingPriceCurrency(holding) }
    const tryYahoo = async () => {
      await throttle(lastYahooFetch, YAHOO_DELAY_MS)
      lastYahooFetch = Date.now()
      return fetchTickerHistory(holding, settings, range)
    }
    const tryEodhd = async () => {
      await throttle(lastEodhdFetch, EODHD_DELAY_MS)
      lastEodhdFetch = Date.now()
      return fetchEodhdHistory(holding, settings, from)
    }

    if (eodhdOn) {
      try {
        const eodhd = await tryEodhd()
        if (eodhd.prices.length > 0 || !yahooOn) return eodhd
      } catch {
        if (!yahooOn) return none
      }
    }
    try {
      return await tryYahoo()
    } catch {
      return none
    }
  }

  for (let i = 0; i < fetchTasks.length; i += CONCURRENCY) {
    const batch = fetchTasks.slice(i, i + CONCURRENCY)
    const results = await Promise.allSettled(
      batch.map(async ({ holding, existing: cached, existingCurrency }) => {
        let existing = cached
        let fetched: HoldingPricePoint[]
        let currency: string | undefined
        let reportedCurrency: string | undefined
        const isCrypto = holding.category === 'crypto'
        const cryptoTicker = holding.ticker?.replace(/-USD$/, '')

        if (isCrypto && cryptoTicker && getCoinGeckoId(cryptoTicker)) {
          await throttle(lastCoinGeckoFetch, COINGECKO_DELAY_MS)
          lastCoinGeckoFetch = Date.now()
          // CoinGecko's daily endpoint is cheap & key-free; the full series replaces the
          // recent window and merge keeps any older points the existing cache had.
          fetched = await fetchCoinGeckoHistory(cryptoTicker, settings)
        } else if (isCrypto) {
          // Crypto with unknown ticker — leave empty (no interpolation for volatile assets)
          fetched = []
        } else if (holding.ticker && holding.exchange) {
          // Extend with the smallest range covering the gap; full history for new holdings.
          const from = existing.length > 0 ? existing[existing.length - 1].date : holding.purchaseDate
          const range = existing.length > 0 ? rangeForGap(from) : '5y'
          let series = await fetchTicker(holding, range, from)
          if (existing.length > 0 && series.prices.length > 0 && series.currency !== existingCurrency) {
            // The price data reports another currency than the cached series was
            // converted from: the cached points are wrong, so fetch the whole series.
            series = await fetchTicker(holding, '5y', holding.purchaseDate)
            existing = []
          }
          fetched = series.prices
          currency = series.currency
          reportedCurrency = series.reportedCurrency
        } else {
          // Bonds / manually-entered holdings without ticker — synchronous, no delay needed
          fetched = interpolateBondHistory(holding)
        }
        const prices = existing.length > 0 ? mergeHistories(existing, fetched) : fetched
        return {
          holdingId: holding.id,
          prices,
          ...(currency && { currency }),
          ...(reportedCurrency && { reportedCurrency }),
        } satisfies HoldingPriceHistory
      })
    )
    for (let j = 0; j < results.length; j++) {
      const result = results[j]
      if (result.status === 'fulfilled') {
        histories.push(result.value)
      } else {
        // Fetch failed (e.g. 429 rate limit). Keep the existing series if we had one so an
        // extend failure never wipes good data; otherwise store an empty entry so the cache
        // still "covers" this holding and we don't loop re-fetching it. Retried when the
        // 7-day TTL expires or the user force-refreshes.
        histories.push({
          holdingId: batch[j].holding.id,
          prices: batch[j].existing,
          ...(batch[j].existingCurrency && { currency: batch[j].existingCurrency }),
        })
        console.warn(`[HistoricalPrices] Skipped ${batch[j].holding.name}:`, result.reason)
      }
    }
  }

  // Preserve the original expiry across cheap daily/extend rebuilds so the 7-day TTL still
  // forces a periodic full refetch (corporate actions, adjusted-close restatements). A fresh
  // window is only minted on a full build (existingCache null = first fetch or stale cache).
  // fetchedAt always advances — it drives the once-per-day extend in useHistoricalPrices.
  const now = new Date()
  let expiresAt: string
  if (existingCache) {
    expiresAt = existingCache.expiresAt
  } else {
    const expires = new Date(now)
    expires.setDate(expires.getDate() + 7)
    expiresAt = expires.toISOString()
  }

  return {
    histories,
    fetchedAt: now.toISOString(),
    expiresAt,
    providers: historyProviderSignature(settings),
  }
}
