import type { Holding, Transaction } from '@/types'
import { staticLookupInstrument } from './instrumentLookup'

/** Lowercase, trim and collapse runs of whitespace, so "  Apple   Inc " equals "apple inc". */
function normalizeName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase()
}

/**
 * The transactions the chart counts towards a holding's quantity, on any day:
 * the ones `quantityAtDate` sums. Matching rules (in priority order), within
 * the holding's account:
 *   1. a bond buy or sale linked to a holding (`bond_holding` with
 *      `relatedHoldingId`): that holding only
 *   2. ticker match (case-insensitive)
 *   3. a row without a ticker whose instrument name resolves to the holding's
 *      ticker (static lookup)
 *   4. instrument name match: the whole name, ignoring case and extra spaces.
 *      Not a substring, so "Apple" does not pick up "Apple Hospitality REIT".
 */
export function holdingRows(holding: Holding, accountId: string, transactions: Transaction[]): Transaction[] {
  return transactions.filter((t) => {
    if (t.accountId !== accountId) return false

    // Bond buy transactions carry an explicit holdingId — match only to their own holding.
    // Without this, two bond holdings with the same name (e.g. two ED00535 series purchased
    // in different months) both pick up all transactions for that name, inflating quantities.
    if (t.source === 'bond_holding' && t.relatedHoldingId) {
      return t.relatedHoldingId === holding.id
    }

    // Primary: match by ticker
    if (holding.ticker && t.ticker) {
      return t.ticker.toUpperCase() === holding.ticker.toUpperCase()
    }

    // Secondary: holding has ticker but transaction pre-dates ticker resolution —
    // resolve instrument name → ticker via static lookup (same map used by xtbParser)
    if (holding.ticker && !t.ticker && t.instrument) {
      const resolved = staticLookupInstrument(t.instrument)
      if (resolved) {
        return resolved.ticker.toUpperCase() === holding.ticker.toUpperCase()
      }
    }

    // Fallback: match by instrument name
    if (t.instrument && holding.name) {
      return normalizeName(t.instrument) === normalizeName(holding.name)
    }

    return false
  })
}

/** Units a row adds to (buy, receive) or takes from (sell, send) a holding's quantity. */
export function rowQuantityDelta(t: Transaction): number {
  if (t.type === 'buy' || t.type === 'receive') return t.quantity ?? 0
  if (t.type === 'sell' || t.type === 'send') return -(t.quantity ?? 0)
  return 0
}

/**
 * The quantity `quantityAtDate` gives for a holding, from its rows dated that
 * day or earlier (see `holdingRows`): their net units, or the holding's
 * recorded quantity when there are none, or when they net below zero.
 */
export function quantityFromRows(holding: Holding, rowsUpToDate: Transaction[]): number {
  // No matching transactions → use the holding's recorded quantity as-is
  if (rowsUpToDate.length === 0) return holding.quantity
  const qty = rowsUpToDate.reduce((sum, t) => sum + rowQuantityDelta(t), 0)
  // If qty is negative, transaction history is incomplete (e.g. sells imported
  // without the corresponding buys). Fall back to the holding's recorded quantity
  // rather than clamping to zero and showing a false gap in the chart.
  return qty < 0 ? holding.quantity : qty
}

/**
 * Compute the quantity of a holding actually held at a given date,
 * reconstructed from imported transaction history (see `holdingRows`).
 *
 * If no transactions match this holding (e.g. manually-entered holding
 * with no import history), falls back to `holding.quantity`.
 */
export function quantityAtDate(
  holding: Holding,
  accountId: string,
  transactions: Transaction[],
  date: string,
): number {
  const relevant = holdingRows(holding, accountId, transactions).filter((t) => t.date.slice(0, 10) <= date)
  return quantityFromRows(holding, relevant)
}
