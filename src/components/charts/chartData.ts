import { addDays, addMonths, format, parseISO, startOfMonth, subMonths } from 'date-fns'
import type { Account, DateRange, HistoricalPricesCache, Holding, HoldingPricePoint, Snapshot, Transaction } from '@/types'
import { affectsCash, getHoldingValue, getTotalValue } from '@/domain/calculations'
import { buildHistoriesMap, portfolioDayValue } from '@/domain/portfolioValue'
import { accountPositionLots, isLotActive, lotQuantities, lotRows, rowQuantityDelta, type PositionLots } from '@/domain/historicalQuantity'
import type { HistoryCoverage } from '@/domain/historyCoverage'
import { withSoldPositions } from '@/domain/soldPositions'
import { pairTradeFees } from '@/domain/tradeFees'
import { splitAdjustedTransactions } from '@/domain/splits'
import { isAdjustmentRow } from '@/importers/revolutStatementImport'
import { todayISO } from '@/utils/today'

export type ChartPoint = {
  date: string
  totalValue: number | undefined
  /**
   * Set when the value is a straight line between the values on two anchor
   * days (snapshots or today), `t` of the way from `from` to `to`. Money moved
   * in or out between them is spread along that line too, not a step, and
   * `rangeChange` needs to know that to leave it out.
   */
  between?: { from: string; to: string; t: number }
  /**
   * Set when a holding that normally has market prices had none that day and
   * was valued by a straight line (crypto before its price history starts, a
   * stock whose history is missing or starts later). Bonds and holdings without
   * a ticker don't count: a straight line is how they're valued. Snapshots and
   * today's live value are never estimated.
   */
  estimated?: true
  /** On an estimated point: the first day after it whose value isn't estimated. */
  pricedFrom?: string
}

export type ChartDataInput = {
  snapshots: Snapshot[]
  accounts: Account[]
  transactions: Transaction[]
  dateRange: DateRange
  historicalPrices?: HistoricalPricesCache
  /** See PortfolioAreaChart's `coverage` prop. */
  coverage?: HistoryCoverage
}

function getCutoffDate(range: DateRange): string | null {
  switch (range) {
    case '1M':
      return format(subMonths(new Date(), 1), 'yyyy-MM-dd')
    case '3M':
      return format(subMonths(new Date(), 3), 'yyyy-MM-dd')
    case '6M':
      return format(subMonths(new Date(), 6), 'yyyy-MM-dd')
    case '1Y':
      return format(subMonths(new Date(), 12), 'yyyy-MM-dd')
    case 'ALL':
      return null
  }
}

/**
 * What the chart says when it has nothing to draw: no points at all, or a
 * single one (a line needs two). Null when there's a line to draw.
 */
export function emptyChartMessage(points: ChartPoint[]): { title: string; body: string } | null {
  if (points.length === 0) {
    return {
      title: 'No chart data yet',
      body: 'Add transactions or open the app daily to start building your portfolio history.',
    }
  }
  if (points.length < 2) {
    return {
      title: 'Not enough history yet',
      body: 'Your chart will appear once you have more than one data point.',
    }
  }
  return null
}

export function isShortRange(range: DateRange): boolean {
  return range === '1M' || range === '3M' || range === '6M'
}

/**
 * Build a sorted, deduplicated list of dates from `startDate` through today,
 * then merge in any snapshot dates.
 *
 * For 1M/3M/6M/1Y: daily ticks so the chart has a continuous line even on days
 * the app was never opened. For ALL: monthly ticks to keep the view clean,
 * plus the start date and today, so the line starts on the first day with data
 * and ends today (and draws as soon as the history spans two days).
 */
function buildTimeline(startDate: string, dateRange: DateRange): string[] {
  const dates = new Set<string>()
  const today = new Date()

  if (dateRange === 'ALL') {
    const start = parseISO(startDate)
    if (start <= today) {
      dates.add(format(start, 'yyyy-MM-dd'))
      dates.add(todayISO())
    }
    // Monthly ticks on the 1st, none before the start date (no data there yet)
    let cursor = startOfMonth(start)
    while (cursor <= today) {
      if (cursor >= start) dates.add(format(cursor, 'yyyy-MM-dd'))
      cursor = addMonths(cursor, 1)
    }
  } else {
    // Daily ticks — fills every calendar day for 1M / 3M / 6M / 1Y
    let cursor = parseISO(startDate)
    while (cursor <= today) {
      dates.add(format(cursor, 'yyyy-MM-dd'))
      cursor = addDays(cursor, 1)
    }
  }

  return [...dates].sort()
}

/**
 * Linearly interpolate a portfolio value for `date` between the two nearest
 * anchor points (snapshots + today's live value).
 *
 * Returns undefined when `date` is before all known anchors (no history yet).
 * Anchors must be sorted by date ascending.
 */
function interpolateAnchors(
  date: string,
  anchors: { date: string; value: number }[],
): Pick<ChartPoint, 'totalValue' | 'between'> | undefined {
  if (anchors.length === 0) return undefined

  // Binary-search for the last anchor whose date <= date (the "before" anchor)
  let lo = 0
  let hi = anchors.length - 1
  let beforeIdx = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (anchors[mid].date <= date) {
      beforeIdx = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }

  // No anchor on or before this date → no data yet (chart shows nothing)
  if (beforeIdx === -1) return undefined

  const before = anchors[beforeIdx]
  const after = beforeIdx + 1 < anchors.length ? anchors[beforeIdx + 1] : undefined

  // Date is on or after the last anchor → carry the last known value
  if (!after) return { totalValue: before.value, between: { from: before.date, to: before.date, t: 0 } }

  // Linear interpolation between the two surrounding anchors
  const t0 = parseISO(before.date).getTime()
  const t1 = parseISO(after.date).getTime()
  const t = parseISO(date).getTime()
  if (t1 === t0) return { totalValue: before.value, between: { from: before.date, to: before.date, t: 0 } }
  const ratio = (t - t0) / (t1 - t0)
  return {
    totalValue: before.value + (after.value - before.value) * ratio,
    between: { from: before.date, to: after.date, t: ratio },
  }
}

/**
 * The holdings the chart leaves out of every point because they have no price
 * history (see `HistoryCoverage.missing`). Pass the same set to `rangeFlows`.
 */
export function skippedHoldingIds(coverage: HistoryCoverage | undefined): ReadonlySet<string> {
  return new Set(coverage?.missing.map((m) => m.holding.id) ?? [])
}

/** The points PortfolioAreaChart draws, oldest first, ending today. */
export function buildChartData({
  snapshots,
  accounts: savedAccounts,
  transactions: allTransactions,
  dateRange,
  historicalPrices,
  coverage,
}: ChartDataInput): ChartPoint[] {
  const accounts = withSoldPositions(savedAccounts, allTransactions)
  // Buys and sales in today's share count, as the prices are (#123).
  const transactions = splitAdjustedTransactions(accounts, allTransactions, historicalPrices)
  const snapshotsSorted = [...snapshots].sort((a, b) => a.date.localeCompare(b.date))
  const snapshotMap = new Map(snapshotsSorted.map((s) => [s.date, s.totalValue]))

  const today = new Date()
  const todayStr = todayISO()
  const liveTotal = getTotalValue(accounts)

  // Anchor points: all snapshots + today's live value, sorted by date.
  // Between any two anchors the chart interpolates linearly, which eliminates
  // the false jumps that computePortfolioAt introduced for non-snapshot dates:
  //   • synthetic cash always projected the current balance into the past
  //   • crypto was excluded when no historical price existed → total < cost basis
  //   • a holding with a recent purchaseDate caused a hard step on that exact date
  const anchors: { date: string; value: number }[] = snapshotsSorted
    .filter((s) => s.date !== todayStr)
    .map((s) => ({ date: s.date, value: s.totalValue }))
  anchors.push({ date: todayStr, value: liveTotal })

  // Timeline starts from the earliest holding purchase date (or first snapshot),
  // closed holdings included. This preserves the full pre-snapshot history via
  // computePortfolioAt.
  const allHoldings = accounts.flatMap((a) => [...a.holdings, ...(a.closedHoldings ?? [])])
  const firstPurchaseDate = allHoldings.length > 0
    ? allHoldings.map((h) => h.purchaseDate).sort()[0]
    : null
  const firstSnapshotDate = snapshotsSorted[0]?.date ?? null
  const timelineStart = [firstPurchaseDate, firstSnapshotDate]
    .filter(Boolean)
    .sort()[0] as string | undefined

  if (!timelineStart) return []

  const allDates = buildTimeline(timelineStart, dateRange)
  const cutoffStr = getCutoffDate(dateRange)
  const filtered = cutoffStr ? allDates.filter((d) => d >= cutoffStr) : allDates
  if (filtered.length === 0) return []

  const historiesMap = historicalPrices && coverage ? coverage.historiesMap : buildHistoriesMap(historicalPrices)

  // Holdings without price history are left out of every point, today's
  // included, so the line doesn't jump at the end. Snapshots and anchors hold
  // full portfolio values, so they can't be used for the line either.
  // Every holding's history failed to load (nothing is off): no line, so the
  // chart shows its usual empty state.
  if (historicalPrices && coverage?.allFailed) return []
  const skip = skippedHoldingIds(coverage)

  // A computed day: its value, marked when it's estimated.
  const computedPoint = (
    date: string,
    histories: Map<string, HoldingPricePoint[]> | null,
    skipped?: ReadonlySet<string>,
  ): ChartPoint | undefined => {
    const day = portfolioDayValue(date, accounts, transactions, histories, today, skipped)
    if (day.kind === 'empty') return undefined
    if (!day.estimated) return { date, totalValue: day.value }
    return { date, totalValue: day.value, estimated: true, ...(day.pricedFrom ? { pricedFrom: day.pricedFrom } : {}) }
  }

  let pointAt: (date: string) => ChartPoint
  if (skip.size > 0) {
    const skippedToday = accounts
      .flatMap((a) => a.holdings)
      .filter((h) => skip.has(h.id))
      .reduce((sum, h) => sum + getHoldingValue(h), 0)
    pointAt = (date) => {
      if (date === todayStr) return { date, totalValue: liveTotal - skippedToday }
      return computedPoint(date, historiesMap ?? new Map(), skip) ?? { date, totalValue: undefined }
    }
  } else {
    pointAt = (date) => {
      if (date === todayStr) {
        return { date, totalValue: liveTotal }
      }

      // When market price history is available, prefer computing from prices over
      // reading stored snapshot values. Snapshots can embed inconsistent price
      // sources (e.g. eMakler export FX rate one day, EODHD live prices the next),
      // which produces artificial spikes. Market prices give a consistent curve.
      if (historiesMap) {
        const computed = computedPoint(date, historiesMap)
        if (computed) return computed
      }

      // Fallback: stored snapshot (used when no market price data is loaded)
      const snapshotValue = snapshotMap.get(date)
      if (snapshotValue !== undefined) {
        return { date, totalValue: snapshotValue }
      }

      // Fallback: linear interpolation between snapshot anchors
      const interpolated = interpolateAnchors(date, anchors)
      if (interpolated !== undefined) {
        return { date, ...interpolated }
      }

      // Last resort: pre-anchor dates with no market prices
      return computedPoint(date, null) ?? { date, totalValue: undefined }
    }
  }

  const points = filtered.map(pointAt)
  if (!points.some((p) => p.estimated)) return points

  // ALL has monthly ticks: add the day an estimated stretch ends (when it's
  // known), so the line turns priced there rather than at the next 1st.
  if (dateRange === 'ALL') {
    for (let i = points.length - 2; i >= 0; i--) {
      const from = points[i].pricedFrom
      if (!points[i].estimated || points[i + 1].estimated || !from) continue
      if (from <= points[i].date || from >= points[i + 1].date) continue
      const boundary = pointAt(from)
      if (boundary.totalValue !== undefined && !boundary.estimated) points.splice(i + 1, 0, boundary)
    }
  }

  // Each estimated point says where the priced line starts: the next point
  // that isn't estimated (today at the latest).
  let nextPriced: string | undefined
  for (let i = points.length - 1; i >= 0; i--) {
    const p = points[i]
    if (p.totalValue === undefined) continue
    if (!p.estimated) nextPriced = p.date
    else if (nextPriced) p.pricedFrom = nextPriced
  }
  return points
}

export type RangeChange = {
  /** Last point's value minus the first point with a value, less money moved in or out in between. */
  delta: number
  /**
   * `delta` as a percentage of the start value plus the net money moved in
   * between; null when that base is 0 or less.
   */
  deltaPercent: number | null
  /** Date of the first point with a value: where the chart's line starts. */
  sinceDate: string
  /** The start value is an estimate (see `ChartPoint.estimated`). */
  startEstimated: boolean
}

/**
 * Money that moved into (positive) or out of (negative) what the chart values,
 * in PLN, on the day of `date` (see `flowDay`).
 */
export type MoneyFlow = { date: string; amountPLN: number }

/**
 * The calendar day the chart files a flow under. Matches
 * `computeAccountCashBalance` and `quantityAtDate`, which the chart uses for
 * cash and coins on past days: the first 10 characters of `date` (date-only
 * XTB rows are the date itself).
 */
const flowDay = (t: MoneyFlow) => t.date.slice(0, 10)

const hasCashRow = (a: Account) => a.holdings.some((h) => h.isSynthetic && h.category === 'cash')

/**
 * The money that crossed the edge of what the chart values, per account:
 *
 * - An account with a synthetic Cash row: its deposits and withdrawals that
 *   move cash (`affectsCash`), by their signed `amountPLN`. Its buys and sells
 *   that move cash only move money between its cash and its holdings, so they
 *   aren't flows. A buy or sale that doesn't move cash (a bond's buy, eMakler
 *   trades paid from a bank outside Vestly, a sale Close position doesn't put
 *   into cash) brings its holding in, or takes it out, from outside: money in
 *   by what was paid, money out by what the sale brought.
 * - An account without one (crypto accounts): it values its coins only, so
 *   the money paid for coins is money in and the money a sale brought is money
 *   out. A buy is what was paid, its fee included; a sale is what it brought,
 *   less its fee. The fee is its own row (`pairTradeFees`), added to its trade
 *   on the trade's day, so each fee counts once. Fee rows not paired with a
 *   trade and deposits or withdrawals there don't change the value, so they
 *   aren't flows.
 * - In every account, units the chart values that no row explains (see
 *   `unexplainedHoldingFlows`): a holding added by hand comes in on its
 *   purchase date at its purchase price.
 *
 * Sends and receives of coins aren't flows either: coins received from outside
 * count as a gain, coins sent out as a loss. Nor are Revolut statement
 * adjustments (`isAdjustmentRow`), which only correct the coin amounts.
 *
 * `skip`: the holdings the chart leaves out (`skippedHoldingIds`), whose units
 * aren't valued. Their arrival changes nothing, and their trades only move
 * money when it goes to or comes from the Cash row: a buy takes out what was
 * paid, a sale brings in what it brought (see `splitLeftOut`).
 *
 * A position sold out that no holding stands for is valued as a closed holding
 * (`withSoldPositions`), here as in `buildChartData`.
 *
 * `historicalPrices`: the chart's, so a split stock's rows are counted in
 * today's share count as the chart counts them (`splitAdjustedTransactions`),
 * and a split isn't units coming from nowhere.
 */
export function rangeFlows(
  savedAccounts: Account[],
  transactions: Transaction[],
  skip: ReadonlySet<string> = new Set(),
  historicalPrices?: HistoricalPricesCache | null,
): MoneyFlow[] {
  const accounts = withSoldPositions(savedAccounts, transactions)
  const withCash = new Set(accounts.filter(hasCashRow).map((a) => a.id))
  const tradeFees = pairTradeFees(transactions)
  const flows: MoneyFlow[] = []
  const leftOut = new Set<string>()
  const adjusted = splitAdjustedTransactions(accounts, transactions, historicalPrices)
  for (const account of accounts) {
    for (const lots of accountPositionLots(account, adjusted)) {
      const { valued, leftOutRows } = splitLeftOut(lots, skip)
      for (const t of leftOutRows) leftOut.add(t.id)
      flows.push(...positionFlowsFromRows(valued.holdings, valued.rows, skip))
    }
  }
  for (const t of transactions) {
    const trade = (t.type === 'buy' || t.type === 'sell') && !isAdjustmentRow(t)
    if (leftOut.has(t.id)) {
      if (trade && withCash.has(t.accountId) && affectsCash(t)) flows.push(t)
      continue
    }
    if (withCash.has(t.accountId)) {
      if ((t.type === 'deposit' || t.type === 'withdrawal') && affectsCash(t)) flows.push(t)
      // Paid or received outside the account: its fee, if any, isn't in cash either.
      else if (trade && !affectsCash(t)) flows.push({ date: t.date, amountPLN: -t.amountPLN })
    } else if (trade) {
      // A buy's amountPLN is negative (money paid), a sale's positive (money
      // received): money in is the opposite sign. A fee adds to what was paid
      // and takes from what a sale brought.
      flows.push({ date: t.date, amountPLN: -t.amountPLN + (tradeFees.get(t.id) ?? 0) })
    }
  }
  return flows
}

/**
 * A position's lots and rows without those of the lots the chart leaves out
 * (in `skip`). Lots held one after another each have their own rows: up to the
 * day a lot was closed. When a left-out lot was held at the same time as a
 * valued one, their rows can't be told apart, so all are kept and the left-out
 * lot's share is priced at its purchase price (see `unexplainedPositionFlows`).
 */
function splitLeftOut(position: PositionLots, skip: ReadonlySet<string>): { valued: PositionLots; leftOutRows: Transaction[] } {
  const holdings = position.holdings.filter((h) => !skip.has(h.id))
  if (holdings.length === position.holdings.length) return { valued: position, leftOutRows: [] }
  if (holdings.length === 0) return { valued: { holdings, rows: [] }, leftOutRows: position.rows }

  const inOrder = [...position.holdings].sort((a, b) => a.purchaseDate.localeCompare(b.purchaseDate))
  const overlap = inOrder.some((h, i) => i > 0 && !(inOrder[i - 1].closedAt && inOrder[i - 1].closedAt! <= h.purchaseDate))
  if (overlap) return { valued: position, leftOutRows: [] }
  const isLeftOut = (t: Transaction) => {
    const lot = inOrder.find((h) => !h.closedAt || flowDay(t) <= h.closedAt) ?? inOrder[inOrder.length - 1]
    return skip.has(lot.id)
  }
  return {
    valued: { holdings, rows: position.rows.filter((t) => !isLeftOut(t)) },
    leftOutRows: position.rows.filter(isLeftOut),
  }
}

/** `unexplainedPositionFlows` for a single holding. */
export function unexplainedHoldingFlows(
  holding: Holding,
  accountId: string,
  transactions: Transaction[],
  skipped = false,
): MoneyFlow[] {
  return unexplainedPositionFlows([holding], accountId, transactions, skipped ? new Set([holding.id]) : new Set())
}

/**
 * Money in or out for the units of a position the chart values but no row
 * explains, so they'd otherwise show up as a gain (or vanish as a loss).
 * `holdings` are the position's lots in one account (see `accountPositionLots`):
 * usually one holding, or several of the same ticker that share its rows.
 *
 * The chart values each lot (`portfolioDayValue`) from its purchase date up
 * to the day before it was closed, at its quantity from `lotQuantities`: the
 * net units of the position's rows (`lotRows`) dated that day or earlier, split
 * between the lots valued that day, or a lot's recorded quantity when there are
 * no rows yet (or they net below zero). Every unit a row brings in or takes out
 * is already accounted for: by cash, by the row's own flow, or as a gain (a
 * receive, a send, a statement adjustment). The rest — what the chart values
 * less the rows' net units — came from nowhere: a stock added by hand has all
 * of its units there, an imported holding with its trades none. With several
 * lots, each stands for its share of the rows' units (`rowShare`), so the rows
 * are counted once between them.
 *
 * That unexplained quantity is followed per lot day by day (the lots' purchase
 * and close dates and each row's day), and each change in it is money in (or
 * out) at the lot's purchase price — its current price when it isn't known
 * (0) — so a holding added by hand comes in on its purchase date by purchase
 * price × quantity, on the day the chart starts valuing it. On its close date
 * the unexplained units leave at the lot's current price (the last known
 * before it was sold), as a sale with no row would. A lot the chart leaves out
 * (in `skip`) values nothing, so its share of the rows' units leaves again.
 */
export function unexplainedPositionFlows(
  holdings: Holding[],
  accountId: string,
  transactions: Transaction[],
  skip: ReadonlySet<string> = new Set(),
): MoneyFlow[] {
  return positionFlowsFromRows(holdings, lotRows(holdings, accountId, transactions), skip)
}

/** `unexplainedPositionFlows` with the position's rows already found, oldest first. */
function positionFlowsFromRows(holdings: Holding[], sortedRows: Transaction[], skip: ReadonlySet<string>): MoneyFlow[] {
  const rows = sortedRows.map((t) => ({ t, day: t.date.slice(0, 10) }))
  const days = [...new Set([
    ...holdings.flatMap((h) => [h.purchaseDate, ...(h.closedAt ? [h.closedAt] : [])]),
    ...rows.map((r) => r.day),
  ])].sort()

  const flows: MoneyFlow[] = []
  const previous = new Map<string, number>()
  let i = 0
  let rowUnits = 0
  const upTo: Transaction[] = []
  for (const day of days) {
    for (; i < rows.length && rows[i].day <= day; i++) {
      upTo.push(rows[i].t)
      rowUnits += rowQuantityDelta(rows[i].t)
    }
    const lots = lotQuantities(holdings, upTo, day)
    for (const holding of holdings) {
      const { quantity, rowShare } = lots.get(holding.id)!
      const valued = skip.has(holding.id) || !isLotActive(holding, day) ? 0 : quantity
      const unexplained = valued - rowUnits * rowShare
      const change = unexplained - (previous.get(holding.id) ?? 0)
      previous.set(holding.id, unexplained)
      if (Math.abs(change) < QUANTITY_EPSILON) continue
      const unitPrice = holding.purchasePrice > 0 ? holding.purchasePrice : holding.currentPrice
      const price = day === holding.closedAt ? holding.currentPrice : unitPrice
      flows.push({ date: day, amountPLN: change * price })
    }
  }
  return flows
}

/** Below this many units a change in quantity is floating-point residue, as in `position.ts`. */
const QUANTITY_EPSILON = 1e-9

const round2 = (n: number) => Math.round(n * 100) / 100 || 0

/**
 * The change over the chart's range, read from its own points: from the first
 * point with a value to the last one (today), less the money moved in or out
 * in between, so a deposit or withdrawal isn't a gain or a loss. Null when
 * fewer than two points have a value, i.e. when there's no line to compare along.
 *
 * `flows` are the money moved in or out of what the values count (see
 * `rangeFlows`), from the transactions that apply: all of them on Overview, so
 * a transfer between two of your accounts nets to zero; the account's own on
 * its page. Dividends, interest, taxes and fees in an account with a Cash row
 * are part of the performance, and so are sends and receives of coins.
 *
 * Which flows the start point already holds follows how the chart values a day:
 * - Computed days (`computePortfolioAt`) and snapshots hold the cash and the
 *   coins after every transaction dated that day or earlier, so a flow on the start day is
 *   already in the start value and isn't counted again.
 * - Today's value is the live total, which holds every transaction.
 * - A day drawn as a straight line between two anchors (`between`) holds the
 *   same share `t` of the flows between those anchors as of their values.
 * The flows held by a point are summed the same way, and the change is
 * (end value − start value) − (flows held at the end − flows held at the start).
 */
export function rangeChange(points: ChartPoint[], flows: readonly MoneyFlow[]): RangeChange | null {
  const valued = points.filter(
    (p): p is ChartPoint & { totalValue: number } => p.totalValue !== undefined && Number.isFinite(p.totalValue),
  )
  if (valued.length < 2) return null
  const start = valued[0]
  const end = valued[valued.length - 1]

  // Net flows a value on `day` holds: everything up to that day, or every
  // flow on today's (the last point's) live value.
  const heldOn = (day: string) =>
    flows.reduce((sum, t) => (day >= end.date || flowDay(t) <= day ? sum + t.amountPLN : sum), 0)
  const held = (p: ChartPoint) =>
    p.between ? heldOn(p.between.from) + (heldOn(p.between.to) - heldOn(p.between.from)) * p.between.t : heldOn(p.date)

  const netFlows = held(end) - held(start)
  const delta = round2(end.totalValue - start.totalValue - netFlows)
  // Simple return on the money that was in play: the start value plus what was
  // paid in (less what was taken out) over the range. Not time-weighted. When
  // that base is 0 or below (nothing at the start and nothing paid in, or more
  // taken out than there was) a percentage means nothing, so there's none.
  const base = start.totalValue + netFlows
  return {
    delta,
    deltaPercent: base <= 0 ? null : (delta / base) * 100,
    sinceDate: start.date,
    startEstimated: start.estimated === true,
  }
}

/** A chart point split into the two lines the chart draws. */
export type ChartSeriesPoint = ChartPoint & {
  /** On the priced line: set on points that aren't estimated. */
  pricedValue?: number
  /** On the estimated line: estimated points, plus the priced points next to them so the lines meet. */
  estimatedValue?: number
}

/**
 * Splits the points into a priced line and an estimated one (see
 * `ChartPoint.estimated`). A priced point next to an estimated one is on both
 * lines, so the two meet there with no gap or jump. Neither line bridges a
 * point without a value.
 */
export function splitEstimated(points: ChartPoint[]): ChartSeriesPoint[] {
  const valued = (p: ChartPoint | undefined) => p !== undefined && p.totalValue !== undefined
  return points.map((p, i) => {
    if (p.totalValue === undefined) return { ...p }
    const prev = points[i - 1]
    const next = points[i + 1]
    const touchesEstimate = (valued(prev) && prev.estimated) || (valued(next) && next.estimated)
    return {
      ...p,
      ...(p.estimated ? {} : { pricedValue: p.totalValue }),
      ...(p.estimated || touchesEstimate ? { estimatedValue: p.totalValue } : {}),
    }
  })
}
