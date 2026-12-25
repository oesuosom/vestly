import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addDays, differenceInDays, format, parseISO } from 'date-fns'
import type { Account, DateRange, HistoricalPricesCache, Holding, HoldingPricePoint, Transaction } from '@/types'
import type { HistoryCoverage } from '@/domain/historyCoverage'
import { buildChartData, rangeChange, rangeFlows, skippedHoldingIds, unexplainedHoldingFlows } from '@/components/charts/chartData'
import { buildBondBuyTransaction } from '@/domain/transactions'
import { moveToClosed, planClose } from '@/domain/closePosition'
import { computeAccountCashBalance } from '@/domain/calculations'
import { ADJUSTMENT_ID_PREFIX } from '@/importers/revolutStatementImport'

// Synthetic data only. "Today" is fixed so the ranges don't depend on the real date.
const TODAY = '2026-11-25'
const now = `${TODAY}T12:00:00.000Z`
const OPENED = '2025-01-01'
const ADDED = '2025-06-01'
const RANGES: DateRange[] = ['1M', '1Y', 'ALL']

const holding = (id: string, extra: Partial<Holding> = {}): Holding => ({
  id, accountId: 'a1', name: `Demo ${id}`, category: 'stock', quantity: 10,
  purchasePrice: 100, currentPrice: 100, purchaseDate: ADDED, createdAt: now, updatedAt: now, ...extra,
})
const demoBond = (extra: Partial<Holding> = {}) => holding('bond', { name: 'Demo Bond', category: 'bond', ...extra })
const demoStock = (extra: Partial<Holding> = {}) => holding('stock', { name: 'Demo Stock', ticker: 'DEMO', exchange: 'PL', ...extra })

let seq = 0
const row = (type: Transaction['type'], date: string, amountPLN: number, extra: Partial<Transaction> = {}): Transaction => {
  const id = `t${++seq}`
  return { id, externalId: id, accountId: 'a1', type, date, amountPLN, source: 'manual', createdAt: now, ...extra }
}
const deposit = (date: string, amountPLN = 1000, accountId = 'a1') => row('deposit', date, amountPLN, { accountId })

/** An account with a Cash row whose today's value is the balance of `transactions`. */
function cashAccount(holdings: Holding[], transactions: Transaction[], extra: Partial<Account> = {}): Account {
  const id = extra.id ?? 'a1'
  const balance = computeAccountCashBalance(transactions, id)
  const cash: Holding = {
    id: `cash_${id}`, accountId: id, name: 'Cash', category: 'cash', quantity: 1, purchasePrice: balance,
    currentPrice: balance, purchaseDate: OPENED, isSynthetic: true, createdAt: now, updatedAt: now,
  }
  return { id, name: 'Demo Broker', type: 'brokerage', createdAt: now, lastUpdated: now, holdings: [cash, ...holdings], ...extra }
}

/** Daily prices from `start` to yesterday: flat at `from`, or a straight line to `to` from `moveFrom`. */
function dailyPrices(start: string, from: number, to = from, moveFrom = start): HoldingPricePoint[] {
  const days = differenceInDays(parseISO(TODAY), parseISO(start))
  const moveDays = differenceInDays(parseISO(TODAY), parseISO(moveFrom))
  return Array.from({ length: days }, (_, i) => {
    const date = format(addDays(parseISO(start), i), 'yyyy-MM-dd')
    const into = differenceInDays(parseISO(date), parseISO(moveFrom))
    return { date, pricePLN: into <= 0 ? from : from + ((to - from) * into) / moveDays }
  })
}

type Histories = Record<string, HoldingPricePoint[]>
function coverageOf(histories: Histories, missing: Holding[] = []): { historicalPrices: HistoricalPricesCache; coverage: HistoryCoverage } {
  const historicalPrices: HistoricalPricesCache = {
    histories: Object.entries(histories).map(([holdingId, prices]) => ({ holdingId, prices })),
    fetchedAt: now,
    expiresAt: now,
  }
  const coverage: HistoryCoverage = {
    historiesMap: new Map(historicalPrices.histories.filter((h) => !missing.some((m) => m.id === h.holdingId)).map((h) => [h.holdingId, h.prices])),
    missing: missing.map((h) => ({ holding: h, off: [] })),
    noHistory: false, allFailed: false, yahooRefused: false, offProviders: [],
  }
  return { historicalPrices, coverage }
}

function change(accounts: Account[], transactions: Transaction[], dateRange: DateRange, histories: Histories = {}, missing: Holding[] = []) {
  const { historicalPrices, coverage } = coverageOf(histories, missing)
  const points = buildChartData({ snapshots: [], accounts, transactions, dateRange, historicalPrices, coverage })
  return rangeChange(points, rangeFlows(accounts, transactions, skippedHoldingIds(coverage)))!
}
const deltas = (accounts: Account[], transactions: Transaction[], histories: Histories = {}, missing: Holding[] = []) =>
  Object.fromEntries(RANGES.map((r) => [r, change(accounts, transactions, r, histories, missing).delta]))
const zero = { '1M': 0, '1Y': 0, ALL: 0 }

beforeEach(() => {
  seq = 0
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(now))
})
afterEach(() => {
  vi.useRealTimers()
})

describe('rangeChange in an account with a Cash row: holdings that came in without cash leaving (#87)', () => {
  it('a bond added by hand at an unchanged price is no change', () => {
    const bond = demoBond()
    const txs = [deposit(OPENED), buildBondBuyTransaction(bond)]
    const accounts = [cashAccount([bond], txs)]
    expect(deltas(accounts, txs)).toEqual(zero)
    // The reported case: 1 000 in cash, a 1 000 PLN bond added on 1 Jun 2025.
    expect(change(accounts, txs, 'ALL')).toEqual({ delta: 0, deltaPercent: 0, sinceDate: OPENED, startEstimated: false })
  })

  it('a stock added by hand (no rows at all) at an unchanged price is no change', () => {
    const stock = demoStock()
    const txs = [deposit(OPENED)]
    const accounts = [cashAccount([stock], txs)]
    expect(deltas(accounts, txs, { stock: dailyPrices(ADDED, 100) })).toEqual(zero)
    expect(change(accounts, txs, 'ALL', { stock: dailyPrices(ADDED, 100) }).deltaPercent).toBe(0)
  })

  it('a holding from an eMakler file is counted once, by its trades, even when they predate its purchase date', () => {
    // eMakler dates the holding on its most recent buy; the earlier one counts from then.
    const stock = demoStock({ purchaseDate: '2025-08-01' })
    const emakler = { ticker: 'DEMO', instrument: 'Demo Stock', source: 'emakler_import' as const }
    const txs = [
      deposit(OPENED),
      row('buy', '2025-06-01T09:00:00.000Z', -500, { ...emakler, quantity: 5 }),
      row('buy', '2025-08-01T09:00:00.000Z', -500, { ...emakler, quantity: 5 }),
    ]
    const accounts = [cashAccount([stock], txs)]
    expect(deltas(accounts, txs, { stock: dailyPrices('2025-06-01', 100) })).toEqual(zero)
  })

  it('a price move still shows, from the money that came in', () => {
    // Added by hand at 100 on 1 Jun 2025; from 1 Nov 2026 the price rises to 120.
    const stock = demoStock({ currentPrice: 120 })
    const txs = [deposit(OPENED)]
    const accounts = [cashAccount([stock], txs)]
    const prices = { stock: dailyPrices(ADDED, 100, 120, '2026-11-01') }
    expect(deltas(accounts, txs, prices)).toEqual({ '1M': 200, '1Y': 200, ALL: 200 })
    // 200 on the 1 000 in cash and the 1 000 paid for the stock.
    expect(change(accounts, txs, 'ALL', prices).deltaPercent).toBeCloseTo(10, 9)
    // The same for a bond added by hand whose value grew from 1 000 to 1 100.
    const bond = demoBond({ currentPrice: 110 })
    const bondTxs = [deposit(OPENED), buildBondBuyTransaction(bond)]
    expect(change([cashAccount([bond], bondTxs)], bondTxs, 'ALL').delta).toBe(100)
  })

  it('a stock bought in the account (cash left) is still no change, and not counted twice', () => {
    const stock = demoStock()
    const txs = [deposit(OPENED, 2000), row('buy', '2025-06-01T09:00:00.000Z', -1000, { ticker: 'DEMO', quantity: 10, source: 'xtb_import' })]
    const accounts = [cashAccount([stock], txs)]
    expect(deltas(accounts, txs, { stock: dailyPrices(ADDED, 100) })).toEqual(zero)
    expect(rangeFlows(accounts, txs)).toEqual([txs[0]])
  })

  it('a stock added by hand and its trade imported later is counted once', () => {
    // Added by hand on 1 Jun 2025, then the XTB buy behind it was imported on 1 Sep 2025:
    // from then on the chart counts the trade's units and the cash it took.
    const stock = demoStock()
    const txs = [deposit(OPENED, 2000), row('buy', '2025-09-01', -1000, { ticker: 'DEMO', quantity: 10, source: 'xtb_import' })]
    const accounts = [cashAccount([stock], txs)]
    expect(deltas(accounts, txs, { stock: dailyPrices(ADDED, 100) })).toEqual(zero)
  })

  it('a bond sale that doesn’t move cash takes the bond out by what it brought, once', () => {
    // A 1 000 PLN bond worth 1 050 when sold on 1 Oct 2026 for 1 050.
    const bond = demoBond({ currentPrice: 105 })
    const buy = buildBondBuyTransaction(bond)
    const before = [deposit(OPENED), buy]
    const open = cashAccount([bond], before)
    const plan = planClose(bond, open, before, { date: '2026-10-01', saleAmountPLN: 1050, feePLN: 0 }, now)
    expect(plan.sale).toMatchObject({ source: 'bond_holding', affectsCash: false })
    expect(plan.filledInBuy).toBeNull()
    const txs = [...before, ...plan.transactions]
    const accounts = moveToClosed([open], bond.id, '2026-10-01', now)
    // Over ALL and 1Y: the 50 it earned. After the sale (1M): nothing.
    // 1Y starts on 25 Nov 2025, part of the way along the bond's straight line.
    const earnedBefore1Y = 50 * (differenceInDays(parseISO('2025-11-25'), parseISO(ADDED)) / differenceInDays(parseISO('2026-10-01'), parseISO(ADDED)))
    expect(deltas(accounts, txs)).toEqual({ '1M': 0, '1Y': expect.closeTo(50 - earnedBefore1Y, 1), ALL: 50 })
    // The sale is one flow out; the bond's units are all explained by its rows.
    expect(rangeFlows(accounts, txs).filter((f) => f.amountPLN < 0)).toEqual([{ date: '2026-10-01', amountPLN: -1050 }])
  })

  it('a bond sale that moves cash isn’t a flow: the money just moves into cash', () => {
    const bond = demoBond({ currentPrice: 105, closedAt: '2026-10-01' })
    const txs = [
      deposit(OPENED), buildBondBuyTransaction(bond),
      row('sell', '2026-10-01', 1050, { source: 'bond_holding', relatedHoldingId: bond.id, quantity: 10, affectsCash: true }),
    ]
    const accounts = [{ ...cashAccount([], txs), closedHoldings: [bond] }]
    expect(deltas(accounts, txs)).toMatchObject({ '1M': 0, ALL: 50 })
    expect(rangeFlows(accounts, txs).filter((f) => f.amountPLN < 0)).toEqual([])
  })

  it('a stock added by hand and closed: its purchase in, its sale out, the gain shows', () => {
    // Close position fills in the buy (no cash) and records the sale (no cash).
    const stock = demoStock({ currentPrice: 120 })
    const before = [deposit(OPENED)]
    const open = cashAccount([stock], before)
    const plan = planClose(stock, open, before, { date: '2026-10-01', saleAmountPLN: 1200, feePLN: 0 }, now)
    expect(plan.filledInBuy).toMatchObject({ affectsCash: false, amountPLN: -1000 })
    const txs = [...before, ...plan.transactions]
    const accounts = moveToClosed([open], stock.id, '2026-10-01', now)
    const prices = { stock: dailyPrices(ADDED, 100, 120, '2026-06-01') }
    expect(change(accounts, txs, 'ALL', prices).delta).toBeCloseTo(200, 6)
    expect(change(accounts, txs, '1M', prices).delta).toBe(0)
  })

  it('an IKE with only bonds added by hand is no change', () => {
    const bonds = [demoBond(), { ...demoBond(), id: 'bond2', purchaseDate: '2026-11-10', quantity: 20 }]
    const txs = bonds.map(buildBondBuyTransaction).map((t) => ({ ...t, accountId: 'ike' }))
    const ike = cashAccount(bonds.map((b) => ({ ...b, accountId: 'ike' })), txs, { id: 'ike', name: 'Demo IKE', type: 'ike' })
    expect(deltas([ike], txs)).toEqual(zero)
  })
})

describe('rangeFlows: holdings no row explains', () => {
  it('a holding added by hand comes in on its purchase date by purchase price × quantity', () => {
    const stock = demoStock({ quantity: 4, purchasePrice: 250 })
    expect(unexplainedHoldingFlows(stock, 'a1', [])).toEqual([{ date: ADDED, amountPLN: 1000 }])
    // Closed with no rows left: its value leaves on the close date at its last price.
    expect(unexplainedHoldingFlows({ ...stock, currentPrice: 300, closedAt: '2026-01-01' }, 'a1', [])).toEqual([
      { date: ADDED, amountPLN: 1000 },
      { date: '2026-01-01', amountPLN: -1200 },
    ])
  })

  it('a holding whose rows explain its units adds nothing', () => {
    const bond = demoBond()
    expect(unexplainedHoldingFlows(bond, 'a1', [buildBondBuyTransaction(bond)])).toEqual([])
    const emakler = row('buy', `${ADDED}T09:00:00.000Z`, -1000, { ticker: 'DEMO', quantity: 10, source: 'emakler_import' })
    expect(unexplainedHoldingFlows(demoStock(), 'a1', [emakler])).toEqual([])
  })

  it('a holding from a file without its cost is valued at its current price', () => {
    // eMakler portfolio row without orders: purchase price unknown (0), dated today.
    const stock = demoStock({ purchasePrice: 0, currentPrice: 90, purchaseDate: TODAY })
    const txs = [deposit(OPENED)]
    const accounts = [cashAccount([stock], txs)]
    expect(unexplainedHoldingFlows(stock, 'a1', [])).toEqual([{ date: TODAY, amountPLN: 900 }])
    expect(deltas(accounts, txs, { stock: [] })).toEqual(zero)
  })

  it('a holding the chart leaves out (no price history) adds nothing', () => {
    const stock = demoStock()
    const txs = [deposit(OPENED)]
    const accounts = [cashAccount([stock], txs)]
    expect(deltas(accounts, txs, {}, [stock])).toEqual(zero)
    // An eMakler holding left out: its trade's money in is taken out again.
    const emakler = row('buy', `${ADDED}T09:00:00.000Z`, -1000, { ticker: 'DEMO', quantity: 10, source: 'emakler_import' })
    expect(deltas(accounts, [...txs, emakler], {}, [stock])).toEqual(zero)
  })

  it('a coin added by hand in an account without a Cash row comes in too', () => {
    const coin = holding('btc', { accountId: 'crypto', name: 'Bitcoin', ticker: 'BTC', category: 'crypto', quantity: 1, purchasePrice: 1000, currentPrice: 1000 })
    const wallet: Account = { id: 'crypto', name: 'Demo Wallet', type: 'crypto', createdAt: now, lastUpdated: now, holdings: [coin] }
    expect(deltas([wallet], [], { btc: dailyPrices(ADDED, 1000) })).toEqual(zero)
  })

  it('statement adjustments still aren’t flows in an account with a Cash row', () => {
    const adjustment = row('buy', '2026-11-10', 0, { externalId: `${ADJUSTMENT_ID_PREFIX}1`, quantity: 1 })
    expect(rangeFlows([cashAccount([], [])], [adjustment])).toEqual([])
  })
})

describe('rangeChange with a holding left out of the chart (no price history)', () => {
  // Next to a flat, priced stock, so there is a line to compare along.
  const flat = holding('flat', { name: 'Demo Flat', ticker: 'FLAT', exchange: 'PL', purchaseDate: OPENED })
  const flatBuy = () => row('buy', OPENED, -1000, { ticker: 'FLAT', quantity: 10, source: 'xtb_import' })
  const prices = { flat: dailyPrices(OPENED, 100) }

  it('bought at two prices: the cash each buy took is no loss', () => {
    const stock = demoStock({ quantity: 20, purchasePrice: 150, currentPrice: 200 })
    const xtb = { ticker: 'DEMO', quantity: 10, source: 'xtb_import' as const }
    const txs = [deposit(OPENED, 10000), flatBuy(), row('buy', ADDED, -1000, xtb), row('buy', '2026-11-15', -2000, xtb)]
    expect(deltas([cashAccount([flat, stock], txs)], txs, prices, [stock])).toEqual(zero)
  })

  it.each([
    ['received', 'receive', 1000, 2000],
    ['sold at three times its cost', 'sell', 1500, 500],
  ] as const)('a coin %s: no gain, as the line is flat', (_, type, amountPLN, quantity) => {
    const coin = holding('hbar', { accountId: 'c', ticker: 'HBAR', exchange: 'CC', category: 'crypto', quantity, purchasePrice: 1, currentPrice: 3 })
    const wallet: Account = { id: 'c', name: 'Demo Wallet', type: 'crypto', createdAt: now, lastUpdated: now, holdings: [coin] }
    const crypto = { accountId: 'c', ticker: 'HBAR', affectsCash: false, source: 'revolut_crypto' as const }
    const txs = [
      deposit(OPENED), flatBuy(), row('buy', ADDED, -1000, { ...crypto, quantity: 1000 }),
      row(type, '2026-11-15', amountPLN, { ...crypto, quantity: type === 'sell' ? 500 : 1000 }),
    ]
    expect(deltas([cashAccount([flat], txs), wallet], txs, prices, [coin])).toEqual(zero)
  })
})

describe('a stock bought and sold before the first import, so it was never a holding', () => {
  const xtb = { ticker: 'OLD', instrument: 'Demo Old', quantity: 10, source: 'xtb_import' as const }
  const log = (salePLN: number) => [deposit(OPENED, 2000), row('buy', '2026-09-25', -1000, xtb), row('sell', '2026-11-15', salePLN, xtb)]
  const valueOn = (accounts: Account[], txs: Transaction[], date: string, histories: Histories = {}) =>
    buildChartData({ snapshots: [], accounts, transactions: txs, dateRange: '3M', ...coverageOf(histories) }).find((p) => p.date === date)?.totalValue

  it('is worth what it cost while held, so buying it is no loss and selling it no gain', () => {
    const txs = log(1000)
    const accounts = [cashAccount([], txs)]
    expect(valueOn(accounts, txs, '2026-10-20')).toBe(2000)
    expect(deltas(accounts, txs)).toEqual(zero)
  })

  it('still shows what the sale earned', () => {
    const txs = log(1300)
    expect(change([cashAccount([], txs)], txs, 'ALL').delta).toBe(300)
  })

  it('is counted apart from the same stock bought again later', () => {
    const again = demoStock({ ticker: 'OLD', name: 'Demo Old', purchaseDate: '2026-11-20', purchasePrice: 150, currentPrice: 150 })
    const txs = [...log(1000), row('buy', '2026-11-20', -1500, xtb)]
    const accounts = [cashAccount([again], txs)]
    const histories = { stock: dailyPrices('2026-11-20', 150) }
    expect(valueOn(accounts, txs, '2026-10-20', histories)).toBe(2000)
    expect(deltas(accounts, txs, histories)).toEqual(zero)
    // And with the new one left out of the chart: its price history couldn't be loaded.
    expect(deltas(accounts, txs, {}, [again])).toEqual(zero)
  })
})
