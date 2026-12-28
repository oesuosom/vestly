import { describe, it, expect } from 'vitest'
import type { Account, Holding, Transaction } from '@/types'
import { accountQuantitiesAtDate } from '@/domain/historicalQuantity'
import { makeAccount, makeBuy, makeHolding, makeSell, makeTransaction } from '@/test/builders'

const DATE = '2026-06-01'

/** The holding records 999, so a result of 999 means no transaction was counted. */
const holding = (fields: Partial<Holding>): Holding => makeHolding({ quantity: 999, purchaseDate: '2026-01-01', ...fields })

const buy = (id: string, quantity: number, fields: Partial<Transaction> = {}): Transaction =>
  makeBuy({ id, quantity, amountPLN: -quantity * 100, date: '2026-02-01', ...fields })

/** What the account's only holding holds on DATE. */
const quantityOf = (h: Holding, log: Transaction[]) =>
  accountQuantitiesAtDate(makeAccount({ holdings: [h] }), log, DATE).get(h.id)

describe('accountQuantitiesAtDate — name matching', () => {
  const log = [
    buy('a', 10, { instrument: 'Apple' }),
    buy('b', 50, { instrument: 'Apple Hospitality REIT' }),
  ]

  it('does not count another instrument whose name contains the holding name', () => {
    expect(quantityOf(holding({ id: 'h', name: 'Apple' }), log)).toBe(10)
  })

  it('does not count another instrument whose name is contained in the holding name', () => {
    expect(quantityOf(holding({ id: 'h', name: 'Apple Hospitality REIT' }), log)).toBe(50)
  })

  it('matches the same name with different case and extra spaces', () => {
    const messy = [
      buy('a', 10, { instrument: '  apple   hospitality reit ' }),
      buy('b', 5, { instrument: 'APPLE HOSPITALITY\tREIT' }),
    ]
    expect(quantityOf(holding({ id: 'h', name: 'Apple Hospitality REIT' }), messy)).toBe(15)
  })

  it('falls back to the recorded quantity when no transaction has the same name', () => {
    const other = [buy('b', 50, { instrument: 'Apple Hospitality REIT' })]
    expect(quantityOf(holding({ id: 'h', name: 'Apple' }), other)).toBe(999)
  })
})

describe('accountQuantitiesAtDate — ticker matching', () => {
  it('matches by ticker, ignoring case and the instrument name', () => {
    const log = [
      buy('a', 4, { ticker: 'acme', instrument: 'Something Else' }),
      buy('b', 7, { ticker: 'OTHER', instrument: 'Acme' }),
    ]
    expect(quantityOf(holding({ id: 'h', name: 'Acme', ticker: 'ACME' }), log)).toBe(4)
  })

  it('ignores other accounts and later dates', () => {
    const log = [
      buy('a', 2, { instrument: 'Apple' }),
      buy('b', 6, { instrument: 'Apple', accountId: 'other' }),
      buy('c', 9, { instrument: 'Apple', date: '2026-07-01' }),
    ]
    expect(quantityOf(holding({ id: 'h', name: 'Apple' }), log)).toBe(2)
  })
})

describe('accountQuantitiesAtDate — dividends', () => {
  const dividend = makeTransaction({ type: 'dividend', ticker: 'ACME', quantity: undefined, amountPLN: 50, date: '2026-03-01' })

  it('a holding with dividends but no recorded buy keeps its recorded quantity', () => {
    expect(quantityOf(holding({ ticker: 'ACME' }), [dividend])).toBe(999)
  })

  it('so do several lots', () => {
    const lots = [holding({ id: 'a', ticker: 'ACME', quantity: 3 }), holding({ id: 'b', ticker: 'ACME', quantity: 4 })]
    expect(accountQuantitiesAtDate(makeAccount({ holdings: lots }), [dividend], DATE)).toEqual(new Map([['a', 3], ['b', 4]]))
  })

  it('a dividend after everything was sold brings nothing back', () => {
    const log = [
      buy('a', 10, { ticker: 'ACME' }),
      makeSell({ ticker: 'ACME', quantity: 10, date: '2026-02-20' }),
      dividend,
    ]
    expect(quantityOf(holding({ ticker: 'ACME' }), log)).toBe(0)
  })
})

describe('accountQuantitiesAtDate — lots of the same ticker share its rows', () => {
  const lot = (id: string, quantity: number, purchaseDate: string, extra: Partial<Holding> = {}) =>
    holding({ id, name: 'Demo Stock', ticker: 'DEMO', quantity, purchaseDate, ...extra })
  const account = (holdings: Holding[], closedHoldings?: Holding[]): Account =>
    makeAccount({ holdings, ...(closedHoldings && { closedHoldings }) })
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

describe('accountQuantitiesAtDate — holdings with the same name and no ticker', () => {
  const fund = (id: string, quantity: number, purchaseDate: string, extra: Partial<Holding> = {}) =>
    holding({ id, name: 'Example Fund', ticker: undefined, quantity, purchaseDate, ...extra })
  /** What Close position adds for a holding with no buy in the log. */
  const closed = (id: string, quantity: number, bought: string, sold: string) => ({
    lot: fund(id, quantity, bought, { closedAt: sold }),
    rows: [
      buy(`buy-${id}`, quantity, { instrument: 'Example Fund', date: bought, relatedHoldingId: id }),
      makeSell({ id: `sell-${id}`, instrument: 'Example Fund', quantity, date: sold, relatedHoldingId: id }),
    ],
  })

  it('closing one leaves the other as it was', () => {
    const { lot, rows } = closed('a', 7, '2026-01-10', '2026-03-10')
    const acc = makeAccount({ holdings: [fund('b', 10, '2026-01-10')], closedHoldings: [lot] })
    expect(accountQuantitiesAtDate(acc, rows, '2026-03-09')).toEqual(new Map([['b', 10], ['a', 7]]))
    expect(accountQuantitiesAtDate(acc, rows, '2026-04-01').get('b')).toBe(10)
  })

  it('one added again after it was closed has its own quantity', () => {
    const { lot, rows } = closed('a', 10, '2026-01-10', '2026-03-10')
    const acc = makeAccount({ holdings: [fund('b', 4, '2026-05-01')], closedHoldings: [lot] })
    expect(accountQuantitiesAtDate(acc, rows, DATE).get('b')).toBe(4)
  })

  it('a trade that isn’t linked to a holding still counts by name', () => {
    const log = [buy('x', 3, { instrument: 'Example Fund' })]
    expect(quantityOf(fund('a', 999, '2026-01-10'), log)).toBe(3)
  })
})
