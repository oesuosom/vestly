import { addDays, differenceInDays, format, parseISO } from 'date-fns'
import type { Account, Holding, HistoricalPricesCache, HistorySource, HoldingPriceHistory, HoldingPricePoint, StockSplit } from '@/types'
import { stockKey, toEODHDTicker, toYahooTicker } from './tickerUtils'
import { hasListing } from '@/domain/exchanges'
import { currencyFromYahoo, holdingPriceCurrency, knownPriceCurrency, priceToPLN, rateCurrency, rescaleFactor } from '@/domain/priceCurrency'
import { getNBPRateRange } from '@/services/nbp'
import { eodhdHasNone, eodhdUrl } from './eodhd'
import { fetchCoinGeckoHistory, getCoinGeckoId } from './coinGecko'
import { assertProviderOn, isProviderOn, type ProviderSettings } from '@/services/providers'
import { canFetchHistory } from '@/domain/historyCoverage'
import { localDateOf, todayISO } from '@/utils/today'
import { splitFactorAfter } from '@/domain/splits'

const YAHOO_BASE = '/api/yahoo'

/**
 * Yahoo answered 429. It turns away clients that don't connect like a browser
 * (#126), whatever their headers or how often they ask, so asking again
 * (or on query2) doesn't help. The dev proxy connects like Chrome (impit, in
 * vite.config.ts), so this shouldn't happen unless Yahoo changes its checks.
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

/**
 * A provider's answer for a stock, in the currency it trades in. Every holding
 * of the stock reads its own days from it, in its own price currency (#183).
 */
type StockSeries = {
  points: { date: string; priceNative: number }[]
  /** The currency the price data reported, when it did (Yahoo). */
  reportedCurrency?: string
  /** The provider that answered. */
  source?: HistorySource
  /**
   * The splits after the first day asked for, on a full fetch. The prices are
   * in today's share count (#123).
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
  /** Refused or failed, rather than answered with nothing: worth trying again soon. */
  failed?: true
  /** Yahoo doesn't have the stock at all (404), unlike an answer with no new days: EODHD may have it. */
  unknown?: true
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
async function fetchYahooSeries(holding: Holding, settings: ProviderSettings, from: string, full: boolean): Promise<StockSeries> {
  assertProviderOn(settings, 'yahoo')
  const symbol = toYahooTicker(holding.ticker!, holding.exchange!)
  const url = `${YAHOO_BASE}/v8/finance/chart/${symbol}?interval=1d&period1=${unixDay(from)}&period2=${Math.floor(Date.now() / 1000)}&events=split`

  const res = await fetch(url)

  if (res.status === 429) throw new YahooRefusedError(symbol)
  if (res.status === 404) return { points: [], source: 'yahoo', unknown: true } // Yahoo doesn't have it
  if (!res.ok) throw new Error(`Yahoo historical: HTTP ${res.status} for ${symbol}`)

  const data = (await res.json()) as YahooHistoricalResponse
  const result = data.chart?.result?.[0]
  if (!result) throw new Error(`Yahoo historical: no result for ${symbol}`)

  const timestamps = result.timestamp ?? []
  const closes = result.indicators?.quote?.[0]?.close ?? []

  const points: StockSeries['points'] = []
  for (let i = 0; i < timestamps.length; i++) {
    const close = closes[i]
    if (close === null || close === undefined || isNaN(close)) continue
    points.push({ date: new Date(timestamps[i] * 1000).toISOString().slice(0, 10), priceNative: close })
  }

  // Yahoo's closes are already split-adjusted (in today's share count); the
  // splits come with them, at no extra request (#123).
  const splits = Object.values(result.events?.splits ?? {})
    .map((e) => splitOf(new Date(e.date * 1000).toISOString().slice(0, 10), e.numerator, e.denominator))
    .filter((s): s is StockSplit => s !== undefined && s.date > from)
    .sort((a, b) => a.date.localeCompare(b.date))
  const split = full ? { splits } : splits.length > 0 ? { newSplit: true as const } : {}

  const reportedCurrency = currencyFromYahoo(result.meta?.currency)
  return { points, ...(reportedCurrency && { reportedCurrency }), source: 'yahoo', ...split }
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
// EODHD historical (for stocks Yahoo can't answer, or when Yahoo is off)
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

// `full`: the whole history from a purchase date, with its splits. Otherwise only the
// recent tail, from the last cached day, to extend an already-cached series.
async function fetchEodhdSeries(holding: Holding, settings: ProviderSettings, from: string, full: boolean): Promise<StockSeries> {
  assertProviderOn(settings, 'eodhd')
  const apiKey = settings.priceProvider.apiKey
  const eodhdTicker = toEODHDTicker(holding.ticker!, holding.exchange!)
  const to = todayISO()
  const url = eodhdUrl('eod', eodhdTicker, { api_token: apiKey, fmt: 'json', from, to })

  const res = await fetch(url)
  if (eodhdHasNone(res.status)) return { points: [], source: 'eodhd' }
  if (!res.ok) throw new Error(`EODHD historical: HTTP ${res.status} for ${eodhdTicker}`)

  const data = await res.json() as EODHDBar[]
  if (!Array.isArray(data) || data.length === 0) return { points: [], source: 'eodhd' }

  // On a full fetch, its splits: one more request (#123). On a catch-up the
  // cached days already are in today's share count, unless a split happened
  // since, which the bars themselves show.
  if (!full && adjustmentJumped(data)) return { points: [], source: 'eodhd', newSplit: true }
  const splits = full ? await fetchEodhdSplits(eodhdTicker, apiKey, from) : []

  // The actual close, as Yahoo gives it: `adjusted_close` takes later dividends
  // off past prices, and the chart counts dividends as cash already, so they
  // were counted twice (#119). Put in today's share count like Yahoo's, by
  // dividing by the splits after each day (#123).
  const points = data
    .map((d) => ({ date: d.date, priceNative: d.close / splitFactorAfter(splits, d.date) }))
    .filter((p) => p.priceNative && !isNaN(p.priceNative))
  return { points, source: 'eodhd', ...(full && { splits }) }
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
  if (!hasListing(holding)) return false
  return cachedSeriesCurrency(entry, holding) !== expectedSeriesCurrency(holding, entry)
}

/** How long to leave a history alone after a refused or failed request, as current prices do (#184). */
const RETRY_AFTER_MS = 60 * 60 * 1000

/**
 * Whether a cached history was asked for recently enough to leave alone, even
 * when its prices stop short of today (#183): once a day when a provider
 * answered, and for an hour when the request was refused or failed, unless
 * `retryFailed` (Try again was pressed, or a provider or key changed).
 */
export function askedRecently(entry: HoldingPriceHistory | undefined, options: { retryFailed?: boolean } = {}): boolean {
  if (!entry?.askedAt || localDateOf(entry.askedAt) !== todayISO()) return false
  if (!entry.failed) return true
  return !options.retryFailed && Date.now() - Date.parse(entry.askedAt) < RETRY_AFTER_MS
}

/**
 * Which stock a holding's prices are for (`stockKey`), or for crypto which
 * coin; undefined when it has none to fetch (bonds, an unknown coin).
 */
export function historyStock(holding: Holding): string | undefined {
  if (holding.category === 'crypto') {
    const coin = holding.ticker && getCoinGeckoId(holding.ticker.replace(/-USD$/, ''))
    return coin ? `coin:${coin}` : undefined
  }
  return hasListing(holding) ? stockKey(holding.ticker!, holding.exchange!) : undefined
}

/**
 * Whether a cached history no longer fits its holding, so it's dropped and
 * fetched again in full (#188): it's for another stock or coin (the ticker or
 * exchange was changed since), or the purchase date was moved before the day
 * it was asked from. Histories saved before these were stored are kept until
 * the cache expires.
 */
export function historyDoesntFit(holding: Holding, entry: HoldingPriceHistory | undefined): boolean {
  if (!entry) return false
  if (entry.stock !== undefined && entry.stock !== historyStock(holding)) return true
  return entry.askedFrom !== undefined && holding.purchaseDate < entry.askedFrom
}

/** Which history providers are on — stored with the cache so switching one on refetches. */
export function historyProviderSignature(settings: ProviderSettings): string {
  return (['eodhd', 'yahoo', 'nbp', 'coingecko'] as const).filter((id) => isProviderOn(settings, id)).join(',')
}

export async function buildHistoricalPricesCache(
  accounts: Account[],
  settings: ProviderSettings,
  existingCache?: HistoricalPricesCache | null,
  /**
   * `retryFailed`: ask again for catch-ups that just failed, without the hour's wait.
   * `refetch`: fetch every open holding's history again in full (the weekly
   * refresh, Rebuild). Pass the old cache with it: a history that can't be
   * fetched now stays as it was, and so do closed holdings', which never are.
   */
  options: { retryFailed?: boolean; refetch?: boolean } = {},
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
  // Holdings needing a network fetch. Without `cached` → full history fetch (new holding
  // or a previous fetch that failed). With it → incremental extend: fetch a short recent
  // range and merge, so the series advances to today instead of freezing at the date it
  // was first fetched.
  // `fallback`: what a full fetch replaces, kept if it brings nothing.
  type FetchTask = { holding: Holding; cached?: HoldingPriceHistory; fallback?: HoldingPriceHistory }
  const fetchTasks: FetchTask[] = []

  // A stock or ETF history is fetched again in full, never joined from two
  // providers (#119), when it doesn't say where it came from (caches from
  // before #119, which may hold EODHD's dividend-adjusted prices), when its
  // provider is off now, or when Yahoo was switched on since the cache was
  // built and the history came from EODHD. Also when it has no splits stored
  // (caches from before #123): its earlier buys and sales can't be put in
  // today's share count without them. A history from EODHD while Yahoo was on
  // already moves to Yahoo at its next catch-up Yahoo answers (fetchStockHistory).
  const yahooSwitchedOn = isProviderOn(settings, 'yahoo') &&
    !(existingCache?.providers ?? '').split(',').includes('yahoo')
  const sourceIsStale = (entry: HoldingPriceHistory | undefined): boolean =>
    !entry?.source || !entry.splits || !isProviderOn(settings, entry.source) || (entry.source === 'eodhd' && yahooSwitchedOn)
  for (const holding of allHoldings) {
    const hasTicker = hasListing(holding)
    const isCrypto = holding.category === 'crypto'

    if (!hasTicker && !isCrypto) {
      // Bonds / manually-entered / synthetic holdings — linear interpolation, synchronous.
      histories.push({ holdingId: holding.id, prices: interpolateBondHistory(holding) })
      continue
    }

    // Prices for another stock, or starting after the purchase date: not this
    // holding's any more, so they're neither kept nor joined to (#188).
    if (historyDoesntFit(holding, reuseMap.get(holding.id))) reuseMap.delete(holding.id)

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
      fetchTasks.push({ holding })
      continue
    }
    if (options.refetch) {
      // CoinGecko goes back a year at most: older days come from the cache.
      fetchTasks.push(isCrypto ? { holding, cached: cachedEntry } : { holding, fallback: cachedEntry })
      continue
    }

    const lastDate = cachedPrices[cachedPrices.length - 1].date
    if (lastDate >= todayStr || askedRecently(cachedEntry, options)) {
      // Series already reaches today, or was asked for today and that's all there is
      // (#183) — reuse as-is, no network call. (currentPrice is never
      // appended here: it comes from EODHD with a live FX rate and would create a
      // mixed-source spike; the chart shows today separately via liveTotal.)
      histories.push(kept(holding.id))
    } else {
      // Series is behind (cache built on an earlier day) — extend it with the missing days.
      fetchTasks.push({ holding, cached: cachedEntry && { ...cachedEntry, currency: cachedCurrency } })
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
  // EODHD: light spacing (its limit is per day). Yahoo: two a second, well
  // under what it allows a browser-like client.
  const YAHOO_DELAY_MS = 500
  const EODHD_DELAY_MS = 250
  const COINGECKO_DELAY_MS = 750
  let lastYahooFetch = 0
  let lastEodhdFetch = 0
  let lastCoinGeckoFetch = 0

  const throttle = async (last: number, delay: number) => {
    const elapsed = Date.now() - last
    if (last > 0 && elapsed < delay) await new Promise((r) => setTimeout(r, delay - elapsed))
  }

  // Stocks/ETFs: Yahoo first (free, no daily limit) and EODHD for a stock Yahoo
  // doesn't have or couldn't answer for, since EODHD's free plan has 20 requests
  // a day. Either alone when only it is on. Yahoo answering with no new days (a
  // weekend) stands: EODHD wouldn't have any either.
  const eodhdOn = isProviderOn(settings, 'eodhd')
  const yahooOn = isProviderOn(settings, 'yahoo')
  const fetchStock = async (holding: Holding, from: string, full: boolean): Promise<StockSeries> => {
    // Yahoo refused or failed, rather than not having the stock: then EODHD having nothing is worth a retry.
    let yahooFailed = false
    if (yahooOn) {
      await throttle(lastYahooFetch, YAHOO_DELAY_MS)
      lastYahooFetch = Date.now()
      try {
        const yahoo = await fetchYahooSeries(holding, settings, from, full)
        if (!yahoo.unknown || !eodhdOn) return yahoo
      } catch (err) {
        // With EODHD off, Yahoo was the only way: the chart says it refused (#126).
        if (!eodhdOn) return { points: [], failed: true, ...(err instanceof YahooRefusedError && { refusedBy: 'yahoo' as const }) }
        yahooFailed = true
      }
    }
    await throttle(lastEodhdFetch, EODHD_DELAY_MS)
    lastEodhdFetch = Date.now()
    try {
      const eodhd = await fetchEodhdSeries(holding, settings, from, full)
      return eodhd.points.length === 0 && !eodhd.newSplit && yahooFailed ? { ...eodhd, failed: true } : eodhd
    } catch {
      return { points: [], failed: true }
    }
  }

  // A stock held in several accounts is asked for once, and each holding reads
  // its own days from the answer (#183): the whole history from the earliest
  // purchase when any of them needs it, else from the earliest last cached day.
  // A catch-up starts after the purchase date: a cache that ends on it covers the
  // same days as a full fetch, which also brings the splits.
  const lastCachedDay = ({ holding, cached }: FetchTask): string | undefined => {
    const last = cached?.prices.at(-1)?.date
    return last !== undefined && last > holding.purchaseDate ? last : undefined
  }
  const earliest = (a: string | undefined, b: string) => (a !== undefined && a < b ? a : b)
  const stocks = new Map<string, { bought: string; lastCached?: string; needsFull: boolean; full?: StockSeries; catchUp?: StockSeries }>()
  const keyOf = (h: Holding) => stockKey(h.ticker!, h.exchange!)
  for (const task of fetchTasks) {
    const { holding } = task
    if (holding.category === 'crypto') continue
    const stock = stocks.get(keyOf(holding))
    const last = lastCachedDay(task)
    stocks.set(keyOf(holding), {
      bought: earliest(stock?.bought, holding.purchaseDate),
      lastCached: last === undefined ? stock?.lastCached : earliest(stock?.lastCached, last),
      needsFull: (stock?.needsFull ?? false) || last === undefined,
    })
  }

  /** A holding's PLN prices from its stock's answer, from `from` on. */
  const readSeries = async (holding: Holding, stock: StockSeries, from: string) => {
    // A hand choice, then the statement, then what Yahoo reports, then the market's default.
    const currency = knownPriceCurrency(holding) ?? stock.reportedCurrency ?? holdingPriceCurrency(holding)
    const points = stock.points.filter((p) => p.date >= from)
    try {
      return { prices: points.length > 0 ? await nativeToPLN(points, currency, settings) : [], currency, failed: stock.failed }
    } catch {
      return { prices: [], currency, failed: true as const } // no exchange rates
    }
  }

  const fetchStockHistory = async (task: FetchTask): Promise<HoldingPriceHistory> => {
    const { holding, cached } = task
    const stock = stocks.get(keyOf(holding))!
    const lastDay = lastCachedDay(task)
    let full = stock.needsFull
    let answer = full
      ? (stock.full ??= await fetchStock(holding, stock.bought, true))
      : (stock.catchUp ??= await fetchStock(holding, stock.lastCached!, false))
    let series = await readSeries(holding, answer, full ? holding.purchaseDate : lastDay!)
    let keep = cached
    if (!full && (answer.newSplit || (series.prices.length > 0 &&
      (series.currency !== cached?.currency || answer.source !== cached?.source)))) {
      // The new days came in another currency than the cached series was
      // converted from, or from the other provider (one failed, so the
      // other answered), or the stock split since (every cached price is
      // in the old share count): fetch the whole series rather than join them.
      full = true
      answer = stock.full ??= await fetchStock(holding, stock.bought, true)
      series = await readSeries(holding, answer, holding.purchaseDate)
      keep = undefined
    }
    const asked = { askedAt: new Date().toISOString(), ...(series.failed && { failed: true as const }) }

    // No new days (a weekend, or both providers failed): the cached days stay
    // as they were, and so does where they came from.
    if (keep && series.prices.length === 0) {
      const { failed: _failed, ...rest } = keep
      return { ...rest, ...asked }
    }
    // A full fetch brings the splits; a catch-up keeps the ones it had (one
    // since would have fetched it in full), and so does a fetch that failed.
    const splits = answer.splits?.filter((s) => s.date > holding.purchaseDate) ?? cached?.splits
    return {
      holdingId: holding.id,
      prices: full ? series.prices : mergeHistories(keep?.prices ?? [], series.prices),
      currency: series.currency,
      ...(answer.reportedCurrency && { reportedCurrency: answer.reportedCurrency }),
      ...(answer.source && { source: answer.source }),
      ...(splits && { splits }),
      // Only while there's nothing to draw: the chart says why (#126).
      ...(answer.refusedBy && series.prices.length === 0 && { refusedBy: answer.refusedBy }),
      // Which stock and from when (#188): a catch-up keeps what the cached
      // days said, so a history from before these were stored stays unmarked.
      ...(full
        ? { stock: keyOf(holding), askedFrom: holding.purchaseDate }
        : { ...(keep?.stock && { stock: keep.stock }), ...(keep?.askedFrom && { askedFrom: keep.askedFrom }) }),
      ...asked,
    }
  }

  const coins = new Map<string, HoldingPricePoint[]>()
  const fetchCoinHistory = async ({ holding, cached }: FetchTask): Promise<HoldingPriceHistory> => {
    const ticker = holding.ticker?.replace(/-USD$/, '')
    const coin = ticker && getCoinGeckoId(ticker)
    let fetched: HoldingPricePoint[] = []
    // Crypto with unknown ticker — leave empty (no interpolation for volatile assets)
    if (ticker && coin) {
      let prices = coins.get(coin)
      if (!prices) {
        await throttle(lastCoinGeckoFetch, COINGECKO_DELAY_MS)
        lastCoinGeckoFetch = Date.now()
        // CoinGecko's daily endpoint is cheap & key-free; the full series replaces the
        // recent window and merge keeps any older points the existing cache had.
        prices = await fetchCoinGeckoHistory(ticker, settings)
        coins.set(coin, prices)
      }
      fetched = prices
    }
    return {
      holdingId: holding.id,
      prices: mergeHistories(cached?.prices ?? [], fetched),
      ...(coin && { stock: `coin:${coin}` }),
      askedAt: new Date().toISOString(),
    }
  }

  let keptOld = false
  for (const task of fetchTasks) {
    const { holding, cached, fallback } = task
    try {
      const fetched = await (holding.category === 'crypto' ? fetchCoinHistory(task) : fetchStockHistory(task))
      if (fallback && fetched.prices.length === 0) {
        keptOld = true
        histories.push({ ...fallback, askedAt: fetched.askedAt, failed: fetched.failed })
      } else histories.push(fetched)
    } catch (err) {
      // Fetch failed (e.g. 429 rate limit). Keep the existing series if we had one so an
      // extend failure never wipes good data; otherwise store an empty entry so the cache
      // still "covers" this holding and we don't loop re-fetching it. Tried again with the
      // next build: see `askedRecently`.
      const stock = historyStock(holding)
      keptOld = true
      histories.push({ ...(cached ?? fallback ?? { holdingId: holding.id, prices: [], ...(stock && { stock }) }), askedAt: new Date().toISOString(), failed: true })
      console.warn(`[HistoricalPrices] Skipped ${holding.name}:`, err)
    }
  }

  // Preserve the original expiry across cheap daily/extend rebuilds so the 7-day TTL still
  // forces a periodic full refetch (corporate actions such as splits, restated prices). A fresh
  // window is only minted on a full build (no cache, or `refetch`): a day when some old
  // histories had to stay, so the full fetch is tried again tomorrow.
  // fetchedAt always advances — it drives the once-per-day extend in useHistoricalPrices.
  const now = new Date()
  let expiresAt: string
  if (existingCache && !options.refetch) {
    expiresAt = existingCache.expiresAt
  } else {
    const expires = new Date(now)
    expires.setDate(expires.getDate() + (options.refetch && keptOld ? 1 : 7))
    expiresAt = expires.toISOString()
  }

  return {
    histories,
    fetchedAt: now.toISOString(),
    expiresAt,
    providers: historyProviderSignature(settings),
  }
}
