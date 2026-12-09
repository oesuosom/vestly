import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addDays, differenceInDays, format, parseISO } from 'date-fns'
import type { Account, DateRange, HistoricalPricesCache, Holding, HoldingPricePoint, Transaction } from '@/types'
import type { HistoryCoverage } from '@/domain/historyCoverage'
import { buildChartData, rangeChange, rangeFlows } from '@/components/charts/chartData'

// Synthetic data only. "Today" is fixed so the ranges don't depend on the real date.
const TODAY = '2026-11-25'
const now = `${TODAY}T12:00:00.000Z`
const FIRST_BUY = '2025-01-01'

const btc = (quantity: number, currentPrice: number, extra: Partial<Holding> = {}): Holding => ({
  id: 'btc', accountId: 'crypto', name: 'Bitcoin', ticker: 'BTC', category: 'crypto', quantity,
  purchasePrice: 1000, currentPrice, purchaseDate: FIRST_BUY, createdAt: now, updatedAt: now, ...extra,
})
const cryptoAccount = (holdings: Holding[], closedHoldings: Holding[] = []): Account => ({
  id: 'crypto', name: 'Demo Crypto', type: 'crypto', createdAt: now, lastUpdated: now, holdings, closedHoldings,
})

let seq = 0
/** A coin row. `amountPLN` is signed: a buy's is negative, a sale's positive. */
const trade = (type: Transaction['type'], date: string, quantity: number, amountPLN: number, externalId?: string): Transaction => {
  const id = `t${++seq}`
  return {
    id, externalId: externalId ?? id, accountId: 'crypto', type, date: `${date}T10:00:00.000Z`, amountPLN,
    ticker: 'BTC', instrument: 'Bitcoin', quantity, pricePerUnitPLN: quantity ? Math.abs(amountPLN) / quantity : 0,
    source: 'revolut_crypto', affectsCash: false, createdAt: now,
  }
}
const fee = (trade: Transaction, amountPLN: number): Transaction => ({
  id: `${trade.id}-fee`, externalId: `${trade.externalId}-fee`, accountId: trade.accountId, type: 'fee',
  date: trade.date, amountPLN, source: 'revolut_crypto', affectsCash: false, createdAt: now,
})

/** Daily prices from `start` to yesterday: `from` until `moveFrom`, then a straight line to `to` (today's price). */
function dailyPrices(start: string, from: number, to = from, moveFrom = start): HoldingPricePoint[] {
  const days = differenceInDays(parseISO(TODAY), parseISO(start))
  const moveDays = differenceInDays(parseISO(TODAY), parseISO(moveFrom))
  return Array.from({ length: days }, (_, i) => {
    const date = format(addDays(parseISO(start), i), 'yyyy-MM-dd')
    const into = differenceInDays(parseISO(date), parseISO(moveFrom))
    return { date, pricePLN: into <= 0 ? from : from + ((to - from) * into) / moveDays }
  })
}

function chart(accounts: Account[], transactions: Transaction[], dateRange: DateRange, histories: Record<string, HoldingPricePoint[]>) {
  const historicalPrices: HistoricalPricesCache = {
    histories: Object.entries(histories).map(([holdingId, prices]) => ({ holdingId, prices })),
    fetchedAt: now,
    expiresAt: now,
  }
  const coverage: HistoryCoverage = {
    historiesMap: new Map(historicalPrices.histories.map((h) => [h.holdingId, h.prices])),
    missing: [], noHistory: false, allFailed: false, yahooRefused: false, offProviders: [],
  }
  return buildChartData({ snapshots: [], accounts, transactions, dateRange, historicalPrices, coverage })
}
const change = (accounts: Account[], transactions: Transaction[], dateRange: DateRange, histories: Record<string, HoldingPricePoint[]>) =>
  rangeChange(chart(accounts, transactions, dateRange, histories), rangeFlows(accounts, transactions))!

beforeEach(() => {
  seq = 0
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(now))
})
afterEach(() => {
  vi.useRealTimers()
})

describe('rangeChange in an account without a Cash row (crypto)', () => {
  it('buying more coins at an unchanged price is no change (#85)', () => {
    const txs = [trade('buy', FIRST_BUY, 1, -1000), trade('buy', '2025-06-01', 1, -1000)]
    const accounts = [cryptoAccount([btc(2, 1000)])]
    const prices = { btc: dailyPrices(FIRST_BUY, 1000) }
    expect(change(accounts, txs, 'ALL', prices)).toEqual({ delta: 0, deltaPercent: 0, sinceDate: FIRST_BUY, startEstimated: false })
    for (const range of ['1M', '1Y'] as const) expect(change(accounts, txs, range, prices).delta, range).toBe(0)
  })

  it('a buy and then a price move: only the price move counts', () => {
    // 1 BTC from 2025, another on 1 Jun 2026; from then on the price rises from 1 000 to 1 500.
    const txs = [trade('buy', FIRST_BUY, 1, -1000), trade('buy', '2026-06-01', 1, -1000)]
    const accounts = [cryptoAccount([btc(2, 1500)])]
    const prices = { btc: dailyPrices(FIRST_BUY, 1000, 1500, '2026-06-01') }
    expect(change(accounts, txs, 'ALL', prices).delta).toBe(1000)
    // 1Y: 1 000 at the start, 1 000 paid in, 3 000 today: +1 000 on 2 000.
    const year = change(accounts, txs, '1Y', prices)
    expect(year).toMatchObject({ delta: 1000, sinceDate: '2025-11-25' })
    expect(year.deltaPercent).toBeCloseTo(50, 9)
  })

  it('a sale at an unchanged price is no change', () => {
    const txs = [trade('buy', FIRST_BUY, 2, -2000), trade('sell', '2026-06-01', 1, 1000)]
    const accounts = [cryptoAccount([btc(1, 1000)])]
    const prices = { btc: dailyPrices(FIRST_BUY, 1000) }
    for (const range of ['1Y', 'ALL'] as const) expect(change(accounts, txs, range, prices).delta, range).toBe(0)
  })

  it('selling everything at an unchanged price is no change', () => {
    const txs = [trade('buy', FIRST_BUY, 1, -1000), trade('sell', '2026-06-01', 1, 1000)]
    const closed = btc(1, 1000, { closedAt: '2026-06-01' })
    const accounts = [cryptoAccount([], [closed])]
    const prices = { btc: dailyPrices(FIRST_BUY, 1000) }
    const year = change(accounts, txs, '1Y', prices)
    // 1 000 at the start, 0 today, 1 000 taken out: nothing left as the base.
    expect(year).toEqual({ delta: 0, deltaPercent: null, sinceDate: '2025-11-25', startEstimated: false })
  })

  it('a fee counts once: a buy costs what was paid, a sale brings what was received', () => {
    // Revolut statement rows, fee on top: the buy's fee adds to what was paid,
    // the sale's fee takes from what it brought.
    const first = trade('buy', FIRST_BUY, 2, -2000, 'revolut-stmt-BTC-buy-2025-01-01T10:00:00.000Z-2-1')
    const buy = trade('buy', '2026-03-01', 1, -1000, 'revolut-stmt-BTC-buy-2026-03-01T10:00:00.000Z-1-1')
    const sell = trade('sell', '2026-06-01', 1, 1000, 'revolut-stmt-BTC-sell-2026-06-01T10:00:00.000Z-1-1')
    const txs = [first, buy, fee(buy, -10), sell, fee(sell, -10)]
    const accounts = [cryptoAccount([btc(2, 1000)])]
    const prices = { btc: dailyPrices(FIRST_BUY, 1000) }
    expect(rangeFlows(accounts, txs).map((f) => f.amountPLN)).toEqual([2000, 1010, -990])
    // The price never moved: the two fees are the only loss.
    for (const range of ['1Y', 'ALL'] as const) expect(change(accounts, txs, range, prices).delta, range).toBe(-20)
  })

  it('a fee taken out of the trade counts once too', () => {
    // Fee taken out: the buy is stored as Value − Fee and the fee row as −Fee,
    // so what was paid is still the statement's Value.
    const first = trade('buy', FIRST_BUY, 1, -1000)
    const buy = trade('buy', '2026-03-01', 0.99, -990, 'revolut-stmt-BTC-buy-2026-03-01T10:00:00.000Z-1-1')
    const txs = [first, buy, fee(buy, -10)]
    const accounts = [cryptoAccount([btc(1.99, 1000)])]
    const prices = { btc: dailyPrices(FIRST_BUY, 1000) }
    expect(rangeFlows(accounts, txs).map((f) => f.amountPLN)).toEqual([1000, 1000])
    expect(change(accounts, txs, 'ALL', prices).delta).toBe(-10)
  })

  it('a fee row not paired with a trade is not a flow', () => {
    const txs = [trade('buy', FIRST_BUY, 1, -1000), { ...fee(trade('buy', '2026-03-01', 0, 0), -10), externalId: 'other-fee' }]
    expect(rangeFlows([cryptoAccount([btc(1, 1000)])], txs).map((f) => f.amountPLN)).toEqual([1000])
  })

  it('a Revolut statement adjustment is not a flow', () => {
    const adjust = trade('receive', '2026-06-01', 0.01, 0, 'revolut-stmt-adjust-BTC-2026-06-01-0.01')
    const txs = [trade('buy', FIRST_BUY, 1, -1000), adjust]
    const accounts = [cryptoAccount([btc(1.01, 1000)])]
    expect(rangeFlows(accounts, txs).map((f) => f.amountPLN)).toEqual([1000])
    // The extra coins are worth 10 PLN today.
    expect(change(accounts, txs, 'ALL', { btc: dailyPrices(FIRST_BUY, 1000) }).delta).toBe(10)
  })

  it('sends and receives of coins are not flows', () => {
    const txs = [trade('buy', FIRST_BUY, 1, -1000), trade('receive', '2026-03-01', 1, 1000), trade('send', '2026-06-01', 0.5, 0)]
    const accounts = [cryptoAccount([btc(1.5, 1000)])]
    expect(rangeFlows(accounts, txs).map((f) => f.amountPLN)).toEqual([1000])
    // 1 coin received (+1 000), half a coin sent away (−500).
    expect(change(accounts, txs, 'ALL', { btc: dailyPrices(FIRST_BUY, 1000) }).delta).toBe(500)
  })

  it('from an estimated start, a later buy is still taken out', () => {
    // CoinGecko-style history that starts after the 1Y range does: the start is
    // a straight line from the purchase price (1 000) to the first price (1 200).
    const txs = [trade('buy', FIRST_BUY, 1, -1000), trade('buy', '2026-06-01', 1, -1200)]
    const accounts = [cryptoAccount([btc(2, 1200)])]
    const prices = { btc: dailyPrices('2026-03-01', 1200) }
    const year = change(accounts, txs, '1Y', prices)
    expect(year.startEstimated).toBe(true)
    // Start 1 BTC est. on 25 Nov 2025; today 2 400, less the 1 200 paid on 1 Jun.
    const start = chart(accounts, txs, '1Y', prices)[0].totalValue!
    expect(year.delta).toBeCloseTo(1200 - start, 2)
    expect(change(accounts, txs, 'ALL', prices)).toMatchObject({ delta: 200, startEstimated: true })
  })
})

describe('rangeChange on Overview: a crypto account next to an account with a Cash row', () => {
  it('each account follows its own rule', () => {
    const stock: Holding = {
      id: 'stock', accountId: 'broker', name: 'Demo Stock', ticker: 'DEMO', exchange: 'PL', category: 'stock',
      quantity: 10, purchasePrice: 100, currentPrice: 110, purchaseDate: '2026-02-01', createdAt: now, updatedAt: now,
    }
    const cash: Holding = {
      id: 'cash_broker', accountId: 'broker', name: 'Cash', category: 'cash', quantity: 1,
      purchasePrice: 4000, currentPrice: 4000, purchaseDate: FIRST_BUY, isSynthetic: true, createdAt: now, updatedAt: now,
    }
    const broker: Account = {
      id: 'broker', name: 'Demo Broker', type: 'brokerage', createdAt: now, lastUpdated: now, holdings: [stock, cash],
    }
    const brokerTx = (type: Transaction['type'], date: string, amountPLN: number, extra: Partial<Transaction> = {}): Transaction => ({
      id: `b-${type}-${date}`, externalId: `b-${type}-${date}`, accountId: 'broker', type, date: `${date}T09:00:00.000Z`,
      amountPLN, source: 'manual', createdAt: now, ...extra,
    })
    const txs = [
      brokerTx('deposit', FIRST_BUY, 1000),
      brokerTx('deposit', '2026-01-15', 4000),
      // A buy inside the broker only moves its cash into the stock: not a flow.
      brokerTx('buy', '2026-02-01', -1000, { ticker: 'DEMO', instrument: 'Demo Stock', quantity: 10 }),
      trade('buy', FIRST_BUY, 1, -1000),
      trade('buy', '2026-06-01', 1, -1000),
    ]
    const accounts = [broker, cryptoAccount([btc(2, 1000)])]
    const prices = { btc: dailyPrices(FIRST_BUY, 1000), stock: dailyPrices('2026-02-01', 100, 110) }
    expect(rangeFlows(accounts, txs).map((f) => f.amountPLN)).toEqual([1000, 4000, 1000, 1000])
    // Only the stock moved: 10 × (110 − 100).
    for (const range of ['1Y', 'ALL'] as const) expect(change(accounts, txs, range, prices).delta, range).toBe(100)
    // Its own page, as before: the broker's deposits only.
    const brokerTxs = txs.filter((t) => t.accountId === 'broker')
    expect(change([broker], brokerTxs, 'ALL', prices).delta).toBe(100)
    const cryptoTxs = txs.filter((t) => t.accountId === 'crypto')
    expect(change([cryptoAccount([btc(2, 1000)])], cryptoTxs, 'ALL', prices).delta).toBe(0)
  })
})
