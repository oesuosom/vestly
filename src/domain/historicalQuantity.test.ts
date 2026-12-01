import { describe, it, expect } from 'vitest'
import type { Account, Holding, Transaction } from '@/types'
import { accountQuantitiesAtDate, quantityAtDate } from '@/domain/historicalQuantity'

const NOW = '2026-01-01T00:00:00.000Z'
const DATE = '2026-06-01'

function holding(fields: Partial<Holding> & Pick<Holding, 'id' | 'name'>): Holding {
  return {
    accountId: 'acc', category: 'stock', quantity: 999, purchasePrice: 100, currentPrice: 100,
    purchaseDate: '2026-01-01', createdAt: NOW, updatedAt: NOW, ...fields,
  }
}

function buy(id: string, quantity: number, fields: Partial<Transaction> = {}): Transaction {
  return {
    id, externalId: id, accountId: 'acc', type: 'buy', date: '2026-02-01', amountPLN: -quantity * 100, quantity,
    source: 'manual', createdAt: NOW, ...fields,
  }
}

describe('quantityAtDate — name matching', () => {
  const log = [
    buy('a', 10, { instrument: 'Apple' }),
    buy('b', 50, { instrument: 'Apple Hospitality REIT' }),
  ]

  it('does not count another instrument whose name contains the holding name', () => {
    expect(quantityAtDate(holding({ id: 'h', name: 'Apple' }), 'acc', log, DATE)).toBe(10)
  })

  it('does not count another instrument whose name is contained in the holding name', () => {
    expect(quantityAtDate(holding({ id: 'h', name: 'Apple Hospitality REIT' }), 'acc', log, DATE)).toBe(50)
  })

  it('matches the same name with different case and extra spaces', () => {
    const messy = [
      buy('a', 10, { instrument: '  apple   hospitality reit ' }),
      buy('b', 5, { instrument: 'APPLE HOSPITALITY\tREIT' }),
    ]
    expect(quantityAtDate(holding({ id: 'h', name: 'Apple Hospitality REIT' }), 'acc', messy, DATE)).toBe(15)
  })

  it('falls back to the recorded quantity when no transaction has the same name', () => {
    const other = [buy('b', 50, { instrument: 'Apple Hospitality REIT' })]
    expect(quantityAtDate(holding({ id: 'h', name: 'Apple' }), 'acc', other, DATE)).toBe(999)
  })
})

describe('quantityAtDate — ticker and bond matching', () => {
  it('matches by ticker, ignoring case and the instrument name', () => {
    const log = [
      buy('a', 4, { ticker: 'acme', instrument: 'Something Else' }),
      buy('b', 7, { ticker: 'OTHER', instrument: 'Acme' }),
    ]
    expect(quantityAtDate(holding({ id: 'h', name: 'Acme', ticker: 'ACME' }), 'acc', log, DATE)).toBe(4)
  })

  it('counts only a bond lot’s own rows by relatedHoldingId', () => {
    const lot1 = holding({ id: 'lot1', name: 'Bond Series X', category: 'bond' })
    const lot2 = holding({ id: 'lot2', name: 'Bond Series X', category: 'bond' })
    const log = [
      buy('a', 3, { instrument: 'Bond Series X', source: 'bond_holding', relatedHoldingId: 'lot1' }),
      buy('b', 8, { instrument: 'Bond Series X', source: 'bond_holding', relatedHoldingId: 'lot2' }),
    ]
    expect(quantityAtDate(lot1, 'acc', log, DATE)).toBe(3)
    expect(quantityAtDate(lot2, 'acc', log, DATE)).toBe(8)
  })

  it('ignores other accounts and later dates', () => {
    const log = [
      buy('a', 2, { instrument: 'Apple' }),
      buy('b', 6, { instrument: 'Apple', accountId: 'other' }),
      buy('c', 9, { instrument: 'Apple', date: '2026-07-01' }),
    ]
    expect(quantityAtDate(holding({ id: 'h', name: 'Apple' }), 'acc', log, DATE)).toBe(2)
  })
})

describe('accountQuantitiesAtDate — lots of the same ticker share its rows', () => {
  const lot = (id: string, quantity: number, purchaseDate: string, extra: Partial<Holding> = {}) =>
    holding({ id, name: 'Demo Stock', ticker: 'DEMO', quantity, purchaseDate, ...extra })
  const account = (holdings: Holding[], closedHoldings?: Holding[]): Account => ({
    id: 'acc', name: 'Demo', type: 'brokerage', createdAt: NOW, lastUpdated: NOW, holdings,
    ...(closedHoldings && { closedHoldings }),
  })
  // Made-up trades: 10 units in January, 5 more in March.
  const log = [
    buy('b1', 10, { ticker: 'DEMO', date: '2026-01-10' }),
    buy('b2', 5, { ticker: 'DEMO', date: '2026-03-10' }),
  ]

  it('splits the rows between two lots by their recorded quantities, counting them once', () => {
    const acc = account([lot('a', 10, '2026-01-10'), lot('b', 5, '2026-01-10')])
    const june = accountQuantitiesAtDate(acc, log, '2026-06-01')
    expect(june.get('a')).toBe(10)
    expect(june.get('b')).toBe(5)
    // Before the second buy both lots exist: the 10 units held are split 2:1.
    const feb = accountQuantitiesAtDate(acc, log, '2026-02-01')
    expect(feb.get('a')! + feb.get('b')!).toBeCloseTo(10)
    expect(feb.get('a')! / feb.get('b')!).toBeCloseTo(2)
  })

  it('gives a lot added after the first trades nothing before its purchase date', () => {
    const acc = account([lot('a', 10, '2026-01-10'), lot('b', 5, '2026-03-10')])
    const feb = accountQuantitiesAtDate(acc, log, '2026-02-01')
    expect(feb.get('a')).toBe(10)
    expect(feb.get('b')).toBe(0)
    const april = accountQuantitiesAtDate(acc, log, '2026-04-01')
    expect(april.get('a')).toBe(10)
    expect(april.get('b')).toBe(5)
  })

  it('leaves one lot per ticker as quantityAtDate has it', () => {
    const single = lot('a', 10, '2026-01-10')
    for (const date of ['2026-01-01', '2026-02-01', '2026-06-01']) {
      expect(accountQuantitiesAtDate(account([single]), log, date).get('a')).toBe(quantityAtDate(single, 'acc', log, date))
    }
  })

  it('keeps each lot’s own quantity when there are no rows behind them', () => {
    const q = accountQuantitiesAtDate(account([lot('a', 10, '2026-01-10'), lot('b', 5, '2026-01-10')]), [], '2026-06-01')
    expect(q.get('a')).toBe(10)
    expect(q.get('b')).toBe(5)
  })

  it('keeps bond lots of one series on their own rows', () => {
    const bond = (id: string) => holding({ id, name: 'Bond Series X', category: 'bond', purchaseDate: '2026-01-01' })
    const bonds = [
      buy('x', 3, { instrument: 'Bond Series X', source: 'bond_holding', relatedHoldingId: 'lot1' }),
      buy('y', 8, { instrument: 'Bond Series X', source: 'bond_holding', relatedHoldingId: 'lot2' }),
    ]
    const q = accountQuantitiesAtDate(account([bond('lot1'), bond('lot2')]), bonds, DATE)
    expect(q.get('lot1')).toBe(3)
    expect(q.get('lot2')).toBe(8)
  })

  it('gives a closed lot nothing from its close date on', () => {
    const closed = lot('old', 10, '2026-01-10', { closedAt: '2026-03-01' })
    const open = lot('new', 5, '2026-01-10')
    const acc = account([open], [closed])
    const feb = accountQuantitiesAtDate(acc, log, '2026-02-01')
    expect(feb.get('old')! + feb.get('new')!).toBeCloseTo(10)
    const april = accountQuantitiesAtDate(acc, log, '2026-04-01')
    expect(april.get('old')).toBe(0)
    expect(april.get('new')).toBe(15)
  })
})
