import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addDays, differenceInDays, format, parseISO } from 'date-fns'
import type { Account, DateRange, HistoricalPricesCache, Holding, HoldingPricePoint, Snapshot, Transaction } from '@/types'
import type { HistoryCoverage } from '@/domain/historyCoverage'
import { buildChartData, cashCountedTransactions, rangeChange, type ChartPoint } from '@/components/charts/chartData'

// Synthetic data only. "Today" is fixed so the ranges don't depend on the real date.
const TODAY = '2026-05-15'
const now = `${TODAY}T12:00:00.000Z`
// CoinGecko-style history: it starts after the 1Y range does (15 May 2025).
const BTC_START = '2025-06-02'

const stock: Holding = {
  id: 'stock', accountId: 'broker', name: 'Demo Stock', category: 'stock', quantity: 10,
  purchasePrice: 100, currentPrice: 100, purchaseDate: '2025-01-10', createdAt: now, updatedAt: now,
}
const btc: Holding = {
  id: 'btc', accountId: 'crypto', name: 'Bitcoin', ticker: 'BTC', category: 'crypto', quantity: 1,
  purchasePrice: 1000, currentPrice: 1500, purchaseDate: '2024-12-01', createdAt: now, updatedAt: now,
}
const broker = (holdings: Holding[], closedHoldings: Holding[] = []): Account => ({
  id: 'broker', name: 'Demo Broker', type: 'brokerage', createdAt: now, lastUpdated: now, holdings, closedHoldings,
})
const cryptoAccount = (holdings: Holding[]): Account => ({
  id: 'crypto', name: 'Demo Crypto', type: 'crypto', createdAt: now, lastUpdated: now, holdings,
})

/** Daily prices from `start` to yesterday, rising in a straight line from `from` to `to` (today's price). */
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
    allFailed: false,
    offProviders: [],
  }
}

const btcHistory = () => cache({ btc: dailyPrices(BTC_START, 1000, 1500) })

function chart(accounts: Account[], dateRange: DateRange, prices = btcHistory(), snapshots: Snapshot[] = [], missing: Holding[] = []) {
  return buildChartData({
    snapshots, accounts, transactions: [], dateRange, historicalPrices: prices, coverage: coverageOf(prices, missing),
  })
}
const valued = (points: ChartPoint[]) => points.filter((p) => p.totalValue !== undefined)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(now))
})
afterEach(() => {
  vi.useRealTimers()
})

describe('buildChartData — a day with an unpriced crypto holding', () => {
  const stockAndBtc = () => [broker([stock]), cryptoAccount([btc])]

  it('1Y: draws no partial total before the crypto history starts; the change starts there', () => {
    const points = chart(stockAndBtc(), '1Y')
    // The line starts on the first fully priced day, at the left edge.
    expect(points[0]).toEqual({ date: BTC_START, totalValue: 2000 })
    expect(points.every((p) => p.totalValue !== undefined)).toBe(true)
    // Never the stock alone (1 000): every point is stock + BTC.
    expect(Math.min(...valued(points).map((p) => p.totalValue!))).toBeGreaterThanOrEqual(2000)
    expect(points.at(-1)).toEqual({ date: TODAY, totalValue: 2500 })

    const change = rangeChange(points, [])!
    expect(change.sinceDate).toBe(BTC_START)
    expect(change.sinceDate).toBe(points[0].date)
    expect(change.delta).toBe(500)
    expect(change.deltaPercent).toBeCloseTo(25, 9)
  })

  it('ALL: adds the first fully priced day between the monthly ticks and starts the line there', () => {
    const points = chart(stockAndBtc(), 'ALL')
    expect(points[0]).toEqual({ date: BTC_START, totalValue: 2000 })
    expect(points[1].date).toBe('2025-07-01')
    expect(points.every((p) => p.totalValue !== undefined)).toBe(true)
    const change = rangeChange(points, [])!
    expect(change.sinceDate).toBe(points[0].date)
    expect(change.delta).toBe(500)
  })

  it('1M: every day is priced, so nothing changes', () => {
    const points = chart(stockAndBtc(), '1M')
    expect(points[0].date).toBe('2026-04-15')
    expect(points.every((p) => p.totalValue !== undefined)).toBe(true)
    expect(rangeChange(points, [])!.sinceDate).toBe('2026-04-15')
  })

  it('a crypto-only account starts where its history starts', () => {
    for (const range of ['1Y', 'ALL'] as const) {
      const points = chart([cryptoAccount([btc])], range)
      expect(points[0], range).toEqual({ date: BTC_START, totalValue: 1000 })
      expect(rangeChange(points, [])!.sinceDate, range).toBe(BTC_START)
      expect(rangeChange(points, [])!.deltaPercent, range).toBeCloseTo(50, 9)
    }
  })

  it('Overview: an account without crypto waits for the other account to be priced', () => {
    const points = chart([broker([stock]), cryptoAccount([btc])], '1Y')
    // Same as one account holding both: the total starts when both are priced.
    expect(points[0].date).toBe(BTC_START)
    // The stock-only account on its own page is unaffected.
    const own = chart([broker([stock])], '1Y')
    expect(own[0]).toEqual({ date: '2025-05-15', totalValue: 1000 })
  })

  it('does not fill unpriced days from snapshots or a line between anchors', () => {
    const snapshot: Snapshot = {
      id: 's1', date: '2025-05-20', totalValue: 1900, allocation: {} as Snapshot['allocation'],
      accountValues: {}, createdAt: now,
    }
    const points = chart(stockAndBtc(), '1Y', btcHistory(), [snapshot])
    expect(points[0]).toEqual({ date: BTC_START, totalValue: 2000 })
    expect(points.some((p) => p.date === '2025-05-20')).toBe(false)
  })

  it('a crypto holding whose history is still loading (no series yet) is left out until it arrives', () => {
    // Pending: neither in the history nor in coverage.missing. The chart stays
    // drawn while it loads, as before.
    const points = chart(stockAndBtc(), '1Y', cache({}))
    expect(points[0]).toEqual({ date: '2025-05-15', totalValue: 1000 })
    expect(points.at(-1)).toEqual({ date: TODAY, totalValue: 2500 })
  })

  it('a skipped holding (no price history) is left out on every day, as before', () => {
    const points = chart(stockAndBtc(), '1Y', btcHistory(), [], [btc])
    expect(points[0]).toEqual({ date: '2025-05-15', totalValue: 1000 })
    expect(points.every((p) => p.totalValue === 1000)).toBe(true)
  })

  it('a closed crypto holding without prices is still interpolated up to its close date', () => {
    const closedBtc: Holding = { ...btc, accountId: 'broker', closedAt: '2025-09-01', currentPrice: 1200 }
    const points = chart([broker([stock], [closedBtc])], '1Y', cache({}))
    expect(points[0].date).toBe('2025-05-15')
    expect(points.every((p) => p.totalValue !== undefined)).toBe(true)
    // Before the close: stock + the interpolated coin; after it: the stock alone.
    expect(points[0].totalValue).toBeGreaterThan(2000)
    expect(points.find((p) => p.date === '2025-09-01')!.totalValue).toBe(1000)
  })

  it('an account without crypto is unchanged: every day has its value, from the range start', () => {
    for (const range of ['1M', '1Y', 'ALL'] as const) {
      const points = chart([broker([stock])], range, cache({}))
      expect(points.every((p) => p.totalValue === 1000), range).toBe(true)
    }
    expect(chart([broker([stock])], 'ALL', cache({}))[0].date).toBe('2025-01-10')
  })
})

describe('buildChartData — a coin bought before its history starts, after the line began', () => {
  it('ALL: starts after the unpriced days instead of bridging them', () => {
    // The stock alone from Jan 2025; BTC bought in Mar 2025, priced from 2 Jun.
    const lateBtc: Holding = { ...btc, purchaseDate: '2025-03-01' }
    const points = buildChartData({
      snapshots: [], accounts: [broker([stock]), cryptoAccount([lateBtc])], transactions: [], dateRange: 'ALL',
      historicalPrices: btcHistory(), coverage: coverageOf(btcHistory()),
    })
    expect(points[0]).toEqual({ date: BTC_START, totalValue: 2000 })
    expect(points.every((p) => p.totalValue !== undefined)).toBe(true)
    expect(rangeChange(points, [])!.sinceDate).toBe(BTC_START)
  })
})

describe('rangeChange from the first fully priced day: deposits and withdrawals', () => {
  it('leaves out a deposit before the line starts and takes out one after it', () => {
    const cash: Holding = {
      id: 'cash_broker', accountId: 'broker', name: 'Cash', category: 'cash', quantity: 1,
      purchasePrice: 0, currentPrice: 2000, purchaseDate: '2025-01-10', isSynthetic: true, createdAt: now, updatedAt: now,
    }
    const deposit = (id: string, date: string): Transaction => ({
      id, externalId: id, accountId: 'broker', type: 'deposit', date, amountPLN: 1000, source: 'manual', createdAt: now,
    })
    const transactions = [deposit('d1', '2025-05-20'), deposit('d2', '2025-09-01')]
    const accounts = [broker([stock, cash]), cryptoAccount([btc])]
    const points = buildChartData({
      snapshots: [], accounts, transactions, dateRange: '1Y',
      historicalPrices: btcHistory(), coverage: coverageOf(btcHistory()),
    })
    // 2 Jun: stock 1 000 + cash 1 000 (first deposit) + BTC 1 000.
    expect(points[0]).toEqual({ date: BTC_START, totalValue: 3000 })
    const change = rangeChange(points, cashCountedTransactions(accounts, transactions))!
    // Today: 1 000 + 2 000 + 1 500 = 4 500; less the 1 000 paid in on 1 Sep → +500.
    expect(change.sinceDate).toBe(BTC_START)
    expect(change.delta).toBe(500)
    expect(change.deltaPercent).toBeCloseTo(12.5, 9)
  })
})
