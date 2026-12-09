import { addDays, differenceInDays, format, parseISO } from 'date-fns'
import type { Account, Holding, HistoricalPricesCache, HistorySource, HoldingPriceHistory, HoldingPricePoint, StockSplit } from '@/types'
import { toEODHDTicker, toYahooTicker } from './tickerUtils'
import { currencyFromYahoo, holdingPriceCurrency, knownPriceCurrency, priceToPLN, rateCurrency, rescaleFactor } from '@/domain/priceCurrency'
import { getNBPRateRange } from '@/services/nbp'
import { eodhdUrl } from './eodhd'
import { fetchCoinGeckoHistory, getCoinGeckoId } from './coinGecko'
import { assertProviderOn, isProviderOn, type ProviderSettings } from '@/services/providers'
import { canFetchHistory } from '@/domain/historyCoverage'
import { todayISO } from '@/utils/today'
import { splitFactorAfter } from '@/domain/splits'

const YAHOO_BASE = '/api/yahoo'

/**
 * Yahoo answered 429. It turns away clients that don't connect like a browser
 * (#126), whatever their headers or how often they ask, so asking again
 * (or on query2) doesn't help.
 */
export class YahooRefusedError extends Error {
  constructor(symbol: string) {
    super(`Yahoo refused the request for ${symbol} (HTTP 429)`)
    this.name = 'YahooRefusedError'
  }
}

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
      /** With `events=split`: the splits in the requested period, keyed by their time. */
      events?: { splits?: Record<string, { date: number; numerator: number; denominator: number }> }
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
  /** The provider that answered, for a stock or ETF. */
  source?: HistorySource
  /**
   * A stock or ETF's splits after its purchase date, on a full fetch. The
   * prices are in today's share count (#123).
   */
  splits?: StockSplit[]
  /** Yahoo refused the request, and EODHD is off: nothing else could answer (#126). */
  refusedBy?: 'yahoo'
  /**
   * On a catch-up: a split happened after the day it started from, so every
   * cached price before it is in the old share count and the whole history
   * has to be fetched again.
   */
  newSplit?: true
}

/** A split from its two sides (`numerator` new shares for `denominator` old ones), or undefined when they make no ratio. */
function splitOf(date: string, numerator: number, denominator: number): StockSplit | undefined {
  const ratio = numerator / denominator
  return Number.isFinite(ratio) && ratio > 0 && ratio !== 1 ? { date, ratio } : undefined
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

/** Seconds since 1970 at the start of a `yyyy-MM-dd` day (UTC), for Yahoo's `period1`. */
function unixDay(date: string): number {
  return Math.floor(Date.parse(`${date}T00:00:00Z`) / 1000)
}

// Daily closes from `from` (the purchase date for a full history, the last
// cached day when extending) up to now. Asked for by date rather than a fixed
// range, so a holding bought more than 5 years ago gets its whole history (#119).
// A 429 throws `YahooRefusedError` straight away: no wait, no second try (#126).
async function fetchTickerHistory(holding: Holding, settings: ProviderSettings, from = holding.purchaseDate): Promise<FetchedSeries> {
  assertProviderOn(settings, 'yahoo')
  const symbol = toYahooTicker(holding.ticker!, holding.exchange!)
  const url = `${YAHOO_BASE}/v8/finance/chart/${symbol}?interval=1d&period1=${unixDay(from)}&period2=${Math.floor(Date.now() / 1000)}&events=split`

  const res = await fetch(url)

  if (res.status === 429) throw new YahooRefusedError(symbol)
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

  // Yahoo's closes are already split-adjusted (in today's share count); the
  // splits come with them, at no extra request (#123).
  const splits = Object.values(result.events?.splits ?? {})
    .map((e) => splitOf(new Date(e.date * 1000).toISOString().slice(0, 10), e.numerator, e.denominator))
    .filter((s): s is StockSplit => s !== undefined && s.date > holding.purchaseDate)
    .sort((a, b) => a.date.localeCompare(b.date))
  const split = from === holding.purchaseDate
    ? { splits }
    : splits.some((s) => s.date > from) ? { newSplit: true as const } : {}

  // A hand choice, then the statement, then what Yahoo reports, then the market's default.
  const reportedCurrency = currencyFromYahoo(result.meta?.currency)
  const currency = knownPriceCurrency(holding) ?? reportedCurrency ?? holdingPriceCurrency(holding)
  const reported = reportedCurrency ? { reportedCurrency } : {}
  if (rawPoints.length === 0) return { prices: [], currency, ...reported, source: 'yahoo', ...split }
  return { prices: await nativeToPLN(rawPoints, currency, settings), currency, ...reported, source: 'yahoo', ...split }
}

/**
 * Yahoo's splits of a stock after `from`, oldest first, on their own (#124):
 * the chart request with monthly bars, so the answer stays small. One
 * request, no retry: Yahoo's 429 doesn't go away by asking again (#126).
 * Throws when they can't be loaded.
 */
export async function fetchYahooSplits(ticker: string, exchange: string, from: string): Promise<StockSplit[]> {
  const symbol = toYahooTicker(ticker, exchange)
  const res = await fetch(`${YAHOO_BASE}/v8/finance/chart/${symbol}?interval=1mo&period1=${unixDay(from)}&period2=${Math.floor(Date.now() / 1000)}&events=split`)
  if (!res.ok) throw new Error(`Yahoo splits: HTTP ${res.status} for ${symbol}`)
  const data = (await res.json()) as YahooHistoricalResponse
  const result = data.chart?.result?.[0]
  if (!result) throw new Error(`Yahoo splits: no result for ${symbol}`)
  return Object.values(result.events?.splits ?? {})
    .map((e) => splitOf(new Date(e.date * 1000).toISOString().slice(0, 10), e.numerator, e.denominator))
    .filter((s): s is StockSplit => s !== undefined && s.date > from)
    .sort((a, b) => a.date.localeCompare(b.date))
}

// ─────────────────────────────────────────
// EODHD historical (primary when an API key is set; Yahoo otherwise)
// ─────────────────────────────────────────

type EODHDBar = { date: string; close: number; adjusted_close?: number }
type EODHDSplit = { date: string; split: string }

/**
 * How far apart the first and last bar of a catch-up may put EODHD's
 * adjustment (`adjusted_close / close`) before it counts as a split between
 * them. Dividends move it too, but by a few percent; a split by its ratio
 * (2-for-1 halves it). A dividend over 10% only costs a full fetch.
 */
const SPLIT_ADJUSTMENT_JUMP = 1.1

/**
 * Whether EODHD's bars show a split after the first of them: the adjustment
 * of the first bar differs from the last bar's by a split's ratio. This needs
 * no extra request, so a daily catch-up still costs one (#123, audit #37).
 */
function adjustmentJumped(bars: EODHDBar[]): boolean {
  const adjustment = (b: EODHDBar) => (b.adjusted_close && b.close ? b.adjusted_close / b.close : undefined)
  const first = adjustment(bars[0])
  const last = adjustment(bars[bars.length - 1])
  if (first === undefined || last === undefined) return false
  return Math.max(first / last, last / first) > SPLIT_ADJUSTMENT_JUMP
}

/** EODHD's splits of a ticker after `from`, oldest first. Throws when they can't be loaded. */
export async function fetchEodhdSplits(eodhdTicker: string, apiKey: string, from: string): Promise<StockSplit[]> {
  const res = await fetch(eodhdUrl('splits', eodhdTicker, { api_token: apiKey, fmt: 'json', from }))
  if (!res.ok) throw new Error(`EODHD splits: HTTP ${res.status} for ${eodhdTicker}`)
  const data = await res.json() as EODHDSplit[]
  if (!Array.isArray(data)) throw new Error(`EODHD splits: unexpected answer for ${eodhdTicker}`)
  return data
    .map((d) => {
      // "2.000000/1.000000": new shares / old shares.
      const [numerator, denominator] = String(d.split).split('/').map(Number)
      return splitOf(d.date, numerator, denominator)
    })
    .filter((s): s is StockSplit => s !== undefined && s.date > from)
    .sort((a, b) => a.date.localeCompare(b.date))
}

// `from` defaults to the holding's purchase date (full history); pass a later date to fetch
// only the recent tail when extending an already-cached series.
async function fetchEodhdHistory(holding: Holding, settings: ProviderSettings, from = holding.purchaseDate): Promise<FetchedSeries> {
  assertProviderOn(settings, 'eodhd')
  const apiKey = settings.priceProvider.apiKey
  const eodhdTicker = toEODHDTicker(holding.ticker!, holding.exchange!)
  const to = todayISO()
  const url = eodhdUrl('eod', eodhdTicker, { api_token: apiKey, fmt: 'json', from, to })

  const res = await fetch(url)
  if (!res.ok) throw new Error(`EODHD historical: HTTP ${res.status} for ${eodhdTicker}`)

  // EODHD's bars don't say their currency: the holding's, else the market's default.
  const currency = holdingPriceCurrency(holding)
  const data = await res.json() as EODHDBar[]
  if (!Array.isArray(data) || data.length === 0) return { prices: [], currency, source: 'eodhd' }

  // On a full fetch, its splits: one more request (#123). On a catch-up the
  // cached days already are in today's share count, unless a split happened
  // since, which the bars themselves show.
  const full = from === holding.purchaseDate
  if (!full && adjustmentJumped(data)) return { prices: [], currency, source: 'eodhd', newSplit: true }
  const splits = full ? await fetchEodhdSplits(eodhdTicker, apiKey, from) : []

  // The actual close, as Yahoo gives it: `adjusted_close` takes later dividends
  // off past prices, and the chart counts dividends as cash already, so they
  // were counted twice (#119). Put in today's share count like Yahoo's, by
  // dividing by the splits after each day (#123).
  const rawPoints = data
    .map((d) => ({ date: d.date, priceNative: d.close / splitFactorAfter(splits, d.date) }))
    .filter((p) => p.priceNative && !isNaN(p.priceNative))

  const split = full ? { splits } : {}
  if (rawPoints.length === 0) return { prices: [], currency, source: 'eodhd', ...split }
  return { prices: await nativeToPLN(rawPoints, currency, settings), currency, source: 'eodhd', ...split }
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
  const fetchTasks: {
    holding: Holding
    existing: HoldingPricePoint[]
    existingCurrency?: string
    existingSource?: HistorySource
    existingSplits?: StockSplit[]
  }[] = []

  // A stock or ETF history is fetched again in full, never joined from two
  // providers (#119), when it doesn't say where it came from (caches from
  // before #119, which may hold EODHD's dividend-adjusted prices), when its
  // provider is off now, or when EODHD was switched on since the cache was
  // built and the history came from Yahoo. Also when it has no splits stored
  // (caches from before #123): its earlier buys and sales can't be put in
  // today's share count without them.
  const eodhdSwitchedOn = isProviderOn(settings, 'eodhd') &&
    !(existingCache?.providers ?? '').split(',').includes('eodhd')
  const sourceIsStale = (entry: HoldingPriceHistory | undefined): boolean =>
    !entry?.source || !entry.splits || !isProviderOn(settings, entry.source) || (entry.source === 'yahoo' && eodhdSwitchedOn)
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
    if (cachedPrices.length === 0 || (!isCrypto && (cachedCurrency !== expectedCurrency || sourceIsStale(cachedEntry)))) {
      // New holding, a previous fetch that failed / was rate-limited, or a
      // history that has to come from one provider again — fetch full history.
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
      fetchTasks.push({
        holding,
        existing: cachedPrices,
        existingCurrency: cachedCurrency,
        existingSource: cachedEntry?.source,
        existingSplits: cachedEntry?.splits,
      })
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
  const fetchTicker = async (holding: Holding, from: string): Promise<FetchedSeries> => {
    const none: FetchedSeries = { prices: [], currency: holdingPriceCurrency(holding) }
    const tryYahoo = async () => {
      await throttle(lastYahooFetch, YAHOO_DELAY_MS)
      lastYahooFetch = Date.now()
      return fetchTickerHistory(holding, settings, from)
    }
    const tryEodhd = async () => {
      await throttle(lastEodhdFetch, EODHD_DELAY_MS)
      lastEodhdFetch = Date.now()
      return fetchEodhdHistory(holding, settings, from)
    }

    if (eodhdOn) {
      try {
        const eodhd = await tryEodhd()
        if (eodhd.prices.length > 0 || eodhd.newSplit || !yahooOn) return eodhd
      } catch {
        if (!yahooOn) return none
      }
    }
    try {
      return await tryYahoo()
    } catch (err) {
      // With EODHD off, Yahoo was the only way: the chart says it refused (#126).
      return err instanceof YahooRefusedError && !eodhdOn ? { ...none, refusedBy: 'yahoo' } : none
    }
  }

  for (let i = 0; i < fetchTasks.length; i += CONCURRENCY) {
    const batch = fetchTasks.slice(i, i + CONCURRENCY)
    const results = await Promise.allSettled(
      batch.map(async ({ holding, existing: cached, existingCurrency, existingSource, existingSplits }) => {
        let existing = cached
        let fetched: HoldingPricePoint[]
        let currency: string | undefined
        let reportedCurrency: string | undefined
        let source: HistorySource | undefined
        let splits: StockSplit[] | undefined
        let refusedBy: 'yahoo' | undefined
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
          // Extend from the last cached day; full history for new holdings, and
          // when the cache ends on the purchase date (the same days, and a full
          // fetch also brings the splits).
          const lastCached = existing.length > 0 ? existing[existing.length - 1].date : undefined
          const catchUp = lastCached !== undefined && lastCached > holding.purchaseDate
          let series = await fetchTicker(holding, catchUp ? lastCached : holding.purchaseDate)
          if (catchUp && (series.newSplit || (series.prices.length > 0 &&
            (series.currency !== existingCurrency || series.source !== existingSource)))) {
            // The new days came in another currency than the cached series was
            // converted from, or from the other provider (one failed, so the
            // other answered), or the stock split since (every cached price is
            // in the old share count): fetch the whole series rather than join them.
            series = await fetchTicker(holding, holding.purchaseDate)
            existing = []
          }
          fetched = series.prices
          currency = series.currency
          reportedCurrency = series.reportedCurrency
          // No new days (a weekend, or both providers failed): the cached days
          // stay as they were, and so does where they came from.
          source = existing.length > 0 && series.prices.length === 0 ? existingSource : series.source
          // A full fetch brings the splits; a catch-up keeps the ones it had (one
          // since would have fetched it in full), and so does a fetch that failed.
          splits = series.splits ?? existingSplits
          refusedBy = series.refusedBy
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
          ...(source && { source }),
          ...(splits && { splits }),
          // Only while there's nothing to draw: the chart says why (#126).
          ...(refusedBy && prices.length === 0 && { refusedBy }),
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
          ...(batch[j].existingSource && { source: batch[j].existingSource }),
          ...(batch[j].existingSplits && { splits: batch[j].existingSplits }),
        })
        console.warn(`[HistoricalPrices] Skipped ${batch[j].holding.name}:`, result.reason)
      }
    }
  }

  // Preserve the original expiry across cheap daily/extend rebuilds so the 7-day TTL still
  // forces a periodic full refetch (corporate actions such as splits, restated prices). A fresh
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
