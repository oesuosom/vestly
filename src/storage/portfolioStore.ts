import {
  DEFAULT_SETTINGS,
  type Account,
  type ContributionTracking,
  type PortfolioStore,
  type SchemaVersion,
  type Settings,
  type Snapshot,
  type Transaction,
} from '@/types'
import type { OfficialLimits } from '@/domain/contributionLimits'
import { migrateIfNeeded, migrateLegacyExchangeCodes } from './migrations'
import { loadHistoricalPricesCache, removeOldHistoricalPriceKeys, saveHistoricalPricesCache } from './historicalPriceStorage'

/**
 * Every localStorage key the store owns. Exported so consumers that must know a
 * key by name — the multi-tab `storage` listener, backup restore — reference
 * this rather than repeating the literal.
 */
export const KEYS = {
  VERSION: 'ft_version',
  ACCOUNTS: 'ft_accounts',
  SNAPSHOTS: 'ft_snapshots',
  SETTINGS: 'ft_settings',
  CONTRIBUTIONS: 'ft_contribution',
  TRANSACTIONS: 'ft_transactions',
  INSIGHT_CACHE: 'ft_insight_cache',
  DIVIDEND_CACHE: 'ft_dividend_calendar_cache',
  NEWS_CACHE: 'ft_news_cache',
  NO_DIV_CACHE: 'ft_no_div_cache',
  OFFICIAL_LIMITS: 'ft_official_limits',
} as const

/**
 * One saved Overview insight, with the numbers it was written for: the day,
 * the chart range, the total, the change over the range and the largest
 * holding. Kept per range, so switching back to a range shows its answer
 * again instead of asking Claude (#136).
 */
export type InsightCacheEntry = {
  range: string
  day: string
  totalValue: number
  delta: number
  topHolding: string
  summary: string
  cachedAt: string
}

export type InsightCache = {
  entries: InsightCacheEntry[]
}

export type DividendCacheEntry = {
  ticker: string
  name: string
  exDividendDate: string
  daysUntil: number
  estimatedPLN: number
}

export type DividendCache = {
  dividends: DividendCacheEntry[]
  cachedAt: string
  /** Some couldn't be fetched, so it's asked for again after an hour, not a day (#184). */
  incomplete?: boolean
}

/** One stored news headline about a holding (#134). */
export type NewsHeadline = {
  title: string
  /** `YYYY-MM-DD`: the day it came out (Polish time for Bankier, this device's for Yahoo). */
  date: string
  /** A full http(s) link to the story, or null when the source gave none that's safe to open. */
  link: string | null
  /** Who published it: "Bankier.pl", or the publisher Yahoo names (e.g. "Reuters"). */
  source: string
}

/** A holding's recent headlines, newest first: up to 10 from the last 30 days. */
export type NewsCacheEntry = {
  ticker: string
  name: string
  headlines: NewsHeadline[]
}

export type NewsCache = {
  entries: NewsCacheEntry[]
  cachedAt: string
}

/** Parse a JSON string from localStorage, returning the fallback on failure. */
function readKey<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    if (raw === null) return fallback
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

/**
 * Thrown when localStorage rejects a write because the origin's quota is full.
 *
 * Caught by the persist effects in `context/PortfolioContext.tsx`, which
 * surface the message rather than letting it unmount the app. The offending key
 * is interpolated into the message, so no separate field is needed.
 */
export class StorageQuotaError extends Error {
  constructor(key: string, options?: { cause?: unknown }) {
    super(
      `Browser storage is full — could not save "${key}". Export a backup, then clear cached data in Settings → Data Management.`,
      options
    )
    this.name = 'StorageQuotaError'
  }
}

function isQuotaError(err: unknown): boolean {
  // Chrome/Safari/Firefox all report quota exhaustion as a DOMException, but
  // under different names and legacy codes (22 / 1014).
  return (
    err instanceof DOMException &&
    (err.name === 'QuotaExceededError' ||
      err.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
      err.code === 22 ||
      err.code === 1014)
  )
}

/**
 * Write a value to localStorage as JSON.
 *
 * A failed write must never take the app down: an unhandled QuotaExceededError
 * thrown from a render-phase persist effect unmounts the whole tree. Quota
 * failures are rethrown as `StorageQuotaError` so callers can report them;
 * anything else (private-mode restrictions, disabled site data) is swallowed
 * after logging, leaving the in-memory state intact for the session.
 */
function writeKey<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch (err) {
    if (isQuotaError(err)) {
      console.error(`[storage] Quota exceeded writing "${key}"`, err)
      throw new StorageQuotaError(key, { cause: err })
    }
    console.error(`[storage] Failed to write "${key}"`, err)
  }
}

/**
 * Best-effort variant of `writeKey` for caches (prices, news, dividends,
 * insights). These are recomputable, so a full quota should degrade to a cache
 * miss rather than interrupt whatever the user was doing. `writeKey` already
 * swallows every non-quota failure, so the bare catch here only ever absorbs
 * `StorageQuotaError`.
 */
function writeCacheKey<T>(key: string, value: T): void {
  try {
    writeKey(key, value)
  } catch {
    // Cache writes are best-effort; a full quota just means a cache miss.
  }
}

/** Read the full portfolio store from all localStorage keys. */
export function getStore(): PortfolioStore {
  return {
    version: readKey<SchemaVersion>(KEYS.VERSION, {
      version: '1.0.0',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }),
    accounts: readKey<Account[]>(KEYS.ACCOUNTS, []),
    snapshots: readKey<Snapshot[]>(KEYS.SNAPSHOTS, []),
    settings: readKey<Settings>(KEYS.SETTINGS, DEFAULT_SETTINGS),
    contributions: readKey<ContributionTracking>(KEYS.CONTRIBUTIONS, {
      ikze: [],
      ike: [],
      updatedAt: new Date().toISOString(),
    }),
    transactions: readKey<Transaction[]>(KEYS.TRANSACTIONS, []),
  }
}

/** Persist the accounts array to localStorage. */
export function saveAccounts(accounts: Account[]): void {
  writeKey(KEYS.ACCOUNTS, accounts)
}

/** Persist the snapshots array to localStorage. */
export function saveSnapshots(snapshots: Snapshot[]): void {
  writeKey(KEYS.SNAPSHOTS, snapshots)
}

/** Persist the settings object to localStorage. */
export function saveSettings(settings: Settings): void {
  writeKey(KEYS.SETTINGS, settings)
}

/** Persist contribution tracking data to localStorage. */
export function saveContributions(contributions: ContributionTracking): void {
  writeKey(KEYS.CONTRIBUTIONS, contributions)
}

/** Persist the transactions array to localStorage. */
export function saveTransactions(transactions: Transaction[]): void {
  writeKey(KEYS.TRANSACTIONS, transactions)
}

/** Read the schema version from localStorage. */
export function getSchemaVersion(): SchemaVersion {
  return readKey<SchemaVersion>(KEYS.VERSION, {
    version: '1.0.0',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  })
}

/** Write the schema version to localStorage. */
export function saveSchemaVersion(version: SchemaVersion): void {
  writeKey(KEYS.VERSION, version)
}

/**
 * Migrate legacy snapshots:
 * 1. Remove the `realEstate` key from allocation (old schema remnant).
 * 2. Drop empty snapshots (totalValue === 0 AND accountValues is empty).
 *
 * Reads from localStorage, cleans in memory, writes back only if changed.
 */
export function migrateSnapshots(): void {
  const raw = localStorage.getItem(KEYS.SNAPSHOTS)
  if (!raw) return

  let snapshots: Snapshot[]
  try {
    snapshots = JSON.parse(raw) as Snapshot[]
  } catch {
    return
  }

  if (!Array.isArray(snapshots) || snapshots.length === 0) return

  let changed = false

  // Pass 1 — strip realEstate from allocation objects. A snapshot with no
  // allocation object is left as it is: throwing here blocks startup for the
  // whole store over one malformed record.
  const cleaned = snapshots.map((s) => {
    const alloc = s.allocation as Record<string, number> | undefined
    if (typeof alloc === 'object' && alloc !== null && 'realEstate' in alloc) {
      changed = true
      const { realEstate: _removed, ...rest } = alloc
      return { ...s, allocation: rest as Snapshot['allocation'] }
    }
    return s
  })

  // Pass 2 — remove empty snapshots (totalValue === 0 AND no account values)
  const filtered = cleaned.filter((s) => {
    const isEmpty =
      s.totalValue === 0 && Object.keys(s.accountValues ?? {}).length === 0
    if (isEmpty) changed = true
    return !isEmpty
  })

  if (changed) {
    saveSnapshots(filtered)
  }
}

/** The saved Overview insights; anything else under the key (e.g. the one-entry shape before #136) reads as none. */
export function getInsightCache(): InsightCache {
  const raw = readKey<unknown>(KEYS.INSIGHT_CACHE, null)
  const entries = raw && typeof raw === 'object' && Array.isArray((raw as InsightCache).entries)
    ? (raw as InsightCache).entries
    : []
  return { entries }
}

export function saveInsightCache(cache: InsightCache): void {
  writeCacheKey(KEYS.INSIGHT_CACHE, cache)
}

export function getDividendCache(): DividendCache | null {
  return readKey<DividendCache | null>(KEYS.DIVIDEND_CACHE, null)
}

export function saveDividendCache(cache: DividendCache): void {
  writeCacheKey(KEYS.DIVIDEND_CACHE, cache)
}

/**
 * The saved news, or null when there's none or it's in another shape (titles
 * only, before #134), so it's fetched again.
 */
export function getNewsCache(): NewsCache | null {
  const cache = readKey<NewsCache | null>(KEYS.NEWS_CACHE, null)
  const valid = !!cache && typeof cache.cachedAt === 'string' && Array.isArray(cache.entries) &&
    cache.entries.every((e) => Array.isArray(e?.headlines) &&
      e.headlines.every((h) => typeof h === 'object' && h !== null && typeof h.title === 'string' && typeof h.date === 'string'))
  return valid ? cache : null
}

export function saveNewsCache(cache: NewsCache): void {
  writeCacheKey(KEYS.NEWS_CACHE, cache)
}

/** An account's last insight, with the numbers it was written for. */
export type AccountInsightCache = {
  summary: string
  cachedAt: string
  accountId: string
  /** ISO week it was written in, e.g. "2026-W52"; it's shown until the week ends. */
  week: string
  totalValue: number
  totalReturn: number
  /** This year's IKE/IKZE limit and how much is used; null for other accounts. */
  limit: number | null
  contributed: number | null
}

export function getAccountInsightCache(accountId: string): AccountInsightCache | null {
  return readKey<AccountInsightCache | null>(`ft_account_insight_${accountId}`, null)
}

export function saveAccountInsightCache(accountId: string, cache: AccountInsightCache): void {
  writeCacheKey(`ft_account_insight_${accountId}`, cache)
}

export type NoDivCache = {
  tickers: Record<string, string> // eodhdTicker → ISO date when 404 was recorded
}

export function getNoDivCache(): NoDivCache {
  return readKey<NoDivCache>(KEYS.NO_DIV_CACHE, { tickers: {} })
}

export function saveNoDivCache(cache: NoDivCache): void {
  writeCacheKey(KEYS.NO_DIV_CACHE, cache)
}

/** Official IKE/IKZE limits looked up for years Vestly doesn't ship with, and when a lookup last failed. */
export type OfficialLimitsCache = {
  years: Record<number, OfficialLimits>
  failedAt: Record<number, string>
}

export function getOfficialLimitsCache(): OfficialLimitsCache {
  const cache = readKey<Partial<OfficialLimitsCache> | null>(KEYS.OFFICIAL_LIMITS, null)
  return { years: cache?.years ?? {}, failedAt: cache?.failedAt ?? {} }
}

export function saveOfficialLimitsCache(cache: OfficialLimitsCache): void {
  writeCacheKey(KEYS.OFFICIAL_LIMITS, cache)
}

/** Initialize the store with defaults if nothing exists in localStorage. */
export function initializeStore(): void {
  if (localStorage.getItem(KEYS.VERSION) === null) {
    const now = new Date().toISOString()
    const hasExistingData =
      localStorage.getItem(KEYS.ACCOUNTS) !== null ||
      localStorage.getItem(KEYS.TRANSACTIONS) !== null

    // Stamp 2.0.0 — NOT 1.0.0 — so the 1→2 migration, which resets the
    // transaction log, can never run here. This matters when the version key
    // was lost (partial localStorage corruption) while real data survived;
    // stamping 1.0.0 would wipe ft_transactions on the next launch. The
    // idempotent 2→3 settings backfill still applies below.
    saveSchemaVersion({ version: '2.0.0', createdAt: now, updatedAt: now })

    if (!hasExistingData) {
      saveAccounts([])
      saveSnapshots([])
      saveSettings(DEFAULT_SETTINGS)
      saveContributions({
        ikze: [],
        ike: [],
        updatedAt: now,
      })
    }
  }

  // Run migrations on existing data
  migrateSnapshots()

  // Run schema version migrations
  const store = getStore()
  const migrated = migrateIfNeeded(store)
  if (migrated.version.version !== store.version.version) {
    saveSchemaVersion(migrated.version)
    saveTransactions(migrated.transactions)
    saveSettings(migrated.settings)
    // Accounts are persisted too — the 3→4 iconId rename rewrites them, and
    // without this the migrated value is computed and then thrown away.
    saveAccounts(migrated.accounts)
  }

  removeOldKeys()
  migrateExchangeCodes()
}

/**
 * eMakler's own list of imported orders, from before they were read from the
 * transaction log (#105). Removed on start.
 */
const OLD_EMAKLER_ORDER_KEYS = 'ft_emakler_order_keys'

/**
 * Earlier price caches: one that was never written to, and the one from before
 * holdings had their own price currency (see priceFetcher's CACHE_KEY).
 */
const OLD_PRICE_CACHE_KEYS = ['ft_price_cache', 'ft_price_cache_v2']

/** Remove keys earlier versions wrote that nothing reads any more, so they don't take up space. */
function removeOldKeys(): void {
  try {
    for (const key of OLD_PRICE_CACHE_KEYS) localStorage.removeItem(key)
    localStorage.removeItem(OLD_EMAKLER_ORDER_KEYS)
    removeOldHistoricalPriceKeys()
  } catch {
    // Storage unavailable: nothing to remove.
  }
}

/**
 * Rewrite exchange codes earlier versions stored (XTB's "DE" → XETRA), and
 * drop the cached price history of the holdings that changed so it's fetched
 * again from the right market. Runs on every start; writes only what changed.
 */
function migrateExchangeCodes(): void {
  const store = getStore()
  const { store: migrated, changedHoldingIds } = migrateLegacyExchangeCodes(store)
  if (migrated === store) return
  if (migrated.accounts !== store.accounts) saveAccounts(migrated.accounts)
  if (migrated.transactions !== store.transactions) saveTransactions(migrated.transactions)
  if (migrated.settings !== store.settings) saveSettings(migrated.settings)

  if (changedHoldingIds.length === 0) return
  const history = loadHistoricalPricesCache()
  if (!history) return
  const changed = new Set(changedHoldingIds)
  const kept = history.histories.filter((h) => !changed.has(h.holdingId))
  if (kept.length !== history.histories.length) saveHistoricalPricesCache({ ...history, histories: kept })
}
