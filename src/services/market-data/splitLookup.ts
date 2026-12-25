import type { Account, HistoricalPricesCache, Transaction } from '@/types'
import { positionKey } from '@/domain/calculations'
import { isPricedExchange } from '@/domain/exchanges'
import { holdingPositionKey } from '@/domain/closePosition'
import type { SplitLookup } from '@/domain/splits'
import { transactionDay } from '@/domain/transactionDay'
import { isProviderOn, type ProviderSettings } from '@/services/providers'
import { loadHistoricalPricesCache } from '@/storage/historicalPriceStorage'
import { loadSplitLookups, saveSplitLookups } from '@/storage/splitStorage'
import { fetchEodhdSplits, fetchYahooSplits } from './yahooHistorical'
import { toEODHDTicker } from './tickerUtils'

/** A stock whose splits aren't known since `from`: see {@link stocksToLookUp}. */
export type SplitStock = {
  /** Its position key (`positionKey`): the ticker, uppercased. */
  key: string
  ticker: string
  exchange: string
  /** `yyyy-MM-dd`: its first row, or its holding's purchase date when it has none. */
  from: string
}

const TRADE_TYPES = new Set<Transaction['type']>(['buy', 'sell', 'send', 'receive'])

/** Crypto has no splits; its holdings and rows are on the `CC` exchange. */
const CRYPTO_EXCHANGE = 'CC'

/**
 * The stocks the position walk needs splits for that nobody knows yet (#124):
 * every stock or ETF with a ticker on a market we know, held, closed or only in
 * the transaction log, whose splits since its first row are neither in a
 * cached price history (a holding's history covers its purchase date on) nor
 * looked up before.
 *
 * A closed stock needs one lookup: a split after it was sold changes every
 * row by the same ratio, so it changes nothing. An open stock with a history
 * gets later splits with its daily catch-up.
 *
 * `extra` adds stocks that aren't in the accounts or the log yet, e.g. the
 * holdings an eMakler import is about to add (#128).
 */
export function stocksToLookUp(
  accounts: Account[],
  transactions: Transaction[],
  historicalPrices: HistoricalPricesCache | null | undefined,
  lookups: Readonly<Record<string, SplitLookup>>,
  extra: readonly SplitStock[] = [],
): SplitStock[] {
  const stocks = new Map<string, SplitStock>()
  const note = (key: string | undefined, ticker: string | undefined, exchange: string | undefined, day: string) => {
    if (!key || key.startsWith('#') || !ticker || !isPricedExchange(exchange) || exchange === CRYPTO_EXCHANGE) return
    const known = stocks.get(key)
    if (!known) stocks.set(key, { key, ticker, exchange, from: day })
    else if (day < known.from) known.from = day
  }

  const historyOf = new Map((historicalPrices?.histories ?? []).map((h) => [h.holdingId, h]))
  /** The earliest day a cached history covers the splits of, by position key. */
  const coveredFrom = new Map<string, string>()
  for (const account of accounts) {
    for (const h of [...account.holdings, ...(account.closedHoldings ?? [])]) {
      if (h.isSynthetic || (h.category !== 'stock' && h.category !== 'etf')) continue
      const key = holdingPositionKey(h)
      note(key, h.ticker, h.exchange, h.purchaseDate)
      if (historyOf.get(h.id)?.splits) {
        const known = coveredFrom.get(key)
        if (!known || h.purchaseDate < known) coveredFrom.set(key, h.purchaseDate)
      }
    }
  }
  for (const t of transactions) {
    if (TRADE_TYPES.has(t.type) && t.quantity) note(positionKey(t), t.ticker, t.exchange, transactionDay(t))
  }
  for (const s of extra) note(s.key, s.ticker, s.exchange, s.from)

  return [...stocks.values()].filter((s) => {
    const fromHistory = coveredFrom.get(s.key)
    const fromLookup = lookups[s.key]?.from
    return !(fromHistory && fromHistory <= s.from) && !(fromLookup && fromLookup <= s.from)
  })
}

/** When a stock's lookup last failed, so a failing provider isn't asked again on every render. */
const failedAt = new Map<string, number>()
const RETRY_AFTER_MS = 60 * 60 * 1000

/**
 * Look up the splits of `stocks` and save them (`ft_stock_splits`), one stock
 * at a time: Yahoo first when it is on (free, no daily limit), then EODHD,
 * whose free plan has 20 requests a day. A stock neither can answer for isn't
 * saved, and is tried again after an hour; until then its rows count as they
 * are, as before #124. Returns what was found.
 */
export async function lookUpSplits(stocks: SplitStock[], settings: ProviderSettings): Promise<Record<string, SplitLookup>> {
  const found: Record<string, SplitLookup> = {}
  for (const stock of stocks) {
    if (Date.now() - (failedAt.get(stock.key) ?? -Infinity) < RETRY_AFTER_MS) continue
    const splits = await lookUpOne(stock, settings)
    if (splits) found[stock.key] = { splits, from: stock.from, checkedAt: new Date().toISOString() }
    else failedAt.set(stock.key, Date.now())
  }
  saveSplitLookups(found)
  return found
}

async function lookUpOne(stock: SplitStock, settings: ProviderSettings) {
  if (isProviderOn(settings, 'yahoo')) {
    try {
      return await fetchYahooSplits(stock.ticker, stock.exchange, stock.from)
    } catch {
      // EODHD next
    }
  }
  if (isProviderOn(settings, 'eodhd')) {
    try {
      return await fetchEodhdSplits(toEODHDTicker(stock.ticker, stock.exchange), settings.priceProvider.apiKey!, stock.from)
    } catch {
      // neither: tried again later
    }
  }
  return null
}

/**
 * Look up the splits of every stock in `accounts` and `transactions` that
 * nobody knows yet (see {@link stocksToLookUp}). An import calls this before
 * it works out holdings from its rows, so a split before them counts (#124);
 * `extra` as in `stocksToLookUp`. Never throws.
 */
export async function lookUpMissingSplits(
  accounts: Account[],
  transactions: Transaction[],
  settings: ProviderSettings,
  extra: readonly SplitStock[] = [],
): Promise<void> {
  const stocks = stocksToLookUp(accounts, transactions, loadHistoricalPricesCache(), loadSplitLookups(), extra)
  if (stocks.length > 0) await lookUpSplits(stocks, settings)
}

/** For tests: forget the failed lookups. */
export function resetSplitLookupFailures(): void {
  failedAt.clear()
}
