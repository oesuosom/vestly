import { describe, expect, it } from 'vitest'
import type { Account, HistoricalPricesCache, Holding, Transaction } from '@/types'
import { getRealizedPnL } from './calculations'
import { closedPositionResult, moveToClosed, planClose } from './closePosition'
import { checkHoldings, type HoldingsStatement } from './holdingsCheck'
import { planHoldingSync } from './holdingSync'
import { openPosition, walkPosition } from './position'
import { buildSplitBook, splitsOf, type SplitBook } from './splits'
import { computeCostBasisDiff, computeUnmatchedInstruments } from '@/importers/xtbPostProcessing'
import { makeAccount, makeHolding, makeTransaction, TEST_ACCOUNT_ID } from '@/test/builders'

// #124: the position walk counts rows before a split in today's share count.
// 10 made-up shares bought for 1,000 PLN on 2 Jan; a 2-for-1 split on 6 Jan,
// so 20 are held today. Made-up ticker, amounts and dates only.

const NOW = '2026-02-01T00:00:00.000Z'
const SPLIT = { date: '2026-01-06', ratio: 2 }
const BOOK: SplitBook = new Map([['EXMP', [SPLIT]]])

/** A trade in the made-up EXMP, from XTB. */
const row = (type: Transaction['type'], date: string, quantity: number, amountPLN: number): Transaction =>
  makeTransaction({ type, date, ticker: 'EXMP', exchange: 'US', instrument: 'Example', quantity, amountPLN, source: 'xtb_import' })
const BUY = row('buy', '2026-01-02T10:00:00.000Z', 10, -1000)
const SELL_ALL = row('sell', '2026-01-20T10:00:00.000Z', 20, 1100)

/** 20 EXMP held today: 10 bought at 100 on 2 Jan, doubled by the split. */
const holding = (extra: Partial<Holding> = {}): Holding => makeHolding({
  id: 'h', name: 'Example', ticker: 'EXMP', exchange: 'US', quantity: 20, purchasePrice: 50, currentPrice: 55, purchaseDate: '2026-01-02', ...extra,
})
const account = (holdings: Holding[] = [holding()], closedHoldings: Holding[] = []): Account => makeAccount({ holdings, closedHoldings })

describe('the position walk with a split', () => {
  it('counts a buy before the split in today’s share count, at the same cost', () => {
    expect(walkPosition([BUY], undefined, [SPLIT])).toMatchObject({ quantity: 20, costPLN: 1000, averageCostPLN: 50 })
    // Without it, as before #124: 10 at 100.
    expect(walkPosition([BUY])).toMatchObject({ quantity: 10, averageCostPLN: 100 })
  })

  it('selling all 20 for 1,100 PLN realizes 100 PLN and closes the position', () => {
    expect(walkPosition([BUY, SELL_ALL], undefined, [SPLIT])).toMatchObject({
      quantity: 0, realizedProfitPLN: 100, unexplainedQuantity: 0,
    })
    // Without it, as before #124: half the sale unexplained, a 450 PLN loss.
    expect(walkPosition([BUY, SELL_ALL]).realizedProfitPLN).toBe(-450)
  })

  it('leaves a row on or after the split as it is, and works for a reverse split', () => {
    const later = row('buy', '2026-01-06T10:00:00.000Z', 4, -212)
    expect(walkPosition([BUY, later], undefined, [SPLIT]).quantity).toBe(24)
    expect(walkPosition([BUY], undefined, [{ date: '2026-01-06', ratio: 0.1 }]).quantity).toBe(1)
  })

  it('openPosition: what an import turns into a holding is 20 at 50, opened on the buy’s day', () => {
    expect(openPosition([BUY], undefined, [SPLIT])).toEqual({ quantity: 20, averageCostPLN: 50, openedOn: '2026-01-02', inflows: [BUY] })
  })
})

describe('an XTB import with a split before it', () => {
  it('proposes the new holding at 20 shares and 50 PLN', () => {
    const { matched } = computeUnmatchedInstruments([BUY], [account([])], TEST_ACCOUNT_ID, BOOK)
    expect(matched).toMatchObject([{ ticker: 'EXMP', totalQuantity: 20, avgCostPLN: 50, earliestDate: '2026-01-02' }])
  })

  it('the holdings check matches XTB’s 20 shares', () => {
    const statement: HoldingsStatement = {
      asOf: '2026-01-20T12:00:00.000Z',
      holdings: [{
        key: 'EXMP', ticker: 'EXMP', name: 'Example', quantity: 20, category: 'stock',
        lots: [{ positionId: '1', quantity: 20, openPrice: 50, openDate: '2026-01-02T10:00:00.000Z' }],
      }],
    }
    const check = checkHoldings(statement, account(), [BUY], BOOK)
    expect(check.differences).toEqual([])
    expect(check.matching).toHaveLength(1)
    // Without it, as before #124: XTB holds 10 more.
    expect(checkHoldings(statement, account(), [BUY]).differences).toMatchObject([{ kind: 'broker_more', missing: 10 }])
  })

  it('a later import selling all 20 closes the holding, at 1,100 PLN proceeds', () => {
    const rows = planHoldingSync(account(), [BUY, SELL_ALL], [SELL_ALL], BOOK)
    expect(rows).toMatchObject([{ kind: 'close', proceedsPLN: 1100, sales: [SELL_ALL] }])
  })

  it('the purchase price worked out from the log stays at 50', () => {
    expect(computeCostBasisDiff([account([holding({ purchasePrice: 1 })])], [BUY], TEST_ACCOUNT_ID, BOOK)).toMatchObject([{ calculatedPricePLN: 50 }])
  })
})

describe('realized gains and Closed positions with a split', () => {
  it('the realized total on Overview is +100 PLN', () => {
    expect(getRealizedPnL([BUY, SELL_ALL], BOOK)).toBe(100)
  })

  it('a holding closed by its sale shows +100 PLN (10%)', () => {
    const closed = moveToClosed([account()], 'h', '2026-01-20', NOW)[0].closedHoldings![0]
    expect(closedPositionResult(closed, [BUY, SELL_ALL], BOOK)).toMatchObject({
      sale: SELL_ALL, result: { proceedsPLN: 1100, costPLN: 1000, profitPLN: 100 }, profitPercent: 10,
    })
  })

  it('Close position on a holding entered by hand saves its filled-in buy in the old share count', () => {
    // 20 at 50 entered by hand, bought before the split; no rows. Sold for 1,100.
    const plan = planClose(holding(), account(), [], { date: '2026-01-20', saleAmountPLN: 1100, feePLN: 0 }, NOW, [], BOOK)
    // 10 bought on 2 Jan for 1,000: the 20 held today, as an import would have recorded them.
    expect(plan.filledInBuy).toMatchObject({ date: '2026-01-02', quantity: 10, amountPLN: -1000, pricePerUnitPLN: 100 })
    expect(plan.sale).toMatchObject({ quantity: 20, amountPLN: 1100 })
    expect(plan.result).toMatchObject({ costPLN: 1000, profitPLN: 100 })
    // Walked again from the log, it still sells exactly what was held.
    expect(walkPosition(plan.transactions, undefined, [SPLIT])).toMatchObject({ quantity: 0, unexplainedQuantity: 0 })
  })

  it.each([
    ['imported', [BUY]],
    ['entered by hand', []],
  ])('Close position dated before the split saves the sale in the old share count (%s)', (_, log) => {
    // The 20 held today were 10 on 5 Jan, the day before the split. Sold for 1,100 less a 10 fee.
    const plan = planClose(holding(), account(), log, { date: '2026-01-05', saleAmountPLN: 1110, feePLN: 10 }, NOW, [], BOOK)
    expect(plan.sale).toMatchObject({ quantity: 10, amountPLN: 1100, pricePerUnitPLN: 110 })
    expect(plan.result).toMatchObject({ proceedsPLN: 1100, costPLN: 1000, profitPLN: 100 })
    expect(walkPosition([...log, ...plan.transactions], undefined, [SPLIT])).toMatchObject({ quantity: 0, unexplainedQuantity: 0 })
  })

  it('Close position on the split’s own day sells today’s share count', () => {
    const plan = planClose(holding(), account(), [BUY], { date: SPLIT.date, saleAmountPLN: 1100, feePLN: 0 }, NOW, [], BOOK)
    expect(plan.sale.quantity).toBe(20)
    expect(plan.result.profitPLN).toBe(100)
  })

  it('marking the rest as sold, after an upload’s sale, both before the split', () => {
    // 4 of the 10 sold on 3 Jan for 440, the other 6 on 5 Jan for 660.
    const part = row('sell', '2026-01-03T10:00:00.000Z', 4, 440)
    const plan = planClose(holding(), account(), [BUY, part], { date: '2026-01-05', saleAmountPLN: 660, feePLN: 0 }, NOW, [part], BOOK)
    expect(plan.sale.quantity).toBe(6)
    expect(plan.result).toMatchObject({ costPLN: 600, profitPLN: 60 })
  })
})

describe('buildSplitBook', () => {
  const cache = (holdingId: string, splits = [SPLIT]): HistoricalPricesCache => ({
    histories: [{ holdingId, prices: [], splits }], fetchedAt: NOW, expiresAt: NOW,
  })

  it('takes a stock’s splits from its cached history, for every lot of the position', () => {
    const book = buildSplitBook([account([holding()], [holding({ id: 'old', closedAt: '2026-01-01' })])], cache('h'), {})
    expect(splitsOf(book, 'EXMP')).toEqual([SPLIT])
  })

  it('joins the history’s and the looked-up splits, each once, oldest first', () => {
    const earlier = { date: '2025-06-02', ratio: 3 }
    const book = buildSplitBook([account()], cache('h'), {
      EXMP: { splits: [earlier, SPLIT], from: '2025-01-02', checkedAt: NOW },
      OTHR: { splits: [], from: '2025-01-02', checkedAt: NOW },
    })
    expect(splitsOf(book, 'EXMP')).toEqual([earlier, SPLIT])
    expect(book.has('OTHR')).toBe(false)
  })

  it('knows no splits for a position key it hasn’t got', () => {
    expect(splitsOf(buildSplitBook([], null, {}), 'EXMP')).toEqual([])
    expect(splitsOf(BOOK, undefined)).toEqual([])
  })
})
