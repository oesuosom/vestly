// ─────────────────────────────────────────
// eMakler Import — combined matching & cost-basis logic
// ─────────────────────────────────────────

import { getNBPRate, getNBPRateRange, getNBPRateToday } from '@/services/nbp'
import type { EMaklerOrderRow, EMaklerPortfolioRow } from './eMaklerParser'
import { isProviderOn, type ProviderSettings } from '@/services/providers'
import { EXCHANGE_CODES } from '@/domain/exchanges'
import { currencyCode } from '@/domain/priceCurrency'
import { todayISO } from '@/utils/today'
import { openPosition } from '@/domain/position'
import type { Transaction } from '@/types'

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
 * can cost up to three chained NBP requests (single-date 404 → 14-day range →
 * today). Caching the promise rather than the value also means concurrent
 * callers share one in-flight request.
 */
const rateCache = new Map<string, Promise<{ rate: number; resolved: boolean }>>()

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
  const pending = resolveRateUncached(currency, purchaseDate, settings)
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
  // Steps 1–3 need NBP and step 4 needs EODHD; a provider that's off is skipped.
  if (settings && isProviderOn(settings, 'nbp')) {
    const nbp = await resolveNbpRate(currency, purchaseDate, settings)
    if (nbp) return nbp
  }

  // 4. EODHD historical forex (via Vite proxy — requires API key)
  if (settings && isProviderOn(settings, 'eodhd')) {
    const eodhdKey = settings.priceProvider.apiKey
    try {
      const dateOnly = purchaseDate.slice(0, 10)
      const pair = `${currency}PLN.FOREX`
      const url = `/api/eodhd/eod/${pair}?api_token=${eodhdKey}&from=${dateOnly}&to=${dateOnly}&fmt=json`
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

  // 3. Today's NBP rate (last resort, e.g. NBP range endpoint unavailable)
  try {
    const rate = await getNBPRateToday(currency, settings)
    return { rate, resolved: true }
  } catch { /* fall through */ }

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
 *                        the orders leave held (`costFromOrders`)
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
      const cost = await costFromOrders(ordersByKey.get(key) ?? [], settings)
      if (!cost) continue // sold out
      const { latestBuy } = cost
      warnings.push(...missingRateWarnings(cost, latestBuy.name))
      holdings.push({
        name: latestBuy.name,
        exchange: latestBuy.exchange,
        quantity: cost.quantity,
        currentPrice: 0, // unknown — no portfolio snapshot; will be set by price refresh
        priceCurrency: latestBuy.currency,
        ...withCurrency(latestBuy.currency),
        ...costFields(cost),
        category: inferCategory(latestBuy.name),
      })
    }

    const transactions = await buildTransactionData(freshOrderRows, settings)
    return { holdings, transactions, duplicatesSkipped, warnings }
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

    const cost = await costFromOrders(ordersByKey.get(holdingKey(row)) ?? [], settings)
    if (!cost) {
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

    warnings.push(...missingRateWarnings(cost, row.name))
    holdings.push({
      name: row.name,
      exchange: row.exchange,
      quantity: row.quantity,
      currentPrice: currentPricePLN,
      priceCurrency: cost.latestBuy.currency,
      ...withCurrency(row.priceCurrency),
      ...costFields(cost),
      category: inferCategory(row.name),
    })
  }

  const transactions = await buildTransactionData(freshOrderRows, settings)
  return { holdings, transactions, duplicatesSkipped, warnings }
}

// ─────────────────────────────────────────
// Cost from the order history
// ─────────────────────────────────────────

function holdingKey(row: { name: string; exchange: string }): string {
  return `${row.name}|${row.exchange}`
}

/** What one instrument's orders say is still held, and what it cost: see `costFromOrders`. */
type OrdersCost = {
  quantity: number
  /** Average cost per unit in PLN, each buy converted at its own day's rate. Not usable while `missingRates` has any. */
  averageCostPLN: number
  /** The same average in the instrument's own currency. */
  averageCostOriginal: number
  /** YYYY-MM-DD of the first buy since the position was last at zero. */
  openedOn: string
  /** Buys since then. */
  buys: number
  latestBuy: EMaklerOrderRow
  /** Days of buys whose exchange rate couldn't be found. */
  missingRates: string[]
}

/**
 * The units one instrument's orders leave held and their average cost, by the
 * app's one average-cost rule (`openPosition`, as for XTB and Revolut): every
 * buy converted to PLN at its own day's rate, sales taking units out at the
 * average without changing it, and a position sold to zero starting again
 * from its next buy. Null when nothing is held or nothing was bought.
 */
async function costFromOrders(orders: EMaklerOrderRow[], settings?: ProviderSettings): Promise<OrdersCost | null> {
  const buys = orders.filter((o) => o.side === 'buy')
  if (buys.length === 0) return null

  const inPLN: Transaction[] = []
  const inOriginal: Transaction[] = []
  const missingRates = new Set<string>()
  for (const [i, o] of orders.entries()) {
    const day = o.date.slice(0, 10)
    // A sale's amount plays no part in the cost, so only buys need a rate.
    let rate = 0
    if (o.side === 'buy') {
      const resolved = await resolveRate(o.currency, day, settings)
      if (!resolved.resolved) missingRates.add(day)
      rate = resolved.rate
    }
    const gross = o.side === 'buy' ? o.price * o.quantityExecuted : 0
    const row = {
      id: String(i), accountId: '', type: o.side, date: o.date, quantity: o.quantityExecuted,
      externalId: o.deduplicationKey, source: 'emakler_import' as const, createdAt: o.date,
    }
    inPLN.push({ ...row, amountPLN: -gross * rate })
    inOriginal.push({ ...row, amountPLN: -gross })
  }

  const held = openPosition(inPLN)
  const heldOriginal = openPosition(inOriginal)
  if (!held || !heldOriginal) return null
  return {
    quantity: held.quantity,
    averageCostPLN: held.averageCostPLN,
    averageCostOriginal: heldOriginal.averageCostPLN,
    openedOn: held.openedOn,
    buys: held.inflows,
    latestBuy: buys.reduce((a, b) => (a.date > b.date ? a : b)),
    missingRates: [...missingRates].sort(),
  }
}

/** The holding's cost fields from `costFromOrders`; no cost while a buy's rate is missing. */
function costFields(cost: OrdersCost): Pick<
  EMaklerHoldingResult,
  'purchasePrice' | 'purchaseDate' | 'originalPurchasePrice' | 'nbpRateUsed' | 'buyCount' | 'status'
> {
  const complete = cost.missingRates.length === 0
  return {
    purchasePrice: complete ? cost.averageCostPLN : 0,
    purchaseDate: cost.openedOn,
    originalPurchasePrice: cost.averageCostOriginal,
    nbpRateUsed: complete && cost.averageCostOriginal > 0 ? cost.averageCostPLN / cost.averageCostOriginal : 0,
    buyCount: cost.buys,
    status: complete ? 'complete' : 'missing_cost_basis',
  }
}

function missingRateWarnings(cost: OrdersCost, name: string): string[] {
  if (cost.missingRates.length === 0) return []
  return [
    `Could not resolve ${cost.latestBuy.currency}/PLN rate for ${name} on ${cost.missingRates.join(', ')}. Enter purchase price manually.`,
  ]
}

// ─────────────────────────────────────────
// Transaction data builder (shared by both paths)
// ─────────────────────────────────────────

async function buildTransactionData(
  orderRows: EMaklerOrderRow[],
  settings?: ProviderSettings,
): Promise<EMaklerTransactionData[]> {
  const result: EMaklerTransactionData[] = []
  for (const order of orderRows) {
    const orderDate = order.date.slice(0, 10)
    const { rate } = await resolveRate(order.currency, orderDate, settings)
    const pricePLN = rate ? order.price * rate : 0
    const gross = pricePLN * order.quantityExecuted
    result.push({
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
  return result
}
