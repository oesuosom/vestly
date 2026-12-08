import type { Account, HistoricalPricesCache, StockSplit, Transaction } from '@/types'
import { holdingPositionKey } from './closePosition'
import { accountPositionLots } from './historicalQuantity'
import { transactionDay } from './transactionDay'

/**
 * How many shares one share held at the end of `day` is today: the product of
 * the ratios of every split after that day. 1 when there were none.
 */
export function splitFactorAfter(splits: readonly StockSplit[], day: string): number {
  return splits.reduce((factor, s) => (s.date > day ? factor * s.ratio : factor), 1)
}

/**
 * The transactions with every buy, sale, send and receive of a split stock
 * counted in today's share count (#123): a row dated before a split has its
 * quantity multiplied by the split's ratio. No import records a split, so
 * without this a holding's rows give the old share count after one, while
 * its prices (split-adjusted) and its recorded quantity are in the new one.
 *
 * A position's splits are those of its lots' cached histories (see
 * `HoldingPriceHistory.splits`). Amounts are left as they are, and so is every
 * row of a position without splits; the array is returned as it is when no
 * row changes.
 */
export function splitAdjustedTransactions(
  accounts: Account[],
  transactions: Transaction[],
  historicalPrices: HistoricalPricesCache | null | undefined,
): Transaction[] {
  const splitsByHolding = new Map<string, StockSplit[]>()
  for (const h of historicalPrices?.histories ?? []) {
    if (h.splits && h.splits.length > 0) splitsByHolding.set(h.holdingId, h.splits)
  }
  if (splitsByHolding.size === 0) return transactions

  const factors = new Map<string, number>()
  for (const account of accounts) {
    for (const { holdings, rows } of accountPositionLots(account, transactions)) {
      // Lots of one position are the same stock: each split once, by its date.
      const byDate = new Map<string, StockSplit>()
      for (const h of holdings) for (const s of splitsByHolding.get(h.id) ?? []) byDate.set(s.date, s)
      if (byDate.size === 0) continue
      const splits = [...byDate.values()]
      for (const t of rows) {
        if (t.quantity === undefined) continue
        const factor = splitFactorAfter(splits, transactionDay(t))
        if (factor !== 1) factors.set(t.id, factor)
      }
    }
  }
  if (factors.size === 0) return transactions
  return transactions.map((t) => {
    const factor = factors.get(t.id)
    return factor === undefined ? t : { ...t, quantity: t.quantity! * factor }
  })
}

/**
 * Every stock's splits, by position key (`positionKey`: the ticker,
 * uppercased). The position walk counts a row before a split in today's share
 * count with it (#124); see `buildSplitBook` for where they come from.
 */
export type SplitBook = ReadonlyMap<string, readonly StockSplit[]>

export const NO_SPLITS: SplitBook = new Map()

/** A position's splits from the book; none for a position key it doesn't know (bond lots, `#id` keys). */
export function splitsOf(book: SplitBook, key: string | undefined): readonly StockSplit[] {
  return (key && book.get(key)) || []
}

/**
 * A stock's splits, as looked up on their own (see `lookUpSplits`): those
 * after `from`, oldest first. Saved per position key in `ft_stock_splits`.
 */
export type SplitLookup = {
  splits: StockSplit[]
  /** `yyyy-MM-dd`: the lookup covers splits after this day. */
  from: string
  /** When it was looked up (ISO). */
  checkedAt: string
}

/**
 * The split book: every stock's splits, from the cached price history of its
 * open holdings and from the splits looked up on their own (for a stock
 * bought in an import before it has a history, or a closed holding, which
 * never fetches one). A stock's splits from both are joined, each split once
 * by its date. Keys come from the holdings (`holdingPositionKey`), so a
 * history counts for every lot of its position, closed lots included.
 */
export function buildSplitBook(
  accounts: Account[],
  historicalPrices: HistoricalPricesCache | null | undefined,
  lookups: Readonly<Record<string, SplitLookup>>,
): SplitBook {
  const byKey = new Map<string, Map<string, StockSplit>>()
  const add = (key: string, splits: readonly StockSplit[]) => {
    if (splits.length === 0) return
    const byDate = byKey.get(key) ?? new Map<string, StockSplit>()
    for (const s of splits) byDate.set(s.date, s)
    byKey.set(key, byDate)
  }

  const keyOfHolding = new Map<string, string>()
  for (const account of accounts) {
    for (const h of [...account.holdings, ...(account.closedHoldings ?? [])]) {
      if (!h.isSynthetic) keyOfHolding.set(h.id, holdingPositionKey(h))
    }
  }
  for (const h of historicalPrices?.histories ?? []) {
    const key = keyOfHolding.get(h.holdingId)
    if (key && h.splits) add(key, h.splits)
  }
  for (const [key, lookup] of Object.entries(lookups)) add(key, lookup.splits)

  const book = new Map<string, StockSplit[]>()
  for (const [key, byDate] of byKey) book.set(key, [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)))
  return book
}
