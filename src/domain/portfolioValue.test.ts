import { describe, it, expect } from 'vitest'
import type { Account, Holding, HoldingPricePoint, Transaction } from '@/types'
import { makeAccount, makeHolding, makeTransaction } from '@/test/builders'
import { portfolioDayValue } from '@/domain/portfolioValue'

const TODAY = new Date('2026-06-01T12:00:00.000Z')

/** 10 shares bought 1 Jan for 100 each, sold 1 Mar; last price before the sale 159. */
const closed = makeHolding({
  id: 'closed', name: 'Closed Co', ticker: 'CLS', category: 'stock',
  quantity: 10, purchasePrice: 100, currentPrice: 159, purchaseDate: '2026-01-01', closedAt: '2026-03-01',
})
const cash = makeHolding({
  id: 'cash_acc', name: 'Cash', category: 'cash', quantity: 1,
  purchasePrice: 0, currentPrice: 0, purchaseDate: '2026-01-01', isSynthetic: true,
})
const account = makeAccount({ holdings: [cash], closedHoldings: [closed] })

const tx = (fields: Partial<Transaction>): Transaction => makeTransaction({ source: 'xtb_import', ...fields })
const log: Transaction[] = [
  tx({ id: 'dep', type: 'deposit', date: '2026-01-01', amountPLN: 1000 }),
  tx({ id: 'buy', type: 'buy', date: '2026-01-01', amountPLN: -1000, quantity: 10, ticker: 'CLS' }),
  tx({ id: 'sell', type: 'sell', date: '2026-03-01', amountPLN: 1500, quantity: 10, ticker: 'CLS', source: 'manual', affectsCash: true }),
]

/** The day's value, or undefined when no holdings were active on it. */
const valueAt = (...args: Parameters<typeof portfolioDayValue>) => {
  const day = portfolioDayValue(...args)
  return day.kind === 'value' ? day.value : undefined
}

describe('portfolioDayValue — closed holdings', () => {
  it('counts a closed holding before its close date, interpolated up to the close date', () => {
    // 31 of the 59 days from 1 Jan to 1 Mar: 100 + (159 − 100) × 31/59 = 131 per share → 1 310.
    // Cash that day: 1 000 deposit − 1 000 buy = 0, so it adds nothing.
    expect(valueAt('2026-02-01', [account], log, null, TODAY)).toBeCloseTo(1310, 9)
  })

  it('uses its cached prices when there are some', () => {
    const prices: HoldingPricePoint[] = [{ date: '2026-01-30', pricePLN: 140 }]
    const histories = new Map([['closed', prices]])
    expect(valueAt('2026-02-01', [account], log, histories, TODAY)).toBe(1400)
  })

  it('stops counting it on the close date, when the proceeds reach Cash', () => {
    // Holding gone; Cash = 1 000 − 1 000 + 1 500 = 1 500.
    expect(valueAt('2026-03-01', [account], log, null, TODAY)).toBe(1500)
  })

  it('interpolates a closed crypto holding too: both ends are known', () => {
    const coin = { ...closed, id: 'coin', ticker: 'BTC', category: 'crypto' as const }
    const crypto: Account = { ...account, type: 'crypto', holdings: [], closedHoldings: [coin] }
    const cryptoLog = log.filter((t) => t.type !== 'deposit').map((t) => ({ ...t, ticker: 'BTC' }))
    expect(valueAt('2026-02-01', [crypto], cryptoLog, null, TODAY)).toBeCloseTo(1310, 9)
  })
})

describe('portfolioDayValue — skip', () => {
  it('leaves skipped holdings out, and keeps the rest', () => {
    const open: Holding = { ...closed, id: 'open', closedAt: undefined, currentPrice: 200 }
    const withOpen: Account = { ...account, holdings: [open], closedHoldings: [] }
    const without = valueAt('2026-02-01', [withOpen], [], null, TODAY, new Set(['open']))
    expect(without).toBeUndefined()
    expect(valueAt('2026-02-01', [withOpen], [], null, TODAY)).toBeGreaterThan(0)
  })
})

describe('portfolioDayValue — crypto before its price history starts', () => {
  // A 1 000 PLN stock with market prices and 1 BTC bought for 1 000 PLN, whose price history starts on 2 Jun.
  const stock = makeHolding({
    id: 'stock', name: 'Demo Stock', ticker: 'DEMO', exchange: 'PL', category: 'stock', quantity: 10,
    purchasePrice: 100, currentPrice: 100, purchaseDate: '2026-01-01',
  })
  const btc = makeHolding({
    id: 'btc', name: 'Bitcoin', ticker: 'BTC', category: 'crypto', quantity: 1,
    purchasePrice: 1000, currentPrice: 1000, purchaseDate: '2026-01-01',
  })
  const both: Account = { ...account, holdings: [stock, btc], closedHoldings: [] }
  const histories = new Map([
    ['stock', [{ date: '2026-01-01', pricePLN: 100 }]],
    ['btc', [{ date: '2026-06-02', pricePLN: 1000 }]],
  ])
  const later = new Date('2026-07-01T12:00:00.000Z')

  it('estimates the coin on 1 Jun rather than leaving it out; 2 Jun is priced', () => {
    expect(valueAt('2026-06-01', [both], [], histories, later)).toBe(2000)
    expect(portfolioDayValue('2026-06-01', [both], [], histories, later))
      .toEqual({ kind: 'value', value: 2000, estimated: true, pricedFrom: '2026-06-02' })
    expect(portfolioDayValue('2026-06-02', [both], [], histories, later))
      .toEqual({ kind: 'value', value: 2000, estimated: false })
  })

  it('draws a straight line from the purchase price to the first known price', () => {
    const cheap: Account = { ...both, holdings: [{ ...btc, purchasePrice: 400 }] }
    // 1 Jan → 2 Jun is 152 days; 1 Apr is day 90: 400 + 600 × 90/152.
    expect(valueAt('2026-04-01', [cheap], [], histories, later)).toBeCloseTo(400 + (600 * 90) / 152, 9)
  })

  it('still counts the rest when the coin is skipped', () => {
    expect(portfolioDayValue('2026-06-01', [both], [], histories, later, new Set(['btc'])))
      .toEqual({ kind: 'value', value: 1000, estimated: false })
  })

  it('marks a stock without cached prices as estimated', () => {
    const stockOnly: Account = { ...account, holdings: [stock], closedHoldings: [] }
    expect(portfolioDayValue('2026-06-01', [stockOnly], [], new Map(), later))
      .toEqual({ kind: 'value', value: 1000, estimated: true })
  })

  it('tells an empty day apart', () => {
    expect(portfolioDayValue('2025-12-01', [both], [], histories, later)).toEqual({ kind: 'empty' })
  })
})

describe('portfolioDayValue — a stock whose price history starts after the purchase', () => {
  // 10 shares bought 1 Jan at 100; prices start on 11 Apr (day 100) at 200, and today it's at 110.
  const stock = makeHolding({
    id: 'stock', name: 'Demo Stock', ticker: 'DEMO', exchange: 'PL', category: 'stock', quantity: 10,
    purchasePrice: 100, currentPrice: 110, purchaseDate: '2026-01-01',
  })
  const histories = new Map([['stock', [{ date: '2026-04-11', pricePLN: 200 }]]])

  it('draws the line to the first known price, so nothing jumps where prices start', () => {
    const open: Account = { ...account, holdings: [stock], closedHoldings: [] }
    // Up 1 PLN a share each day: 199 the day before prices start, 150 halfway.
    expect(portfolioDayValue('2026-04-10', [open], [], histories, TODAY))
      .toEqual({ kind: 'value', value: 1990, estimated: true, pricedFrom: '2026-04-11' })
    expect(valueAt('2026-04-11', [open], [], histories, TODAY)).toBe(2000)
    expect(valueAt('2026-02-20', [open], [], histories, TODAY)).toBe(1500)
  })

  it('does the same for one sold since', () => {
    const sold: Account = { ...account, holdings: [], closedHoldings: [{ ...stock, closedAt: '2026-05-01' }] }
    expect(valueAt('2026-04-10', [sold], [], histories, TODAY)).toBe(1990)
  })

  it('goes to the close date when prices start only after the sale', () => {
    const sold: Account = { ...account, holdings: [], closedHoldings: [{ ...stock, closedAt: '2026-04-01' }] }
    // 45 of the 90 days to 1 Apr, from 100 to the last price before the sale, 110.
    expect(valueAt('2026-02-15', [sold], [], histories, TODAY)).toBe(1050)
  })
})

describe('portfolioDayValue — a crypto holding with no series yet', () => {
  it('is left out while its history loads, as before', () => {
    const coin = makeHolding({
      id: 'coin', name: 'Bitcoin', ticker: 'BTC', category: 'crypto', quantity: 1,
      purchasePrice: 1000, currentPrice: 1000, purchaseDate: '2026-01-01',
    })
    const stock: Holding = { ...coin, id: 'stock', name: 'Demo Stock', ticker: undefined, category: 'stock' }
    const both: Account = { ...account, holdings: [stock, coin], closedHoldings: [] }
    expect(valueAt('2026-02-01', [both], [], new Map(), TODAY)).toBe(1000)
    expect(valueAt('2026-02-01', [both], [], new Map([['coin', []]]), TODAY)).toBe(1000)
    expect(valueAt('2026-02-01', [both], [], null, TODAY)).toBe(1000)
  })
})
