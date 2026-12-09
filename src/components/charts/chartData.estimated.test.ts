import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addDays, differenceInDays, format, parseISO } from 'date-fns'
import type { Account, DateRange, HistoricalPricesCache, Holding, HoldingPricePoint, Snapshot, Transaction } from '@/types'
import type { HistoryCoverage } from '@/domain/historyCoverage'
import { buildChartData, rangeFlows, rangeChange, splitEstimated, type ChartPoint } from '@/components/charts/chartData'

// Synthetic data only. "Today" is fixed so the ranges don't depend on the real date.
const TODAY = '2026-05-15'
const now = `${TODAY}T12:00:00.000Z`
const PURCHASE = '2025-01-10'
// CoinGecko-style history: it starts after the 1Y range does (15 May 2025).
const BTC_START = '2025-06-02'

// A 1,000 PLN stock with market prices, and 1 BTC bought for 1,000 PLN.
const stock: Holding = {
  id: 'stock', accountId: 'broker', name: 'Demo Stock', ticker: 'DEMO', exchange: 'PL', category: 'stock',
  quantity: 10, purchasePrice: 100, currentPrice: 100, purchaseDate: PURCHASE, createdAt: now, updatedAt: now,
}
const btc: Holding = {
  id: 'btc', accountId: 'crypto', name: 'Bitcoin', ticker: 'BTC', category: 'crypto', quantity: 1,
  purchasePrice: 1000, currentPrice: 1500, purchaseDate: PURCHASE, createdAt: now, updatedAt: now,
}
const broker = (holdings: Holding[], closedHoldings: Holding[] = []): Account => ({
  id: 'broker', name: 'Demo Broker', type: 'brokerage', createdAt: now, lastUpdated: now, holdings, closedHoldings,
})
const cryptoAccount = (holdings: Holding[]): Account => ({
  id: 'crypto', name: 'Demo Crypto', type: 'crypto', createdAt: now, lastUpdated: now, holdings,
})

/** Daily prices from `start` to yesterday, in a straight line from `from` to `to` (today's price). */
function dailyPrices(start: string, from: number, to: number): HoldingPricePoint[] {
  const days = differenceInDays(parseISO(TODAY), parseISO(start))
  return Array.from({ length: days }, (_, i) => ({
    date: format(addDays(parseISO(start), i), 'yyyy-MM-dd'),
    pricePLN: from + ((to - from) * i) / days,
  }))
}

function cache(histories: Record<string, HoldingPricePoint[]>): HistoricalPricesCache {
  return {
    histories: Object.entries(histories).map(([holdingId, prices]) => ({ holdingId, prices })),
    fetchedAt: now,
    expiresAt: now,
  }
}

function coverageOf(prices: HistoricalPricesCache, missing: Holding[] = []): HistoryCoverage {
  return {
    historiesMap: new Map(prices.histories.filter((h) => !missing.some((m) => m.id === h.holdingId))
      .map((h) => [h.holdingId, h.prices])),
    missing: missing.map((holding) => ({ holding, off: [] })),
    noHistory: false,
    allFailed: false, yahooRefused: false,
    offProviders: [],
  }
}

const stockPrices = () => dailyPrices(PURCHASE, 100, 100)
const fullHistory = () => cache({ stock: stockPrices(), btc: dailyPrices(BTC_START, 1000, 1500) })

function chart(
  accounts: Account[], dateRange: DateRange, prices = fullHistory(),
  { snapshots = [], missing = [], transactions = [] }: { snapshots?: Snapshot[]; missing?: Holding[]; transactions?: Transaction[] } = {},
) {
  return buildChartData({
    snapshots, accounts, transactions, dateRange, historicalPrices: prices, coverage: coverageOf(prices, missing),
  })
}
const at = (points: ChartPoint[], date: string) => points.find((p) => p.date === date)!
/** The biggest move between two neighbouring points. */
const biggestStep = (points: ChartPoint[]) =>
  Math.max(...points.slice(1).map((p, i) => Math.abs(p.totalValue! - points[i].totalValue!)))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(now))
})
afterEach(() => {
  vi.useRealTimers()
})

describe('buildChartData — crypto before its price history starts', () => {
  const stockAndBtc = () => [broker([stock]), cryptoAccount([btc])]

  it('1Y: estimates the coin instead of leaving it out, with no jump where its prices start', () => {
    const points = chart(stockAndBtc(), '1Y')
    expect(points[0]).toMatchObject({ date: '2025-05-15', estimated: true, pricedFrom: BTC_START })
    // 1 Jun is estimated, 2 Jun is priced: both are stock 1 000 + BTC 1 000.
    expect(at(points, '2025-06-01')).toEqual({ date: '2025-06-01', totalValue: 2000, estimated: true, pricedFrom: BTC_START })
    expect(at(points, BTC_START)).toEqual({ date: BTC_START, totalValue: 2000 })
    expect(points.filter((p) => p.date >= BTC_START).every((p) => !p.estimated)).toBe(true)
    expect(points.every((p) => p.totalValue !== undefined)).toBe(true)
    expect(Math.min(...points.map((p) => p.totalValue!))).toBeGreaterThanOrEqual(2000)
    expect(biggestStep(points)).toBeLessThan(5)
    expect(points.at(-1)).toEqual({ date: TODAY, totalValue: 2500 })

    const change = rangeChange(points, [])!
    expect(change.sinceDate).toBe(points[0].date)
    expect(change.startEstimated).toBe(true)
    expect(change.delta).toBe(500)
  })

  it('1M: every day is priced, so nothing is estimated', () => {
    const points = chart(stockAndBtc(), '1M')
    expect(points.some((p) => p.estimated)).toBe(false)
    expect(rangeChange(points, [])).toMatchObject({ sinceDate: '2026-04-15', startEstimated: false })
  })

  it('ALL: starts at the first purchase again, and turns priced on the day prices start', () => {
    const points = chart(stockAndBtc(), 'ALL')
    expect(points[0]).toEqual({ date: PURCHASE, totalValue: 2000, estimated: true, pricedFrom: BTC_START })
    // The boundary day is added between the monthly ticks.
    expect(at(points, '2025-06-01')).toMatchObject({ estimated: true, pricedFrom: BTC_START })
    expect(at(points, BTC_START)).toEqual({ date: BTC_START, totalValue: 2000 })
    expect(points.map((p) => p.date)).toEqual([...points.map((p) => p.date)].sort())
    expect(rangeChange(points, [])).toMatchObject({ sinceDate: PURCHASE, startEstimated: true, delta: 500 })
  })

  it('a crypto-only account starts at the purchase; its early points are estimated', () => {
    const points = chart([cryptoAccount([btc])], 'ALL')
    expect(points[0]).toEqual({ date: PURCHASE, totalValue: 1000, estimated: true, pricedFrom: BTC_START })
    // Halfway between the purchase (1 000) and the first price (1 000): still 1 000.
    expect(at(points, '2025-03-01')).toMatchObject({ totalValue: 1000, estimated: true })
    expect(at(points, BTC_START)).toEqual({ date: BTC_START, totalValue: 1000 })
    const change = rangeChange(points, [])!
    expect(change).toMatchObject({ sinceDate: PURCHASE, startEstimated: true, delta: 500 })
    expect(change.deltaPercent).toBeCloseTo(50, 9)
  })

  it('a coin bought for less than its first known price rises in a straight line to it', () => {
    const cheap = { ...btc, purchasePrice: 500 }
    const points = chart([cryptoAccount([cheap])], 'ALL')
    expect(points[0].totalValue).toBe(500)
    const before = at(points, '2025-06-01').totalValue!
    expect(before).toBeGreaterThan(990)
    expect(before).toBeLessThan(1000)
  })

  it('Overview: the account without crypto is priced on its own page', () => {
    const own = chart([broker([stock])], '1Y')
    expect(own.some((p) => p.estimated)).toBe(false)
    expect(own[0]).toEqual({ date: '2025-05-15', totalValue: 1000 })
    expect(rangeChange(own, [])).toMatchObject({ startEstimated: false })
  })

  it('a crypto holding whose history is still loading (no series yet) is left out until it arrives', () => {
    const points = chart(stockAndBtc(), '1Y', cache({ stock: stockPrices() }))
    expect(points[0]).toEqual({ date: '2025-05-15', totalValue: 1000 })
    expect(points.at(-1)).toEqual({ date: TODAY, totalValue: 2500 })
  })

  it('a skipped holding (no price history) is left out on every day, as before', () => {
    const points = chart(stockAndBtc(), '1Y', fullHistory(), { missing: [btc] })
    expect(points.every((p) => p.totalValue === 1000 && !p.estimated)).toBe(true)
  })

  it('a closed crypto holding without prices is interpolated up to its close date, and marked estimated', () => {
    const closedBtc: Holding = { ...btc, accountId: 'broker', closedAt: '2025-09-01', currentPrice: 1200 }
    const points = chart([broker([stock], [closedBtc])], '1Y', cache({ stock: stockPrices() }))
    expect(points[0]).toMatchObject({ date: '2025-05-15', estimated: true })
    expect(points[0].totalValue).toBeGreaterThan(2000)
    expect(at(points, '2025-09-01')).toEqual({ date: '2025-09-01', totalValue: 1000 })
  })

  it('does not mark snapshot values or today as estimated', () => {
    const snapshot: Snapshot = {
      id: 's1', date: '2025-05-20', totalValue: 1900, allocation: {} as Snapshot['allocation'],
      accountValues: {}, createdAt: now,
    }
    // No price history at all: past days come from the snapshot and the line to today.
    const points = buildChartData({ snapshots: [snapshot], accounts: [broker([stock])], transactions: [], dateRange: '1M' })
    expect(points.some((p) => p.estimated)).toBe(false)
  })
})

describe('buildChartData — other estimated holdings', () => {
  it('a stock without price history is estimated, like before only now marked', () => {
    const points = chart([broker([stock])], '1Y', cache({}))
    expect(points.every((p) => p.totalValue === 1000)).toBe(true)
    expect(points.slice(0, -1).every((p) => p.estimated && p.pricedFrom === TODAY)).toBe(true)
    expect(points.at(-1)).toEqual({ date: TODAY, totalValue: 1000 })
    expect(rangeChange(points, [])).toMatchObject({ startEstimated: true })
  })

  it('a closed stock without cached prices is estimated; a closed bond is not', () => {
    const closedStock: Holding = { ...stock, id: 'cs', closedAt: '2026-05-01' }
    const closedBond: Holding = { ...bond, id: 'cb', closedAt: '2026-05-01' }
    expect(chart([broker([], [closedStock])], '1M', cache({}))[0]).toMatchObject({ estimated: true })
    expect(chart([broker([], [closedBond])], '1M', cache({}))[0].estimated).toBeUndefined()
  })
})

const bond: Holding = { ...stock, id: 'bond', name: 'Demo Bond', ticker: undefined, exchange: undefined, category: 'bond' }
const bondAccount: Account = {
  id: 'bonds', name: 'Demo Bonds', type: 'brokerage', createdAt: now, lastUpdated: now,
  holdings: [{ ...bond, accountId: 'bonds' }],
}

describe('buildChartData — bonds and holdings without a ticker are never estimated', () => {
  it('a bond-only account: no estimated points, with or without its straight-line series in the cache', () => {
    for (const prices of [cache({}), cache({ bond: dailyPrices(PURCHASE, 100, 100) })]) {
      for (const range of ['1M', '1Y', 'ALL'] as const) {
        const points = chart([bondAccount], range, prices)
        expect(points.some((p) => p.estimated), range).toBe(false)
        expect(rangeChange(points, [])?.startEstimated, range).toBe(false)
      }
    }
  })

  it('a stock without a ticker is valued the same way and not estimated', () => {
    const manual: Holding = { ...stock, id: 'manual', ticker: undefined, exchange: undefined }
    expect(chart([broker([manual])], '1Y', cache({})).some((p) => p.estimated)).toBe(false)
  })

  it('Overview: a bond account and a priced stock account have no estimated points', () => {
    const points = chart([bondAccount, broker([stock])], 'ALL', cache({ stock: stockPrices() }))
    expect(points.some((p) => p.estimated)).toBe(false)
    expect(rangeChange(points, [])).toMatchObject({ sinceDate: PURCHASE, startEstimated: false })
  })

  it('a bond account plus crypto before its history: estimated only on the crypto days', () => {
    const points = chart([bondAccount, cryptoAccount([btc])], '1Y')
    expect(points.filter((p) => p.estimated).every((p) => p.date < BTC_START)).toBe(true)
    expect(at(points, '2025-06-01')).toMatchObject({ estimated: true, pricedFrom: BTC_START })
    expect(points.filter((p) => p.date >= BTC_START).some((p) => p.estimated)).toBe(false)
    expect(rangeChange(points, [])).toMatchObject({ startEstimated: true })
  })
})

describe('rangeChange from an estimated start: deposits and withdrawals', () => {
  it('counts a deposit before the first point as held and takes out one after it', () => {
    const cash: Holding = {
      id: 'cash_broker', accountId: 'broker', name: 'Cash', category: 'cash', quantity: 1,
      purchasePrice: 0, currentPrice: 2000, purchaseDate: '2025-01-05', isSynthetic: true, createdAt: now, updatedAt: now,
    }
    const deposit = (id: string, date: string): Transaction => ({
      id, externalId: id, accountId: 'broker', type: 'deposit', date, amountPLN: 1000, source: 'manual', createdAt: now,
    })
    const transactions = [deposit('d1', '2025-01-05'), deposit('d2', '2025-09-01')]
    const accounts = [broker([stock, cash]), cryptoAccount([btc])]
    const points = chart(accounts, 'ALL', fullHistory(), { transactions })
    // 5 Jan: the first deposit only.
    expect(points[0]).toEqual({ date: '2025-01-05', totalValue: 1000 })
    const change = rangeChange(points, rangeFlows(accounts, transactions))!
    expect(change.sinceDate).toBe('2025-01-05')
    // Not estimated: on 5 Jan nothing else was held yet.
    expect(change.startEstimated).toBe(false)
    // Today 1 000 + 2 000 + 1 500 = 4 500, less the 1 000 paid in on 1 Sep and
    // the stock and the coin added by hand on 10 Jan (no rows: money in at their
    // purchase price, 1 000 each, #87): +500, the coin's rise.
    expect(change.delta).toBe(500)

    const year = chart(accounts, '1Y', fullHistory(), { transactions })
    const yearChange = rangeChange(year, rangeFlows(accounts, transactions))!
    // From 15 May 2025 (stock 1 000 + cash 1 000 + BTC est. 1 000): +500 after the 1 Sep deposit.
    expect(year[0]).toMatchObject({ date: '2025-05-15', totalValue: 3000, estimated: true })
    expect(yearChange).toMatchObject({ sinceDate: '2025-05-15', startEstimated: true, delta: 500 })
    expect(yearChange.deltaPercent).toBeCloseTo(12.5, 9)
  })
})

describe('splitEstimated', () => {
  it('puts each point on its line, and the priced point next to an estimate on both, so they meet', () => {
    const rows = splitEstimated([
      { date: '2025-05-30', totalValue: 1, estimated: true },
      { date: '2025-05-31', totalValue: 2, estimated: true },
      { date: '2025-06-01', totalValue: 3 },
      { date: '2025-06-02', totalValue: 4 },
    ])
    expect(rows.map((r) => [r.estimatedValue, r.pricedValue])).toEqual([
      [1, undefined],
      [2, undefined],
      [3, 3],
      [undefined, 4],
    ])
  })

  it('joins an estimated stretch to the priced points on both sides', () => {
    const rows = splitEstimated([
      { date: 'a', totalValue: 1 },
      { date: 'b', totalValue: 2, estimated: true },
      { date: 'c', totalValue: 3 },
      { date: 'd', totalValue: 4 },
    ])
    expect(rows.map((r) => r.estimatedValue)).toEqual([1, 2, 3, undefined])
    expect(rows.map((r) => r.pricedValue)).toEqual([1, undefined, 3, 4])
  })

  it('leaves points without a value off both lines', () => {
    const rows = splitEstimated([
      { date: 'a', totalValue: undefined },
      { date: 'b', totalValue: 2, estimated: true },
      { date: 'c', totalValue: 3 },
    ])
    expect(rows[0]).toEqual({ date: 'a', totalValue: undefined })
  })

  it('chart data with an estimated start splits into two lines meeting on the first priced day', () => {
    const rows = splitEstimated(chart([broker([stock]), cryptoAccount([btc])], '1Y'))
    const boundary = rows.find((r) => r.date === BTC_START)!
    expect(boundary.estimatedValue).toBe(2000)
    expect(boundary.pricedValue).toBe(2000)
    expect(rows.filter((r) => r.estimatedValue !== undefined).at(-1)!.date).toBe(BTC_START)
    expect(rows.find((r) => r.pricedValue !== undefined)!.date).toBe(BTC_START)
  })
})
