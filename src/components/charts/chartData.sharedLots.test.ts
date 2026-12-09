import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addDays, differenceInDays, format, parseISO } from 'date-fns'
import type { Account, DateRange, HistoricalPricesCache, Holding, HoldingPricePoint, Transaction } from '@/types'
import type { HistoryCoverage } from '@/domain/historyCoverage'
import { buildChartData, rangeChange, rangeFlows, skippedHoldingIds, unexplainedPositionFlows } from '@/components/charts/chartData'
import { computeAccountCashBalance, getTotalValue } from '@/domain/calculations'

// Made-up data only: two lots of one stock (10 and 5 units at 100 PLN) and the
// imported buys behind them. "Today" is fixed so the ranges don't depend on the real date.
const TODAY = '2026-11-25'
const now = `${TODAY}T12:00:00.000Z`
const RANGES: DateRange[] = ['1M', '3M', '6M', '1Y', 'ALL']

const lot = (id: string, quantity: number, purchaseDate: string, extra: Partial<Holding> = {}): Holding => ({
  id, accountId: 'a1', name: 'Demo Stock', ticker: 'DEMO', exchange: 'PL', category: 'stock', quantity,
  purchasePrice: 100, currentPrice: 100, purchaseDate, createdAt: now, updatedAt: now, ...extra,
})

let seq = 0
const row = (type: Transaction['type'], date: string, amountPLN: number, extra: Partial<Transaction> = {}): Transaction => {
  const id = `t${++seq}`
  return { id, externalId: id, accountId: 'a1', type, date, amountPLN, source: 'xtb_import', createdAt: now, ...extra }
}
const buy = (date: string, quantity: number) => row('buy', date, -quantity * 100, { ticker: 'DEMO', instrument: 'Demo Stock', quantity })

function cashAccount(holdings: Holding[], transactions: Transaction[]): Account {
  const balance = computeAccountCashBalance(transactions, 'a1')
  const cash: Holding = {
    id: 'cash_a1', accountId: 'a1', name: 'Cash', category: 'cash', quantity: 1, purchasePrice: balance,
    currentPrice: balance, purchaseDate: '2026-01-01', isSynthetic: true, createdAt: now, updatedAt: now,
  }
  return { id: 'a1', name: 'Demo Broker', type: 'brokerage', createdAt: now, lastUpdated: now, holdings: [cash, ...holdings] }
}

/** Flat daily prices from `start` to yesterday. */
function flatPrices(start: string, price: number): HoldingPricePoint[] {
  const days = differenceInDays(parseISO(TODAY), parseISO(start))
  return Array.from({ length: days }, (_, i) => ({ date: format(addDays(parseISO(start), i), 'yyyy-MM-dd'), pricePLN: price }))
}

function chart(accounts: Account[], transactions: Transaction[], dateRange: DateRange, ids: string[]) {
  const historicalPrices: HistoricalPricesCache = {
    histories: ids.map((holdingId) => ({ holdingId, prices: flatPrices('2026-01-01', 100) })),
    fetchedAt: now,
    expiresAt: now,
  }
  const coverage: HistoryCoverage = {
    historiesMap: new Map(historicalPrices.histories.map((h) => [h.holdingId, h.prices])),
    missing: [], noHistory: false, allFailed: false, yahooRefused: false, offProviders: [],
  }
  const points = buildChartData({ snapshots: [], accounts, transactions, dateRange, historicalPrices, coverage })
  return { points, change: rangeChange(points, rangeFlows(accounts, transactions, skippedHoldingIds(coverage)))! }
}

beforeEach(() => {
  seq = 0
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(now))
})
afterEach(() => vi.useRealTimers())

describe('two lots of one ticker with imported trades', () => {
  // 1 500 PLN in, 10 units bought in January and 5 in March: 1 500 PLN of stock, no cash left.
  const setup = (secondLotDate: string) => {
    const transactions = [row('deposit', '2026-01-02', 1500), buy('2026-01-10', 10), buy('2026-03-10', 5)]
    const accounts = [cashAccount([lot('a', 10, '2026-01-10'), lot('b', 5, secondLotDate)], transactions)]
    return { accounts, transactions }
  }

  it.each(RANGES)('values the units the trades say are held, not twice, on %s', (range) => {
    const { accounts, transactions } = setup('2026-03-10')
    expect(getTotalValue(accounts)).toBe(1500)
    const { points } = chart(accounts, transactions, range, ['a', 'b'])
    const valued = points.filter((p) => p.totalValue !== undefined && p.date >= '2026-01-02')
    expect(valued.length).toBeGreaterThan(1)
    for (const p of valued) expect(p.totalValue).toBeCloseTo(1500)
  })

  it.each(RANGES)('shows no change on %s when prices stay flat', (range) => {
    const { accounts, transactions } = setup('2026-03-10')
    expect(chart(accounts, transactions, range, ['a', 'b']).change.delta).toBe(0)
  })

  it.each(RANGES)('splits the units both lots already shared before the second buy, on %s', (range) => {
    // Both lots dated January: until March only 10 units are held, shared between them.
    const { accounts, transactions } = setup('2026-01-10')
    const { points, change } = chart(accounts, transactions, range, ['a', 'b'])
    for (const p of points.filter((p) => p.totalValue !== undefined && p.date >= '2026-01-02')) {
      expect(p.totalValue).toBeCloseTo(1500)
    }
    expect(change.delta).toBe(0)
  })
})

describe('the flows of lots that share a ticker', () => {
  it('adds no money for units the shared trades explain', () => {
    const transactions = [buy('2026-01-10', 10), buy('2026-03-10', 5)]
    expect(unexplainedPositionFlows([lot('a', 10, '2026-01-10'), lot('b', 5, '2026-03-10')], 'a1', transactions)).toEqual([])
    expect(unexplainedPositionFlows([lot('a', 10, '2026-01-10'), lot('b', 5, '2026-01-10')], 'a1', transactions)).toEqual([])
  })

  it('counts lots added by hand with no trades behind them on their own, as before', () => {
    const flows = unexplainedPositionFlows([lot('a', 10, '2026-01-10'), lot('b', 5, '2026-03-10', { purchasePrice: 120 })], 'a1', [])
    expect(flows).toEqual([
      { date: '2026-01-10', amountPLN: 1000 },
      { date: '2026-03-10', amountPLN: 600 },
    ])
  })

  it('adds nothing for a lot the trades don’t cover: only the units they say are held are valued', () => {
    // Lots of 10 and 5 but only 10 units bought: the other 5 came from nowhere.
    const transactions = [buy('2026-01-10', 10)]
    const flows = unexplainedPositionFlows([lot('a', 10, '2026-01-10'), lot('b', 5, '2026-03-10')], 'a1', transactions)
    expect(flows.reduce((sum, f) => sum + f.amountPLN, 0)).toBe(0)
  })

  it('makes rangeFlows hold only the deposit for an account with two shared lots', () => {
    const transactions = [row('deposit', '2026-01-02', 1500), buy('2026-01-10', 10), buy('2026-03-10', 5)]
    const accounts = [cashAccount([lot('a', 10, '2026-01-10'), lot('b', 5, '2026-03-10')], transactions)]
    expect(rangeFlows(accounts, transactions)).toEqual([transactions[0]])
  })
})
