// ─────────────────────────────────────────
// eMakler Import — combined matching & cost-basis logic
// ─────────────────────────────────────────

import { getNBPRate, getNBPRateRange } from '@/services/nbp'
import { eodhdUrl } from '@/services/market-data/eodhd'
import type { EMaklerOrderRow, EMaklerPortfolioRow } from './eMaklerParser'
import { isProviderOn, type ProviderSettings } from '@/services/providers'
import { EXCHANGE_CODES } from '@/domain/exchanges'
import { currencyCode } from '@/domain/priceCurrency'
import { todayISO } from '@/utils/today'
import { openPosition } from '@/domain/position'
import type { StockSplit, Transaction } from '@/types'

// ─────────────────────────────────────────
// Orders already imported
// ─────────────────────────────────────────

/**
 * The orders already in the transaction log: an imported order's key becomes
 * its transaction's `externalId`. Read from the log rather than kept in a list
 * of their own, so deleting an account or holding (which removes its
 * transactions) lets their orders be imported again (#105). Every account
 * counts, as `importTransactions` skips an `externalId` the log already has.
 */
export function importedEMaklerOrderKeys(transactions: Transaction[]): Set<string> {
  const keys = new Set<string>()
  for (const t of transactions) if (t.source === 'emakler_import') keys.add(t.externalId)
  return keys
}

// ─────────────────────────────────────────
// Public result types
// ─────────────────────────────────────────

export type EMaklerHoldingResult = {
  name: string
  exchange: string
  quantity: number
  currentPrice: number          // PLN
  purchasePrice: number         // PLN — 0 if no order match / rate unavailable
  purchaseDate: string          // ISO date (YYYY-MM-DD) — today if no order match
  priceCurrency: string         // original currency of the instrument
  originalPurchasePrice: number // average cost in priceCurrency — 0 if no order match
  nbpRateUsed: number           // FX rate applied, weighted over the buys — 1 if PLN, 0 if unknown
  buyCount: number              // buys the cost averages — 0 if no order match
  status: 'complete' | 'missing_cost_basis'
  category: 'stock' | 'etf'    // default 'stock'; user can change in modal
  /**
   * The currency the instrument is quoted in, as the file says it (ISO code,
   * or GBX for pence): the portfolio's price currency, else the latest buy
   * order's. Saved on the holding; absent when the file's value isn't a code.
   */
  currency?: string
  /**
   * The orders the cost was worked out from, so it can be worked out again
   * with the stock's splits once its ticker is known (`withSplits`, #128).
   * Absent when no order matched.
   */
  costWalk?: CostWalk
}

export type EMaklerTransactionData = {
  deduplicationKey: string
  date: string              // ISO datetime
  name: string
  exchange: string
  side: 'buy' | 'sell'
  quantity: number
  pricePerUnitPLN: number
  /** Signed cash impact: negative for a buy (money out), positive for a sell (proceeds in). */
  amountPLN: number
  originalCurrency: string
  pricePerUnitOriginal: number
}

export type EMaklerImportResult = {
  holdings: EMaklerHoldingResult[]
  transactions: EMaklerTransactionData[]
  duplicatesSkipped: number
  warnings: string[]
}

// ─────────────────────────────────────────
// NBP rate resolution with fallback chain
// ─────────────────────────────────────────

/** Infer asset category from the holding name. 'etf' if "ETF" appears in the name, else 'stock'. */
function inferCategory(name: string): 'stock' | 'etf' {
  return /\betf\b/i.test(name) ? 'etf' : 'stock'
}

/**
 * Memoised per (currency, date). An import resolves the same handful of
 * currency/date pairs once per holding *and* once per order row, and each miss
 * can cost two chained NBP requests (single-date 404 → 14-day range). Caching
 * the promise rather than the value also means concurrent callers share one
 * in-flight request. Misses are forgotten when the next import starts
 * (`forgetRateMisses`), so a file can be tried again without a reload.
 */
const rateCache = new Map<string, Promise<{ rate: number; resolved: boolean }>>()
const rateMisses = new Set<string>()

function forgetRateMisses(): void {
  for (const key of rateMisses) rateCache.delete(key)
  rateMisses.clear()
}

function resolveRate(
  currency: string,
  purchaseDate: string,
  settings?: ProviderSettings,
): Promise<{ rate: number; resolved: boolean }> {
  if (currency === 'PLN') return Promise.resolve({ rate: 1, resolved: true })
  // Keyed by which rate providers are on too, so a miss while one was off isn't
  // reused after it's switched on.
  const providers = settings ? `${isProviderOn(settings, 'nbp')}|${isProviderOn(settings, 'eodhd')}` : 'none'
  const key = `${currency}|${purchaseDate.slice(0, 10)}|${providers}`
  const hit = rateCache.get(key)
  if (hit) return hit
  const pending = resolveRateUncached(currency, purchaseDate, settings).then((found) => {
    if (!found.resolved) rateMisses.add(key)
    return found
  })
  rateCache.set(key, pending)
  return pending
}

/** Whether an import can convert foreign prices: NBP, or EODHD with a key. */
export function canResolveExchangeRates(settings: ProviderSettings): boolean {
  return isProviderOn(settings, 'nbp') || isProviderOn(settings, 'eodhd')
}

async function resolveRateUncached(
  currency: string,
  purchaseDate: string,
  settings?: ProviderSettings,
): Promise<{ rate: number; resolved: boolean }> {
  // Steps 1–2 need NBP and step 3 needs EODHD; a provider that's off is skipped.
  if (settings && isProviderOn(settings, 'nbp')) {
    const nbp = await resolveNbpRate(currency, purchaseDate, settings)
    if (nbp) return nbp
  }

  // 3. EODHD historical forex (via Vite proxy — requires API key)
  if (settings && isProviderOn(settings, 'eodhd')) {
    const eodhdKey = settings.priceProvider.apiKey
    try {
      const dateOnly = purchaseDate.slice(0, 10)
      const pair = `${currency}PLN.FOREX`
      const url = eodhdUrl('eod', pair, { api_token: eodhdKey, from: dateOnly, to: dateOnly, fmt: 'json' })
      const res = await fetch(url)
      if (res.ok) {
        const data = (await res.json()) as { close: number }[]
        const rate = Array.isArray(data) && data.length > 0 ? data[0].close : 0
        if (rate && !isNaN(rate)) return { rate, resolved: true }
      }
    } catch { /* fall through */ }
  }

  return { rate: 0, resolved: false }
}

async function resolveNbpRate(
  currency: string,
  purchaseDate: string,
  settings: ProviderSettings,
): Promise<{ rate: number; resolved: boolean } | null> {
  // 1. Historical NBP rate for the purchase date
  try {
    const rate = await getNBPRate(currency, purchaseDate, settings)
    return { rate, resolved: true }
  } catch { /* fall through */ }

  // 2. Nearest prior trading day — NBP 404s on single-date queries for
  //    weekends/holidays. Ask for the preceding two weeks and take the
  //    latest published rate; falling back to today's rate here would
  //    misprice the cost basis of anything bought on a non-trading day.
  try {
    const dateOnly = purchaseDate.slice(0, 10)
    const from = new Date(dateOnly)
    from.setDate(from.getDate() - 14)
    const rates = await getNBPRateRange(currency, from.toISOString().slice(0, 10), dateOnly, settings)
    const latest = [...rates.keys()].sort().pop()
    if (latest) return { rate: rates.get(latest)!, resolved: true }
  } catch { /* fall through */ }

  // No rate for the purchase date. Today's rate would price the cost wrongly
  // without a word, so there's none: the preview warns instead (#109).
  return null
}

// ─────────────────────────────────────────
// Main entry point
// ─────────────────────────────────────────

/**
 * Build the full import result by matching portfolio rows against order rows.
 *
 * Scenarios:
 *   portfolio + orders → full data; purchasePrice is the average cost of the units
 *                        the orders leave held (`walkCost`)
 *   portfolio only    → all holdings get status = 'missing_cost_basis'
 *   orders only       → holdings for the instruments the file buys anew, at the
 *                        quantity and average cost the orders leave; currentPrice 0
 *
 * @param portfolioRows         Parsed portfolio snapshot rows (may be empty)
 * @param orderRows             Parsed order-history rows (may be empty)
 * @param existingOrderKeys     Orders already imported (`importedEMaklerOrderKeys`), skipped
 * @param settings              Provider switches — exchange rates come from NBP, then
 *                              EODHD. Without settings, no rates are fetched.
 */
/** `{ currency }` when the file's currency is a code we read (`currencyCode`), else nothing. */
function withCurrency(raw: string): { currency?: string } {
  const currency = currencyCode(raw)
  return currency ? { currency } : {}
}

/** Exchange codes the app knows; anything else came through `normalizeEMaklerExchange` unchanged. */
const KNOWN_EXCHANGES = new Set<string>(EXCHANGE_CODES)

/**
 * One warning per eMakler market the import doesn't know: its holdings keep
 * the market as eMakler writes it, and prices can't be fetched for them until
 * the exchange is set on the holding. Nothing is guessed.
 */
function unknownMarketWarnings(rows: { name: string; exchange: string }[]): string[] {
  const seen = new Map<string, string>()
  for (const r of rows) {
    if (r.exchange && !KNOWN_EXCHANGES.has(r.exchange) && !seen.has(r.exchange)) seen.set(r.exchange, r.name)
  }
  return [...seen].map(([market, name]) =>
    `Unknown market "${market}" (${name}): kept as it is, so prices for its holdings can't be fetched. Set the exchange on the holding to fix it.`,
  )
}

export async function buildEMaklerImport(
  portfolioRows: EMaklerPortfolioRow[],
  orderRows: EMaklerOrderRow[],
  existingOrderKeys: Set<string>,
  settings?: ProviderSettings,
): Promise<EMaklerImportResult> {
  forgetRateMisses()
  const warnings: string[] = unknownMarketWarnings([...portfolioRows, ...orderRows])
  let duplicatesSkipped = 0
  const today = todayISO()

  // ── Filter out already-processed order rows ──────────────────────────────
  const freshOrderRows = orderRows.filter((o) => {
    if (existingOrderKeys.has(o.deduplicationKey)) {
      duplicatesSkipped++
      return false
    }
    return true
  })

  // ── Group every order in the file by instrument ─────────────────────────
  // Cost comes from all of the file's orders, the ones imported before
  // included, so importing the same file again gives the same cost (#101).
  const ordersByKey = new Map<string, EMaklerOrderRow[]>()
  for (const order of orderRows) {
    const key = holdingKey(order)
    const arr = ordersByKey.get(key) ?? []
    arr.push(order)
    ordersByKey.set(key, arr)
  }

  // ── Case: orders only — no portfolio snapshot ────────────────────────────
  if (portfolioRows.length === 0) {
    const holdings: EMaklerHoldingResult[] = []
    // The instruments the file bought anew; their quantity comes from the
    // orders too, net of anything sold, as there is no snapshot to trust.
    const bought = new Set(freshOrderRows.filter((o) => o.side === 'buy').map(holdingKey))

    for (const key of bought) {
      const walk = await costWalkOf(ordersByKey.get(key) ?? [], settings, true)
      const cost = walk && walkCost(walk)
      if (!walk || !cost) continue // sold out
      const { latestBuy } = walk
      warnings.push(...missingRateWarnings(walk, latestBuy.name))
      holdings.push({
        name: latestBuy.name,
        exchange: latestBuy.exchange,
        quantity: cost.quantity,
        currentPrice: 0, // unknown — no portfolio snapshot; will be set by price refresh
        priceCurrency: latestBuy.currency,
        ...withCurrency(latestBuy.currency),
        ...costFields(walk, cost),
        category: inferCategory(latestBuy.name),
        costWalk: walk,
      })
    }

    const { transactions, leftOut } = await buildTransactionData(freshOrderRows, settings)
    return { holdings, transactions, duplicatesSkipped, warnings: [...warnings, ...leftOut] }
  }

  // ── Case: portfolio (± orders) ───────────────────────────────────────────
  const holdings: EMaklerHoldingResult[] = []

  for (const row of portfolioRows) {
    // Current price in PLN — use totalValuePLN / quantity if foreign currency
    const currentPricePLN =
      row.priceCurrency === 'PLN'
        ? row.currentPrice
        : row.quantity > 0
          ? row.totalValuePLN / row.quantity
          : 0

    const walk = await costWalkOf(ordersByKey.get(holdingKey(row)) ?? [], settings, false)
    const cost = walk && walkCost(walk)
    if (!walk || !cost) {
      // No buys in the file, or the file sells everything it buys: the cost
      // of the units held is unknown.
      holdings.push({
        name: row.name,
        exchange: row.exchange,
        quantity: row.quantity,
        currentPrice: currentPricePLN,
        purchasePrice: 0,
        purchaseDate: today,
        priceCurrency: row.priceCurrency,
        ...withCurrency(row.priceCurrency),
        originalPurchasePrice: 0,
        nbpRateUsed: row.priceCurrency === 'PLN' ? 1 : 0,
        buyCount: 0,
        status: 'missing_cost_basis',
        category: inferCategory(row.name),
      })
      continue
    }

    warnings.push(...missingRateWarnings(walk, row.name))
    holdings.push({
      name: row.name,
      exchange: row.exchange,
      quantity: row.quantity,
      currentPrice: currentPricePLN,
      priceCurrency: walk.latestBuy.currency,
      ...withCurrency(row.priceCurrency),
      ...costFields(walk, cost),
      category: inferCategory(row.name),
      costWalk: walk,
    })
  }

  const { transactions, leftOut } = await buildTransactionData(freshOrderRows, settings)
  return { holdings, transactions, duplicatesSkipped, warnings: [...warnings, ...leftOut] }
}

// ─────────────────────────────────────────
// Cost from the order history
// ─────────────────────────────────────────

function holdingKey(row: { name: string; exchange: string }): string {
  return `${row.name}|${row.exchange}`
}

/** One order as the cost walk sees it: a buy's gross cost in PLN and in its own currency, or a sale (no cost). */
type CostOrder = {
  side: 'buy' | 'sell'
  /** ISO datetime, as in the file. */
  date: string
  quantity: number
  grossPLN: number
  grossOriginal: number
  key: string
}

/**
 * One instrument's orders, ready for the cost walk: each buy converted to PLN
 * at its own day's rate. Kept on the holding so the cost can be worked out
 * again with the stock's splits once its ticker is known (#128).
 */
export type CostWalk = {
  orders: CostOrder[]
  /** Days of buys whose exchange rate couldn't be found. */
  missingRates: string[]
  latestBuy: EMaklerOrderRow
  /** The holding's quantity is what the orders leave (order history alone), not the portfolio file's. */
  quantityFromOrders: boolean
}

/** What one instrument's orders say is still held, and what it cost: see `walkCost`. */
type OrdersCost = {
  quantity: number
  /** Average cost per unit in PLN, each buy converted at its own day's rate. Not usable while the walk has `missingRates`. */
  averageCostPLN: number
  /** The same average in the instrument's own currency. */
  averageCostOriginal: number
  /** YYYY-MM-DD of the first buy since the position was last at zero. */
  openedOn: string
  /** Buys since then. */
  buys: number
}

/** One instrument's orders with their rates (see `CostWalk`). Null when the orders have no buy. */
async function costWalkOf(
  orders: EMaklerOrderRow[],
  settings: ProviderSettings | undefined,
  quantityFromOrders: boolean,
): Promise<CostWalk | null> {
  const buys = orders.filter((o) => o.side === 'buy')
  if (buys.length === 0) return null

  const costOrders: CostOrder[] = []
  const missingRates = new Set<string>()
  for (const o of orders) {
    const day = o.date.slice(0, 10)
    // A sale's amount plays no part in the cost, so only buys need a rate.
    let rate = 0
    if (o.side === 'buy') {
      const resolved = await resolveRate(o.currency, day, settings)
      if (!resolved.resolved) missingRates.add(day)
      rate = resolved.rate
    }
    const gross = o.side === 'buy' ? o.price * o.quantityExecuted : 0
    costOrders.push({
      side: o.side, date: o.date, quantity: o.quantityExecuted,
      grossPLN: gross * rate, grossOriginal: gross, key: o.deduplicationKey,
    })
  }
  return {
    orders: costOrders,
    missingRates: [...missingRates].sort(),
    latestBuy: buys.reduce((a, b) => (a.date > b.date ? a : b)),
    quantityFromOrders,
  }
}

/**
 * The units one instrument's orders leave held and their average cost, by the
 * app's one average-cost rule (`openPosition`, as for XTB and Revolut): sales
 * take units out at the average without changing it, and a position sold to
 * zero starts again from its next buy. With the stock's `splits`, orders
 * before a split count in today's share count (#128). Null when nothing is
 * held.
 */
function walkCost(walk: CostWalk, splits: readonly StockSplit[] = []): OrdersCost | null {
  const rows = (amount: (o: CostOrder) => number): Transaction[] =>
    walk.orders.map((o, i) => ({
      id: String(i), accountId: '', type: o.side, date: o.date, quantity: o.quantity,
      amountPLN: -amount(o), externalId: o.key, source: 'emakler_import' as const, createdAt: o.date,
    }))
  const held = openPosition(rows((o) => o.grossPLN), undefined, splits)
  const heldOriginal = openPosition(rows((o) => o.grossOriginal), undefined, splits)
  if (!held || !heldOriginal) return null
  return {
    quantity: held.quantity,
    averageCostPLN: held.averageCostPLN,
    averageCostOriginal: heldOriginal.averageCostPLN,
    openedOn: held.openedOn,
    buys: held.inflows,
  }
}

/** The holding's cost fields from `walkCost`; no cost while a buy's rate is missing. */
function costFields(walk: CostWalk, cost: OrdersCost): Pick<
  EMaklerHoldingResult,
  'purchasePrice' | 'purchaseDate' | 'originalPurchasePrice' | 'nbpRateUsed' | 'buyCount' | 'status'
> {
  const complete = walk.missingRates.length === 0
  return {
    purchasePrice: complete ? cost.averageCostPLN : 0,
    purchaseDate: cost.openedOn,
    originalPurchasePrice: cost.averageCostOriginal,
    nbpRateUsed: complete && cost.averageCostOriginal > 0 ? cost.averageCostPLN / cost.averageCostOriginal : 0,
    buyCount: cost.buys,
    status: complete ? 'complete' : 'missing_cost_basis',
  }
}

function missingRateWarnings(walk: CostWalk, name: string): string[] {
  if (walk.missingRates.length === 0) return []
  return [
    `Could not resolve ${walk.latestBuy.currency}/PLN rate for ${name} on ${walk.missingRates.join(', ')}. Enter purchase price manually.`,
  ]
}

/**
 * The holding with its cost worked out again with the stock's splits (#128):
 * the import works the cost out before the ticker is typed, and splits are
 * known by ticker. Orders before a split count in today's share count, so the
 * average cost is per share held today; with order history alone the quantity
 * is too. Returned as it is without splits or orders.
 */
export function withSplits(h: EMaklerHoldingResult, splits: readonly StockSplit[]): EMaklerHoldingResult {
  if (!h.costWalk || splits.length === 0) return h
  const cost = walkCost(h.costWalk, splits)
  if (!cost) return h
  return {
    ...h,
    ...costFields(h.costWalk, cost),
    ...(h.costWalk.quantityFromOrders && { quantity: cost.quantity }),
  }
}

// ─────────────────────────────────────────
// Transaction data builder (shared by both paths)
// ─────────────────────────────────────────

/**
 * The orders as log rows, in PLN. An instrument with an order whose exchange
 * rate can't be found gets none of its orders recorded, with a warning in
 * `leftOut`: at 0 PLN a sale would read as a total loss for good, since an
 * imported order is never read again, and only some of its orders would leave
 * the wrong number of units. Importing the file again later adds them.
 */
async function buildTransactionData(
  orderRows: EMaklerOrderRow[],
  settings?: ProviderSettings,
): Promise<{ transactions: EMaklerTransactionData[]; leftOut: string[] }> {
  const rates = new Map<EMaklerOrderRow, number>()
  const missing = new Map<string, { order: EMaklerOrderRow; days: Set<string> }>()
  for (const order of orderRows) {
    const day = order.date.slice(0, 10)
    const { rate, resolved } = await resolveRate(order.currency, day, settings)
    rates.set(order, rate)
    if (resolved) continue
    const key = holdingKey(order)
    const known = missing.get(key) ?? { order, days: new Set() }
    known.days.add(day)
    missing.set(key, known)
  }
  const leftOut = [...missing].map(([key, { order, days }]) => {
    const n = orderRows.filter((o) => holdingKey(o) === key).length
    const orders = n === 1 ? "1 order isn't" : `${n} orders aren't`
    return `No ${order.currency}/PLN rate for ${order.name} on ${[...days].sort().join(', ')}, so its ${orders} imported. Import the file again later to add ${n === 1 ? 'it' : 'them'}.`
  })

  const transactions: EMaklerTransactionData[] = []
  for (const order of orderRows) {
    if (missing.has(holdingKey(order))) continue
    const pricePLN = order.price * rates.get(order)!
    const gross = pricePLN * order.quantityExecuted
    transactions.push({
      deduplicationKey: order.deduplicationKey,
      date: order.date,
      name: order.name,
      exchange: order.exchange,
      side: order.side,
      quantity: order.quantityExecuted,
      pricePerUnitPLN: pricePLN,
      // Buys take cash out, sells put proceeds back in.
      amountPLN: order.side === 'buy' ? -gross : gross,
      originalCurrency: order.currency,
      pricePerUnitOriginal: order.price,
    })
  }
  return { transactions, leftOut }
}
