import { differenceInDays, parseISO } from 'date-fns'
import type { Account, HistoricalPricesCache, Holding, HoldingPricePoint, Transaction } from '@/types'
import { computeAccountCashBalance } from './calculations'
import { quantityAtDate } from './historicalQuantity'

function getPriceAt(prices: HoldingPricePoint[], date: string): number | undefined {
  let lo = 0
  let hi = prices.length - 1
  let result: number | undefined
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (prices[mid].date <= date) {
      result = prices[mid].pricePLN
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return result
}

/**
 * Straight line from the purchase price on the purchase date to the current
 * price on `end` — today for an open holding, the close date for a closed one
 * (whose current price is the last one known before it was sold).
 */
function getInterpolatedPrice(
  holding: { purchasePrice: number; currentPrice: number; purchaseDate: string },
  date: string,
  end: Date,
): number {
  const purchaseDate = parseISO(holding.purchaseDate)
  const queryDate = parseISO(date)
  const totalDays = differenceInDays(end, purchaseDate)
  if (totalDays <= 0) return holding.currentPrice
  const daysSince = differenceInDays(queryDate, purchaseDate)
  const t = Math.max(0, Math.min(1, daysSince / totalDays))
  return holding.purchasePrice + (holding.currentPrice - holding.purchasePrice) * t
}

/**
 * What a day is worth, and why there is no value when there isn't one:
 * - `empty`: no holdings were active on that day.
 * - `unpriced`: an open crypto holding with a positive quantity has a price
 *   series that starts after that day (CoinGecko only goes back a year). Any
 *   total would leave it out, so the day has no value rather than a partial one.
 */
export type PortfolioDayValue =
  | { kind: 'value'; value: number }
  | { kind: 'empty' }
  | { kind: 'unpriced' }

/**
 * Compute an estimated total portfolio value for a given date.
 * Uses cached market prices when available, falls back to linear interpolation per holding.
 * Crypto holdings are never interpolated (too volatile): an open one whose
 * price series starts after `date` makes the whole day `unpriced`, not a total
 * without it. One with no series yet (still loading) is left out.
 * Closed holdings count on the days before their close date, the same way, except that
 * with no cached prices they are interpolated up to the close date, crypto included:
 * both ends of the line are known.
 * Holdings in `skip` are left out entirely — the chart passes the ones without
 * price history so they aren't drawn as a straight line.
 */
export function portfolioDayValue(
  date: string,
  accounts: Account[],
  transactions: Transaction[],
  historiesMap: Map<string, HoldingPricePoint[]> | null,
  today: Date,
  skip?: ReadonlySet<string>,
): PortfolioDayValue {
  let total = 0
  let hasAny = false
  let unpriced = false

  function addHolding(account: Account, holding: Holding) {
    if (skip?.has(holding.id)) return
    if (date < holding.purchaseDate) return
    if (holding.closedAt && date >= holding.closedAt) return

    const qty = quantityAtDate(holding, account.id, transactions, date)
    if (qty === 0) return

    const prices = historiesMap?.get(holding.id)
    const hasSeries = prices !== undefined && prices.length > 0
    let price = hasSeries ? getPriceAt(prices, date) : undefined
    if (price === undefined) {
      if (holding.closedAt) {
        price = getInterpolatedPrice(holding, date, parseISO(holding.closedAt))
      } else {
        if (holding.category === 'crypto') {
          // Its series starts later than this day: the day has no value.
          // With no series at all (still loading) it is left out as before,
          // until the series arrives and the line is redrawn.
          if (hasSeries && qty > 0) unpriced = true
          return
        }
        price = getInterpolatedPrice(holding, date, today)
      }
    }

    total += price * qty
    hasAny = true
  }

  for (const account of accounts) {
    for (const holding of account.holdings) {
      // Synthetic cash: derive the balance from transactions up to this date so
      // historical values reflect the actual cash on that day, not the current balance.
      if (holding.isSynthetic && holding.category === 'cash') {
        const balance = computeAccountCashBalance(transactions, account.id, date)
        if (balance !== 0) {
          total += balance
          hasAny = true
        }
        continue
      }
      if (holding.isSynthetic) continue
      addHolding(account, holding)
    }
    for (const holding of account.closedHoldings ?? []) addHolding(account, holding)
  }
  if (unpriced) return { kind: 'unpriced' }
  return hasAny ? { kind: 'value', value: total } : { kind: 'empty' }
}

/**
 * `portfolioDayValue` as a number: undefined when no holdings were active on
 * that date, or when an open holding has no price that day (see above).
 */
export function computePortfolioAt(
  date: string,
  accounts: Account[],
  transactions: Transaction[],
  historiesMap: Map<string, HoldingPricePoint[]> | null,
  today: Date,
  skip?: ReadonlySet<string>,
): number | undefined {
  const day = portfolioDayValue(date, accounts, transactions, historiesMap, today, skip)
  return day.kind === 'value' ? day.value : undefined
}

/** Build the historiesMap index expected by computePortfolioAt from a HistoricalPricesCache. */
export function buildHistoriesMap(
  historicalPrices: HistoricalPricesCache | null | undefined,
): Map<string, HoldingPricePoint[]> | null {
  return historicalPrices
    ? new Map(historicalPrices.histories.map((h) => [h.holdingId, h.prices]))
    : null
}
