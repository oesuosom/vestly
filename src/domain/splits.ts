import type { Account, HistoricalPricesCache, StockSplit, Transaction } from '@/types'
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
