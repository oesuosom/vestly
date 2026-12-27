import { describe, expect, it } from 'vitest'
import type { Account, Transaction } from '@/types'
import { checkHoldings, type HoldingsStatement } from '@/domain/holdingsCheck'
import { walkPosition } from '@/domain/position'
import type { SplitBook } from '@/domain/splits'
import { applyHoldingsCheck } from './holdingsCheckApply'

// #124: XTB's lots are in today's share count. A missing lot opened before a
// split is saved in that day's count, as an import would have recorded it, so
// the walk counts it once. Made-up instrument, amounts and dates only.

const NOW = '2026-02-01T00:00:00.000Z'
const SPLIT = { date: '2026-01-06', ratio: 2 }
const BOOK: SplitBook = new Map([['EXMP', [SPLIT]]])
const account: Account = { id: 'a', name: 'Test Broker', type: 'brokerage', createdAt: NOW, lastUpdated: NOW, holdings: [] }
const BUY: Transaction = {
  id: 'b', externalId: 'b', accountId: 'a', type: 'buy', date: '2026-01-02T10:00:00.000Z', ticker: 'EXMP', exchange: 'US',
  instrument: 'Example', quantity: 10, amountPLN: -1000, source: 'xtb_import', createdAt: NOW,
}
// 20 for the buy above (10 before the split), and 10 more bought on 3 Jan that the log misses.
const statement: HoldingsStatement = {
  asOf: '2026-01-20T12:00:00.000Z',
  holdings: [{
    key: 'EXMP', ticker: 'EXMP', exchange: 'US', name: 'Example', quantity: 30, category: 'stock', currency: 'PLN',
    lots: [
      { positionId: '1', quantity: 20, openPrice: 50, openDate: '2026-01-02T10:00:00.000Z' },
      { positionId: '2', quantity: 10, openPrice: 50, openDate: '2026-01-03T10:00:00.000Z' },
    ],
  }],
}

describe('applying the holdings check with a split', () => {
  it('adds the missing lot in its own day’s share count, and the holding at 30 shares and 50 PLN', async () => {
    const check = checkHoldings(statement, account, [BUY], BOOK)
    expect(check.differences).toMatchObject([{ kind: 'broker_more', missing: 10 }])

    const applied = await applyHoldingsCheck({
      check, checked: new Set(['EXMP']), current: () => ({ accounts: [account], transactions: [BUY] }), accountId: 'a', rates: null, now: NOW, splits: BOOK,
    })
    const added = applied.transactions.filter((t) => t.id !== 'b')
    expect(added).toMatchObject([{ type: 'buy', date: '2026-01-03T10:00:00.000Z', quantity: 5, amountPLN: -500, pricePerUnitPLN: 100 }])
    expect(applied.accounts[0].holdings).toMatchObject([{ ticker: 'EXMP', quantity: 30, purchasePrice: 50 }])
    expect(walkPosition(applied.transactions, undefined, [SPLIT]).quantity).toBe(30)
  })
})
