import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { differenceInDays, parseISO } from 'date-fns'
import type { Account, HistoricalPricesCache } from '@/types'
import { askedRecently, buildHistoricalPricesCache, historyDoesntFit, historyProviderSignature, seriesCurrencyIsStale } from '@/services/market-data/yahooHistorical'
import { needsFetchedHistory } from '@/domain/historyCoverage'
import { holdingPriceCurrency, withReportedCurrencies } from '@/domain/priceCurrency'
import type { ProviderSettings } from '@/services/providers'
import {
  HISTORICAL_PRICES_STORAGE_KEY,
  HISTORICAL_PRICES_UPDATED_EVENT,
  isHistoricalCacheFresh,
  loadHistoricalPricesCache,
  saveHistoricalPricesCache,
} from '@/storage/historicalPriceStorage'
import { localDateOf, todayISO } from '@/utils/today'

// No general loading/error state: a failed rebuild keeps the previous cache and
// logs, and a series that came back empty is shown as such by the chart. Only an
// explicit retry is tracked, so the chart can show loading while it runs.
type UseHistoricalPricesResult = {
  historicalPrices: HistoricalPricesCache | null
  /** Fetch again whatever has no history yet (e.g. after loading failed). No reload. */
  retry: () => void
  /** A retry is running: series that failed count as loading, not failed, meanwhile. */
  isRetrying: boolean
  /**
   * A build is running, so the chart (and the change read from it) may still
   * move. The Overview insight waits for it before asking Claude (#136).
   */
  isBuilding: boolean
}

// A fetched series may legitimately lag a few days behind today (weekends, holidays — the
// latest close is the previous trading day). Beyond this, the series has stopped advancing
// and the chart would flat-line recent dates, so we force a catch-up rebuild.
const DATA_STALE_DAYS = 4

/**
 * True when any ticker/crypto holding's cached price series ends well before today — the
 * signature of a cache that froze and stopped advancing. Holdings with nothing to fetch
 * (bonds) or no data (failed fetches, handled by the coverage check) are ignored, and so
 * is one that was just asked for: a delisted stock's prices never reach today (#183).
 */
function cacheDataIsBehind(
  cache: HistoricalPricesCache | null,
  accounts: Account[],
  options: { retryFailed: boolean },
): boolean {
  if (!cache) return false
  const byId = new Map(cache.histories.map((h) => [h.holdingId, h]))
  const today = new Date()
  for (const account of accounts) {
    for (const holding of account.holdings) {
      if (!needsFetchedHistory(holding)) continue
      const history = byId.get(holding.id)
      if (!history || history.prices.length === 0 || askedRecently(history, options)) continue
      const { prices } = history
      const lastDate = prices[prices.length - 1].date
      if (differenceInDays(today, parseISO(lastDate)) > DATA_STALE_DAYS) return true
    }
  }
  return false
}

/**
 * True when a holding's cached series was converted from another currency
 * than the holding's now — its price currency was changed in the holding form,
 * or learned since. The build rescales it (GBX ↔ GBP) or fetches it again.
 */
function cacheCurrencyIsStale(cache: HistoricalPricesCache | null, accounts: Account[]): boolean {
  if (!cache) return false
  const byId = new Map(cache.histories.map((h) => [h.holdingId, h]))
  return accounts.some((a) => a.holdings.some((h) => seriesCurrencyIsStale(h, byId.get(h.id))))
}

/**
 * True when a holding's cached series is for another stock or coin, or starts
 * after its purchase date now: its ticker, exchange or purchase date was
 * changed in the holding form (#188).
 */
function cacheStockChanged(cache: HistoricalPricesCache | null, accounts: Account[]): boolean {
  if (!cache) return false
  const byId = new Map(cache.histories.map((h) => [h.holdingId, h]))
  return accounts.some((a) => a.holdings.some((h) => historyDoesntFit(h, byId.get(h.id))))
}

/**
 * Manages historical price data lifecycle:
 * - Loads from localStorage cache on mount
 * - Fetches fresh data when the cache is stale or from an earlier day, holdings
 *   are added/removed, a holding's ticker, purchase date or price currency
 *   changes, a provider is switched on, or on Retry
 * - Saves to localStorage on successful fetch
 *
 * NOTE: Does not rerun on currentPrice updates.
 * This prevents a cascade of Yahoo requests every time "Refresh All Prices" fires.
 */
export function useHistoricalPrices(
  accounts: Account[],
  settings: ProviderSettings,
  /**
   * Called with the accounts once price data reported currencies for holdings
   * that had none (Yahoo's chart response): save them, so price refresh
   * converts from the right currency too.
   */
  onReportedCurrencies?: (accounts: Account[]) => void,
): UseHistoricalPricesResult {
  const [historicalPrices, setHistoricalPrices] = useState<HistoricalPricesCache | null>(() =>
    loadHistoricalPricesCache()
  )

  // Changes when a history provider is switched on or off (or its key changes),
  // so switching one on takes effect without a reload.
  const providers = historyProviderSignature(settings)
  const keys = `${settings.priceProvider.apiKey}|${settings.coinGeckoApiKey}`
  const seenKeysRef = useRef(keys)

  // Latest settings for the effect below, which only re-runs on the strings above.
  const settingsRef = useRef(settings)
  // Latest accounts and callback, for when a build finishes.
  const accountsRef = useRef(accounts)
  const onReportedRef = useRef(onReportedCurrencies)
  useEffect(() => {
    settingsRef.current = settings
    accountsRef.current = accounts
    onReportedRef.current = onReportedCurrencies
  })

  // Bumped when providers changed while a build was running, to run once more.
  const [rerun, setRerun] = useState(0)

  // Try again: each request bumps the token; the effect rebuilds once per token.
  const [retryToken, setRetryToken] = useState(0)
  const [isRetrying, setIsRetrying] = useState(false)
  const handledRetryRef = useRef(0)
  const retryTokenRef = useRef(0)
  const retry = useCallback(() => {
    retryTokenRef.current += 1
    setIsRetrying(true)
    setRetryToken(retryTokenRef.current)
  }, [])

  // Guard: prevent concurrent fetches (e.g. rapid accounts updates mid-fetch)
  const isFetchingRef = useRef(false)
  const [isBuilding, setIsBuilding] = useState(false)

  // Stable string that only changes when holdings are added/removed or a ticker
  // holding's ticker, exchange, purchase date or price currency changes — NOT
  // on price updates. A change made in the holding form then reaches the chart
  // without a reload (#188).
  const holdingsKey = useMemo(
    () => accounts
      .flatMap((a) => a.holdings.map((h) => (needsFetchedHistory(h)
        ? [h.id, h.ticker, h.exchange, h.purchaseDate, holdingPriceCurrency(h)].join(':')
        : h.id)))
      .sort()
      .join(','),
    [accounts],
  )
  // The key as it is now, so a build that finishes can tell it changed meanwhile.
  const holdingsKeyRef = useRef(holdingsKey)
  useEffect(() => {
    holdingsKeyRef.current = holdingsKey
  })

  useEffect(() => {
    if (!holdingsKey) return
    if (isFetchingRef.current) return // already in-flight, skip

    const cache = loadHistoricalPricesCache()

    // Check if every current holding with a price history to fetch is in the existing cache
    const allIds = accounts.flatMap((a) => a.holdings.filter(needsFetchedHistory).map((h) => h.id))
    const cachedIds = new Set(cache?.histories.map((h) => h.holdingId) ?? [])
    const cacheCoversAll = allIds.every((id) => cachedIds.has(id))

    const cacheIsStale = !isHistoricalCacheFresh(cache)
    // Rebuild when the cache was built on a previous calendar day so the chart always
    // shows prices for today and any days missed since the last open.
    const today = todayISO()
    const cacheDate = cache?.fetchedAt ? localDateOf(cache.fetchedAt) : null
    const cacheIsFromPreviousDay = cacheDate !== null && cacheDate < today

    // A provider switched on since the cache was built: fetch what it can now provide.
    const providerSwitchedOn = cache !== null &&
      providers.split(',').some((id) => id && !(cache.providers ?? '').split(',').includes(id))

    // Try again was pressed: refetch the series that came back empty.
    const retryRequested = retryToken !== handledRetryRef.current

    // A request that failed may work now: don't wait the hour.
    const retryFailed = retryRequested || providerSwitchedOn || seenKeysRef.current !== keys
    seenKeysRef.current = keys

    // Also rebuild when the price data itself has stopped advancing (e.g. every request was
    // refused at the first open after a holiday). This heals on a plain page refresh instead
    // of waiting for tomorrow's first open, since fetchedAt being today otherwise suppresses
    // the daily rebuild.
    const cacheIsBehind = cacheDataIsBehind(cache, accounts, { retryFailed })

    // A holding's price currency changed since its series was converted.
    const currencyChanged = cacheCurrencyIsStale(cache, accounts)

    // A holding's ticker, exchange or purchase date changed since its series was fetched.
    const stockChanged = cacheStockChanged(cache, accounts)

    const shouldRebuild = cacheIsStale || !cacheCoversAll || cacheIsFromPreviousDay || cacheIsBehind || providerSwitchedOn || retryRequested || currencyChanged || stockChanged

    // No rebuild: state already matches the cache — it's initialised from it,
    // and every later write is picked up by the listeners below.
    if (!shouldRebuild) return

    isFetchingRef.current = true
    // Marks the start of a fetch from outside systems (the price providers);
    // it runs once per build, guarded by isFetchingRef, so it can't loop.
    setIsBuilding(true)
    handledRetryRef.current = retryToken

    // buildHistoricalPricesCache extends stocks/ETFs with today's price point and
    // re-interpolates bonds cheaply, avoiding a full history re-fetch on every daily
    // rebuild. A fully stale cache (7+ days) gets one, and is passed too: closed
    // holdings are never fetched again, and a fetch that fails keeps what it had.
    const builtWith = historyProviderSignature(settingsRef.current)
    const builtFor = holdingsKey
    buildHistoricalPricesCache(accounts, settingsRef.current, cache, { retryFailed, refetch: cacheIsStale })
      .then((newCache) => {
        saveHistoricalPricesCache(newCache)
        setHistoricalPrices(newCache)
        const withCurrencies = withReportedCurrencies(accountsRef.current, newCache.histories)
        if (withCurrencies !== accountsRef.current && onReportedRef.current) {
          onReportedRef.current(withCurrencies)
        }
      })
      .catch((err) => {
        const msg = err instanceof Error ? err.message : 'Failed to fetch historical prices'
        console.error('[HistoricalPrices]', msg)
        if (cache) setHistoricalPrices(cache)
      })
      .finally(() => {
        isFetchingRef.current = false
        setIsBuilding(false)
        if (handledRetryRef.current === retryTokenRef.current) setIsRetrying(false)
        // Providers or holdings (a price currency, say) changed, or Try again
        // was pressed, while this build ran: run once more.
        if (
          historyProviderSignature(settingsRef.current) !== builtWith ||
          holdingsKeyRef.current !== builtFor ||
          handledRetryRef.current !== retryTokenRef.current
        ) {
          setRerun((n) => n + 1)
        }
      })
  }, [holdingsKey, providers, keys, rerun, retryToken]) // eslint-disable-line react-hooks/exhaustive-deps

  // Pick up cache writes made elsewhere in the tree (e.g. the "Rebuild" button in the
  // settings overlay, which stays mounted alongside this hook) without a page reload,
  // and writes from other tabs, which only announce themselves via the `storage` event.
  useEffect(() => {
    const onUpdate = () => {
      const fresh = loadHistoricalPricesCache()
      if (fresh) setHistoricalPrices(fresh)
    }
    const onStorage = (e: StorageEvent) => {
      if (e.key === HISTORICAL_PRICES_STORAGE_KEY) onUpdate()
    }
    window.addEventListener(HISTORICAL_PRICES_UPDATED_EVENT, onUpdate)
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener(HISTORICAL_PRICES_UPDATED_EVENT, onUpdate)
      window.removeEventListener('storage', onStorage)
    }
  }, [])

  return { historicalPrices, retry, isRetrying, isBuilding }
}
