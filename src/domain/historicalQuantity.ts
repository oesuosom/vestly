import type { Account, Holding, Transaction } from '@/types'
import { holdingPositionKey } from './closePosition'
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
 *
 * Counts every matching row towards this one holding: for an account with
 * several lots of the same ticker, use `accountQuantitiesAtDate`, which
 * splits them.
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

/**
 * The holdings of one position in an account (see `holdingPositionKey`): one
 * holding, or several lots of the same ticker (two open lots added by hand,
 * or a closed lot and a newer open one), with the rows the chart counts for
 * them, oldest first. Lots of a position share its rows, so the rows are
 * counted once and split between the lots (see `lotQuantities`).
 */
export type PositionLots = { holdings: Holding[]; rows: Transaction[] }

/** The rows of a position's lots (see `holdingRows`), each once, oldest first. */
export function lotRows(holdings: Holding[], accountId: string, transactions: Transaction[]): Transaction[] {
  const rows = holdings.length === 1
    ? holdingRows(holdings[0], accountId, transactions)
    : [...new Map(holdings.flatMap((h) => holdingRows(h, accountId, transactions)).map((t) => [t.id, t])).values()]
  return rows
    .map((t) => ({ t, day: t.date.slice(0, 10) }))
    .sort((a, b) => a.day.localeCompare(b.day))
    .map(({ t }) => t)
}

/**
 * The account's non-synthetic holdings, open and closed, grouped into
 * positions. A bond lot, and a holding with neither a ticker nor a name that
 * reads as one, is always a position of its own.
 */
export function accountPositionLots(account: Account, transactions: Transaction[]): PositionLots[] {
  const groups = new Map<string, Holding[]>()
  for (const holding of [...account.holdings, ...(account.closedHoldings ?? [])]) {
    if (holding.isSynthetic) continue
    const key = holdingPositionKey(holding)
    const group = groups.get(key)
    if (group) group.push(holding)
    else groups.set(key, [holding])
  }
  return [...groups.values()].map((holdings) => ({ holdings, rows: lotRows(holdings, account.id, transactions) }))
}

/** Whether the chart values a holding on `date`: from its purchase date to the day before it was closed. */
export function isLotActive(holding: Holding, date: string): boolean {
  return date >= holding.purchaseDate && !(holding.closedAt && date >= holding.closedAt)
}

/**
 * What each lot of a position holds on `date`, from the position's rows dated
 * that day or earlier, counted once:
 *
 * - One lot: `quantityFromRows`, exactly as for any single holding.
 * - Several: the rows' net units are split between the lots the chart values
 *   that day (`isLotActive`) in proportion to their recorded quantities (equally
 *   when those are all 0), so each lot keeps its own purchase price and date. A
 *   lot that isn't there yet, or was already closed, gets none. With no rows
 *   yet, or rows that net below zero, each lot falls back to its own recorded
 *   quantity, as a single holding would.
 *
 * `rowShare` is the part of the rows' units a lot stands for: its share of the
 * split, or, on a day no lot is valued, its share among all of them. The shares
 * add up to 1, so the rows' units are accounted for once (see
 * `unexplainedPositionFlows`).
 */
export function lotQuantities(
  holdings: Holding[],
  rowsUpToDate: Transaction[],
  date: string,
): Map<string, { quantity: number; rowShare: number }> {
  if (holdings.length === 1) {
    return new Map([[holdings[0].id, { quantity: quantityFromRows(holdings[0], rowsUpToDate), rowShare: 1 }]])
  }
  const active = holdings.filter((h) => isLotActive(h, date))
  const sharing = active.length > 0 ? active : holdings
  const weight = sharing.reduce((sum, h) => sum + Math.max(0, h.quantity), 0)
  const net = rowsUpToDate.reduce((sum, t) => sum + rowQuantityDelta(t), 0)
  const ownQuantity = rowsUpToDate.length === 0 || net < 0
  const result = new Map<string, { quantity: number; rowShare: number }>()
  for (const h of holdings) {
    const rowShare = !sharing.includes(h) ? 0 : weight > 0 ? Math.max(0, h.quantity) / weight : 1 / sharing.length
    const quantity = !active.includes(h) ? 0 : ownQuantity ? h.quantity : net * rowShare
    result.set(h.id, { quantity, rowShare })
  }
  return result
}

/**
 * What every non-synthetic holding of the account (open and closed) holds on
 * `date`, by holding id. Like `quantityAtDate` for each, except that lots of
 * the same position share its rows instead of each counting all of them (see
 * `lotQuantities`). A lot of several that the chart doesn't value that day is 0.
 */
export function accountQuantitiesAtDate(account: Account, transactions: Transaction[], date: string): Map<string, number> {
  const result = new Map<string, number>()
  for (const { holdings, rows } of accountPositionLots(account, transactions)) {
    const upTo = rows.filter((t) => t.date.slice(0, 10) <= date)
    for (const [id, { quantity }] of lotQuantities(holdings, upTo, date)) result.set(id, quantity)
  }
  return result
}
