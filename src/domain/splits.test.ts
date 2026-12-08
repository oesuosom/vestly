import { describe, expect, it } from 'vitest'
import type { Account, HistoricalPricesCache, Holding, StockSplit, Transaction } from '@/types'
import { splitAdjustedTransactions, splitFactorAfter } from '@/domain/splits'

// #123: buys and sales of a split stock are counted in today's share count.
// Made-up tickers, quantities and amounts only.

const now = '2026-01-01T00:00:00.000Z'

const holding = (id: string, ticker: string, extra: Partial<Holding> = {}): Holding => ({
  id, accountId: 'a', name: ticker, ticker, exchange: 'US', category: 'stock', quantity: 20,
  purchasePrice: 50, currentPrice: 50, purchaseDate: '2026-01-02', createdAt: now, updatedAt: now, ...extra,
})
const account = (holdings: Holding[], closedHoldings: Holding[] = []): Account => ({
  id: 'a', name: 'Test Broker', type: 'brokerage', createdAt: now, lastUpdated: now, holdings, closedHoldings,
})
let n = 0
const row = (type: Transaction['type'], ticker: string, date: string, quantity: number, amountPLN: number): Transaction => ({
  id: `t${++n}`, externalId: `t${n}`, accountId: 'a', type, date, ticker, quantity, amountPLN,
  source: 'xtb_import', createdAt: now,
})
const cache = (splits: Record<string, StockSplit[]>): HistoricalPricesCache => ({
  histories: Object.entries(splits).map(([holdingId, s]) => ({ holdingId, prices: [], splits: s })),
  fetchedAt: now,
  expiresAt: now,
})

const TWO_FOR_ONE = { date: '2026-03-02', ratio: 2 }

describe('splitFactorAfter', () => {
  it('multiplies the splits after the day, and only those', () => {
    const splits = [TWO_FOR_ONE, { date: '2026-06-01', ratio: 3 }]
    expect(splitFactorAfter(splits, '2026-01-15')).toBe(6)
    expect(splitFactorAfter(splits, '2026-03-01')).toBe(6)
    expect(splitFactorAfter(splits, '2026-03-02')).toBe(3) // the split's own day is already in the new count
    expect(splitFactorAfter(splits, '2026-06-01')).toBe(1)
    expect(splitFactorAfter([], '2026-01-15')).toBe(1)
  })

  it('works for a reverse split', () => {
    expect(splitFactorAfter([{ date: '2026-03-02', ratio: 0.1 }], '2026-01-15')).toBeCloseTo(0.1)
  })
})

describe('splitAdjustedTransactions', () => {
  it('counts rows before the split in the new share count, leaving the amounts and later rows alone', () => {
    const txs = [
      row('buy', 'EXMP', '2026-01-02T10:00:00.000Z', 10, -1000),
      row('sell', 'EXMP', '2026-02-02T10:00:00.000Z', 4, 420),
      row('buy', 'EXMP', '2026-03-02T10:00:00.000Z', 6, -330), // on the split day: already new shares
    ]
    const adjusted = splitAdjustedTransactions([account([holding('h', 'EXMP')])], txs, cache({ h: [TWO_FOR_ONE] }))
    expect(adjusted.map((t) => t.quantity)).toEqual([20, 8, 6])
    expect(adjusted.map((t) => t.amountPLN)).toEqual([-1000, 420, -330])
    expect(txs.map((t) => t.quantity)).toEqual([10, 4, 6]) // not changed in place
  })

  it('leaves other stocks alone, and gives the same array back when nothing splits', () => {
    const txs = [row('buy', 'EXMP', '2026-01-02T10:00:00.000Z', 10, -1000), row('buy', 'OTHR', '2026-01-02T10:00:00.000Z', 3, -300)]
    const accounts = [account([holding('h', 'EXMP'), holding('o', 'OTHR')])]
    expect(splitAdjustedTransactions(accounts, txs, cache({ h: [TWO_FOR_ONE] })).map((t) => t.quantity)).toEqual([20, 3])
    expect(splitAdjustedTransactions(accounts, txs, cache({ h: [], o: [] }))).toBe(txs)
    expect(splitAdjustedTransactions(accounts, txs, null)).toBe(txs)
  })

  it('uses the splits of any lot of the position, each once', () => {
    const closed = holding('old', 'EXMP', { closedAt: '2026-02-01' })
    const open = holding('new', 'EXMP', { purchaseDate: '2026-02-15' })
    const txs = [row('buy', 'EXMP', '2026-01-02T10:00:00.000Z', 10, -1000)]
    const adjusted = splitAdjustedTransactions([account([open], [closed])], txs, cache({ old: [TWO_FOR_ONE], new: [TWO_FOR_ONE] }))
    expect(adjusted[0].quantity).toBe(20)
  })
})
