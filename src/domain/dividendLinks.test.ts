import { describe, expect, it } from 'vitest'
import type { Holding, Transaction } from '@/types'
import { getAccountReturn } from '@/domain/calculations'
import { resolveDividendLinks } from '@/domain/transactions'
import { makeAccount, makeBuy, makeHolding, makeSell, makeTransaction } from '@/test/builders'

const lot = (id: string, purchaseDate: string, fields: Partial<Holding> = {}) =>
  makeHolding({ id, ticker: 'EXMP', purchaseDate, ...fields })

const dividend = (id: string, date: string, fields: Partial<Transaction> = {}) =>
  makeTransaction({ id, type: 'dividend', amountPLN: 500, date: `${date}T10:00:00.000Z`, relatedTicker: 'EXMP', ...fields })

/** Which holding each dividend or tax ends up linked to. */
const linksOf = (log: Transaction[], holdings: Holding[], closedHoldings?: Holding[]) =>
  Object.fromEntries(resolveDividendLinks(log, [makeAccount({ holdings, closedHoldings })])
    .filter((t) => t.relatedTicker)
    .map((t) => [t.id, t.relatedHoldingId]))

describe('resolveDividendLinks — a stock sold and bought again', () => {
  const sold = lot('sold', '2025-01-10', { closedAt: '2025-06-10' })
  const again = lot('again', '2025-09-01', { quantity: 1, purchasePrice: 200, currentPrice: 200 })

  it('leaves each dividend with the holding that earned it', () => {
    const log = [
      dividend('before', '2025-03-01'),
      dividend('tax', '2025-03-01', { type: 'withholding_tax', amountPLN: -75 }),
      dividend('paid after the sale', '2025-06-20'),
      dividend('on the day bought again', '2025-09-01'),
      dividend('after', '2025-12-01'),
    ]
    expect(linksOf(log, [again], [sold])).toEqual({
      before: 'sold', tax: 'sold', 'paid after the sale': 'sold', 'on the day bought again': 'sold', after: 'again',
    })
  })

  it('puts right a link saved before, so the new holding starts from no return', () => {
    const account = makeAccount({ holdings: [again], closedHoldings: [sold] })
    const log = [dividend('before', '2025-03-01', { relatedHoldingId: 'again' })]
    expect(getAccountReturn(account, resolveDividendLinks(log, [account]))).toEqual({ totalPLN: 0, totalPercent: 0 })
  })

  it('takes the old one off the new holding when only the log shows the sale', () => {
    const log = [
      makeBuy({ ticker: 'EXMP', quantity: 10, date: '2025-01-10' }),
      makeSell({ ticker: 'EXMP', quantity: 10, date: '2025-06-10' }),
      makeBuy({ ticker: 'EXMP', quantity: 1, date: '2025-09-01' }),
      dividend('before', '2025-03-01', { relatedHoldingId: 'again' }),
      dividend('after', '2025-12-01'),
    ]
    expect(linksOf(log, [again])).toEqual({ before: undefined, after: 'again' })
  })

  it('picks the right one of two sold rounds', () => {
    const second = lot('second', '2025-07-01', { closedAt: '2025-08-01' })
    const log = [dividend('first', '2025-03-01'), dividend('second', '2025-07-15')]
    expect(linksOf(log, [again], [sold, second])).toEqual({ first: 'sold', second: 'second' })
  })
})

describe('resolveDividendLinks — a stock never sold', () => {
  it('links by ticker even when the holding’s purchase date is later, as when a file had no dates', () => {
    const log = [makeBuy({ ticker: 'EXMP', quantity: 10, date: '2025-01-10' }), dividend('d', '2025-03-01')]
    expect(linksOf(log, [lot('h', '2026-12-27')])).toEqual({ d: 'h' })
  })

  it('follows a corrected ticker', () => {
    expect(linksOf([dividend('d', '2025-03-01', { relatedHoldingId: 'wrong' })], [
      lot('wrong', '2025-01-10', { ticker: 'OTHER' }), lot('right', '2025-01-10'),
    ])).toEqual({ d: 'right' })
  })

  it('with two lots, leaves out the one bought after the dividend', () => {
    expect(linksOf([dividend('d', '2025-03-01')], [lot('a', '2025-01-10'), lot('b', '2025-05-01')])).toEqual({ d: 'a' })
  })

  it('keeps a link when no holding has the ticker', () => {
    expect(linksOf([dividend('d', '2025-03-01', { relatedHoldingId: 'x' })], [])).toEqual({ d: 'x' })
  })
})
