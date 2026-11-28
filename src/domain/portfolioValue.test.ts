import { describe, it, expect } from 'vitest'
import type { Account, Holding, HoldingPricePoint, Transaction } from '@/types'
import { computePortfolioAt, portfolioDayValue } from '@/domain/portfolioValue'

const NOW = '2026-01-01T00:00:00.000Z'
const TODAY = new Date('2026-06-01T12:00:00.000Z')

/** 10 shares bought 1 Jan for 100 each, sold 1 Mar; last price before the sale 159. */
const closed: Holding = {
  id: 'closed', accountId: 'acc', name: 'Closed Co', ticker: 'CLS', category: 'stock',
  quantity: 10, purchasePrice: 100, currentPrice: 159, purchaseDate: '2026-01-01', closedAt: '2026-03-01',
  createdAt: NOW, updatedAt: NOW,
}
const cash: Holding = {
  id: 'cash_acc', accountId: 'acc', name: 'Cash', category: 'cash', quantity: 1,
  purchasePrice: 0, currentPrice: 0, purchaseDate: '2026-01-01', isSynthetic: true, createdAt: NOW, updatedAt: NOW,
}
const account: Account = {
  id: 'acc', name: 'XTB', type: 'brokerage', createdAt: NOW, lastUpdated: NOW, holdings: [cash], closedHoldings: [closed],
}

function tx(fields: Partial<Transaction> & Pick<Transaction, 'id' | 'type' | 'date' | 'amountPLN'>): Transaction {
  return { accountId: 'acc', externalId: fields.id, source: 'xtb_import', createdAt: NOW, ...fields }
}
const log: Transaction[] = [
  tx({ id: 'dep', type: 'deposit', date: '2026-01-01', amountPLN: 1000 }),
  tx({ id: 'buy', type: 'buy', date: '2026-01-01', amountPLN: -1000, quantity: 10, ticker: 'CLS' }),
  tx({ id: 'sell', type: 'sell', date: '2026-03-01', amountPLN: 1500, quantity: 10, ticker: 'CLS', source: 'manual', affectsCash: true }),
]

describe('computePortfolioAt — closed holdings', () => {
  it('counts a closed holding before its close date, interpolated up to the close date', () => {
    // 31 of the 59 days from 1 Jan to 1 Mar: 100 + (159 − 100) × 31/59 = 131 per share → 1 310.
    // Cash that day: 1 000 deposit − 1 000 buy = 0, so it adds nothing.
    expect(computePortfolioAt('2026-02-01', [account], log, null, TODAY)).toBeCloseTo(1310, 9)
  })

  it('uses its cached prices when there are some', () => {
    const prices: HoldingPricePoint[] = [{ date: '2026-01-30', pricePLN: 140 }]
    const histories = new Map([['closed', prices]])
    expect(computePortfolioAt('2026-02-01', [account], log, histories, TODAY)).toBe(1400)
  })

  it('stops counting it on the close date, when the proceeds reach Cash', () => {
    // Holding gone; Cash = 1 000 − 1 000 + 1 500 = 1 500.
    expect(computePortfolioAt('2026-03-01', [account], log, null, TODAY)).toBe(1500)
  })

  it('interpolates a closed crypto holding too: both ends are known', () => {
    const coin = { ...closed, id: 'coin', ticker: 'BTC', category: 'crypto' as const }
    const crypto: Account = { ...account, type: 'crypto', holdings: [], closedHoldings: [coin] }
    const cryptoLog = log.filter((t) => t.type !== 'deposit').map((t) => ({ ...t, ticker: 'BTC' }))
    expect(computePortfolioAt('2026-02-01', [crypto], cryptoLog, null, TODAY)).toBeCloseTo(1310, 9)
  })
})

describe('computePortfolioAt — skip', () => {
  it('leaves skipped holdings out, and keeps the rest', () => {
    const open: Holding = { ...closed, id: 'open', closedAt: undefined, currentPrice: 200 }
    const withOpen: Account = { ...account, holdings: [open], closedHoldings: [] }
    const without = computePortfolioAt('2026-02-01', [withOpen], [], null, TODAY, new Set(['open']))
    expect(without).toBeUndefined()
    expect(computePortfolioAt('2026-02-01', [withOpen], [], null, TODAY)).toBeGreaterThan(0)
  })
})

describe('computePortfolioAt — an open holding without a price', () => {
  // A 1 000 PLN stock and 1 BTC (1 000 PLN) whose price history starts on 2 Jun.
  const stock: Holding = {
    id: 'stock', accountId: 'acc', name: 'Demo Stock', category: 'stock', quantity: 10,
    purchasePrice: 100, currentPrice: 100, purchaseDate: '2026-01-01', createdAt: NOW, updatedAt: NOW,
  }
  const btc: Holding = {
    id: 'btc', accountId: 'acc', name: 'Bitcoin', ticker: 'BTC', category: 'crypto', quantity: 1,
    purchasePrice: 1000, currentPrice: 1000, purchaseDate: '2026-01-01', createdAt: NOW, updatedAt: NOW,
  }
  const both: Account = { ...account, holdings: [stock, btc], closedHoldings: [] }
  const histories = new Map([['btc', [{ date: '2026-06-02', pricePLN: 1000 }]]])
  const later = new Date('2026-07-01T12:00:00.000Z')

  it('has no value on a day the crypto holding has no price, not the stock alone', () => {
    expect(computePortfolioAt('2026-06-01', [both], [], histories, later)).toBeUndefined()
    expect(portfolioDayValue('2026-06-01', [both], [], histories, later)).toEqual({ kind: 'unpriced' })
    expect(computePortfolioAt('2026-06-02', [both], [], histories, later)).toBe(2000)
  })

  it('still counts the rest when the unpriced holding is skipped', () => {
    expect(computePortfolioAt('2026-06-01', [both], [], histories, later, new Set(['btc']))).toBe(1000)
  })

  it('still interpolates a stock without cached prices', () => {
    const stockOnly: Account = { ...account, holdings: [stock], closedHoldings: [] }
    expect(computePortfolioAt('2026-06-01', [stockOnly], [], new Map(), later)).toBe(1000)
  })

  it('tells an empty day from an unpriced one', () => {
    expect(portfolioDayValue('2025-12-01', [both], [], histories, later)).toEqual({ kind: 'empty' })
  })
})

describe('computePortfolioAt — a crypto holding with no series yet', () => {
  it('is left out while its history loads, as before', () => {
    const coin: Holding = {
      id: 'coin', accountId: 'acc', name: 'Bitcoin', ticker: 'BTC', category: 'crypto', quantity: 1,
      purchasePrice: 1000, currentPrice: 1000, purchaseDate: '2026-01-01', createdAt: NOW, updatedAt: NOW,
    }
    const stock: Holding = { ...coin, id: 'stock', name: 'Demo Stock', ticker: undefined, category: 'stock' }
    const both: Account = { ...account, holdings: [stock, coin], closedHoldings: [] }
    expect(computePortfolioAt('2026-02-01', [both], [], new Map(), TODAY)).toBe(1000)
    expect(computePortfolioAt('2026-02-01', [both], [], new Map([['coin', []]]), TODAY)).toBe(1000)
    expect(computePortfolioAt('2026-02-01', [both], [], null, TODAY)).toBe(1000)
  })
})
