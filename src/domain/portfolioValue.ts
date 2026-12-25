import { differenceInDays, parseISO } from 'date-fns'
import type { Account, HistoricalPricesCache, Holding, HoldingPricePoint, Transaction } from '@/types'
import { computeAccountCashBalance } from './calculations'
import { hasListing } from './exchanges'
import { accountQuantitiesAtDate } from './historicalQuantity'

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
 * Straight line from the purchase price on the purchase date to the first
 * price in the holding's series, for a day before that series starts.
 */
function getPriceBeforeSeries(
  holding: { purchasePrice: number; purchaseDate: string },
  first: HoldingPricePoint,
  date: string,
): number {
  const totalDays = differenceInDays(parseISO(first.date), parseISO(holding.purchaseDate))
  if (totalDays <= 0) return first.pricePLN
  const t = Math.max(0, Math.min(1, differenceInDays(parseISO(date), parseISO(holding.purchaseDate)) / totalDays))
  return holding.purchasePrice + (first.pricePLN - holding.purchasePrice) * t
}

/** Whether a holding's prices come from fetched market data (a ticker, or crypto). */
const hasMarketPrices = (holding: Holding) =>
  holding.category === 'crypto' || hasListing(holding)

/**
 * What a day is worth:
 * - `empty`: no holdings were active on that day.
 * - `value`: the total. `estimated` when a holding that normally has market
 *   prices (crypto, or a ticker) has none that day and was valued by a straight
 *   line instead: crypto before its price history starts, a stock or ETF whose
 *   history is missing or starts later, or a closed one without cached prices.
 *   Bonds and holdings without a ticker are always valued by a straight line,
 *   which is how Vestly values them, so they never make a day estimated.
 *   `pricedFrom` is the latest
 *   day an estimated holding's series starts, when every estimated holding has
 *   one: from then on, those holdings have real prices.
 */
export type PortfolioDayValue =
  | { kind: 'value'; value: number; estimated: boolean; pricedFrom?: string }
  | { kind: 'empty' }

/**
 * Compute the total portfolio value for a given date.
 * Uses cached market prices when available, falls back to linear interpolation per holding.
 * Crypto before its price series starts (CoinGecko only goes back a year) is a
 * straight line from its purchase price to the first price in the series, so
 * the day isn't a total without it. Crypto with no series yet (still loading)
 * is left out until it arrives.
 * A holding's units on the day come from `accountQuantitiesAtDate`: its rows,
 * counted once per position even when several lots share a ticker.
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
  let estimated = false
  let pricedFrom: string | undefined
  let seriesForAll = true

  function markEstimated(seriesStart: string | undefined) {
    estimated = true
    if (seriesStart === undefined) seriesForAll = false
    else if (pricedFrom === undefined || seriesStart > pricedFrom) pricedFrom = seriesStart
  }

  function addHolding(holding: Holding, quantities: Map<string, number>) {
    if (skip?.has(holding.id)) return
    if (date < holding.purchaseDate) return
    if (holding.closedAt && date >= holding.closedAt) return

    const qty = quantities.get(holding.id) ?? 0
    if (qty === 0) return

    const prices = historiesMap?.get(holding.id)
    const series = prices !== undefined && prices.length > 0 ? prices : undefined
    // Bonds and holdings without a ticker are always valued by a straight
    // line: that's how they're valued, not a missing price, so never estimated.
    const marketPriced = hasMarketPrices(holding)
    let price = series ? getPriceAt(series, date) : undefined
    if (price !== undefined) {
      // A market price (or a bond's straight-line series): nothing to mark.
    } else if (holding.closedAt) {
      price = getInterpolatedPrice(holding, date, parseISO(holding.closedAt))
      if (marketPriced) markEstimated(series?.[0].date)
    } else if (holding.category === 'crypto') {
      // No series yet (still loading): left out until it arrives.
      if (!series) return
      price = getPriceBeforeSeries(holding, series[0], date)
      markEstimated(series[0].date)
    } else {
      price = getInterpolatedPrice(holding, date, today)
      if (marketPriced) markEstimated(series?.[0].date)
    }

    total += price * qty
    hasAny = true
  }

  for (const account of accounts) {
    // Lots of the same ticker share its rows: counted once, split between them.
    const quantities = accountQuantitiesAtDate(account, transactions, date)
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
      addHolding(holding, quantities)
    }
    for (const holding of account.closedHoldings ?? []) addHolding(holding, quantities)
  }
  if (!hasAny) return { kind: 'empty' }
  return estimated
    ? { kind: 'value', value: total, estimated, ...(seriesForAll && pricedFrom ? { pricedFrom } : {}) }
    : { kind: 'value', value: total, estimated }
}

/**
 * `portfolioDayValue` as a number: undefined when no holdings were active on
 * that date.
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
