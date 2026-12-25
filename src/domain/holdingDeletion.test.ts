import { describe, expect, it } from 'vitest'
import type { Holding, Transaction } from '@/types'
import { makeAccount, makeHolding, makeTransaction } from '@/test/builders'
import {
  deleteHoldingFromLog,
  describeTransactions,
  findAccountTransactions,
  findHoldingTransactions,
  holdingOnlyFrom,
} from './holdingDeletion'

// ─── Helpers ───────────────────────────────────────────────────────────────────

/** These tests are about deleting an Apple holding; other holdings override the name and ticker. */
const holding = (fields: Partial<Holding>): Holding => makeHolding({ name: 'Apple', ticker: 'AAPL', ...fields })

const ids = (txs: Transaction[]) => txs.map((t) => t.id)

describe('findHoldingTransactions', () => {
  // The scenario from #17: two Apple holdings bought on different dates.
  const apple1 = holding({ id: 'apple-1' })
  const apple2 = holding({ id: 'apple-2', purchaseDate: '2026-03-01' })
  const cash = holding({ id: 'cash_acc1', name: 'Cash', ticker: undefined, category: 'cash', isSynthetic: true })
  const sameTicker = [makeAccount({ id: 'acc1', holdings: [apple1, apple2, cash] })]
  // What a load leaves behind: resolveDividendLinks points every AAPL dividend
  // and tax at the last AAPL holding, here apple-2.
  const sameTickerTxs = [
    makeTransaction({ id: 'deposit', type: 'deposit', amountPLN: 2000 }),
    makeTransaction({ id: 'buy-1', instrument: 'Apple', ticker: 'AAPL', amountPLN: -1200 }),
    makeTransaction({ id: 'buy-2', instrument: 'Apple', ticker: 'AAPL', amountPLN: -400 }),
    makeTransaction({ id: 'div', type: 'dividend', amountPLN: 55, relatedTicker: 'AAPL', relatedHoldingId: 'apple-2' }),
    makeTransaction({ id: 'tax', type: 'withholding_tax', amountPLN: -8, relatedTicker: 'AAPL', relatedHoldingId: 'apple-2' }),
  ]

  it('keeps everything when the first of two same-ticker holdings is deleted', () => {
    expect(findHoldingTransactions(apple1, sameTicker, sameTickerTxs)).toEqual([])
  })

  it('keeps ticker-linked dividends when the last same-ticker holding — the one they point at — is deleted', () => {
    expect(findHoldingTransactions(apple2, sameTicker, sameTickerTxs)).toEqual([])
  })

  it('still removes a row linked by id alone when the ticker is shared', () => {
    const txs = [makeTransaction({ id: 'div-by-id', type: 'dividend', amountPLN: 5, relatedInstrument: 'Apple', relatedHoldingId: 'apple-1' })]
    expect(ids(findHoldingTransactions(apple1, sameTicker, txs))).toEqual(['div-by-id'])
  })

  it('still removes a bond lot’s own buy when another lot shares the series', () => {
    const lot1 = holding({ id: 'lot-1', name: 'EDO0136', ticker: 'EDO0136', category: 'bond' })
    const lot2 = holding({ id: 'lot-2', name: 'EDO0136', ticker: 'EDO0136', category: 'bond' })
    const accounts = [makeAccount({ id: 'acc1', holdings: [lot1, lot2] })]
    const txs = [
      makeTransaction({ id: 'bond-buy-1', ticker: 'EDO0136', source: 'bond_holding', relatedHoldingId: 'lot-1' }),
      makeTransaction({ id: 'bond-buy-2', ticker: 'EDO0136', source: 'bond_holding', relatedHoldingId: 'lot-2' }),
    ]
    expect(ids(findHoldingTransactions(lot1, accounts, txs))).toEqual(['bond-buy-1'])
  })

  it('removes a ticker-linked dividend when the ticker is unique', () => {
    const accounts = [makeAccount({ id: 'acc1', holdings: [apple1] })]
    const txs = [makeTransaction({ id: 'div', type: 'dividend', amountPLN: 5, relatedTicker: 'AAPL', relatedHoldingId: 'apple-1' })]
    expect(ids(findHoldingTransactions(apple1, accounts, txs))).toEqual(['div'])
  })

  it('removes a row that carries only the ticker, saved as its instrument name', () => {
    const kghm = holding({ id: 'kghm', name: 'KGHM Polska Miedź', ticker: 'KGH', exchange: 'PL' })
    const accounts = [makeAccount({ id: 'acc1', holdings: [kghm] })]
    const txs = [makeTransaction({ id: 'by-short-name', instrument: 'KGH' })]
    expect(ids(findHoldingTransactions(kghm, accounts, txs))).toEqual(['by-short-name'])
  })

  it('treats a shared name as ambiguous too, even with different tickers', () => {
    const a = holding({ id: 'a', ticker: 'AAPL' })
    const b = holding({ id: 'b', ticker: 'AAPL.DE' })
    const accounts = [makeAccount({ id: 'acc1', holdings: [a, b] })]
    const txs = [makeTransaction({ id: 'by-name', instrument: 'Apple' }), makeTransaction({ id: 'by-ticker', ticker: 'AAPL' })]
    expect(findHoldingTransactions(a, accounts, txs)).toEqual([])
  })

  it('matches by ticker, related ticker and instrument name when the holding is the only match', () => {
    const accounts = [makeAccount({ id: 'acc1', holdings: [apple1, cash] })]
    const txs = [
      makeTransaction({ id: 'deposit', type: 'deposit', amountPLN: 2000 }),
      makeTransaction({ id: 'buy-ticker', ticker: 'aapl' }),
      makeTransaction({ id: 'buy-name', instrument: 'APPLE' }),
      makeTransaction({ id: 'div-unlinked', type: 'dividend', amountPLN: 5, relatedTicker: 'AAPL' }),
      makeTransaction({ id: 'tax-by-name', type: 'withholding_tax', amountPLN: -1, relatedInstrument: 'apple' }),
      makeTransaction({ id: 'other', ticker: 'MSFT', instrument: 'Microsoft' }),
    ]
    expect(ids(findHoldingTransactions(apple1, accounts, txs))).toEqual([
      'buy-ticker', 'buy-name', 'div-unlinked', 'tax-by-name',
    ])
  })

  it('resolves a ticker-less transaction through the static instrument lookup', () => {
    const etf = holding({ id: 'etf', name: 'S&P 500 ETF', ticker: 'CSPX', category: 'etf' })
    const accounts = [makeAccount({ id: 'acc1', holdings: [etf] })]
    const txs = [makeTransaction({ id: 'xtb-short-name', instrument: 'Core S&P 500' })]
    expect(ids(findHoldingTransactions(etf, accounts, txs))).toEqual(['xtb-short-name'])
  })

  it('never matches by ticker or name across accounts', () => {
    const accounts = [makeAccount({ id: 'acc1', holdings: [apple1] }), makeAccount({ id: 'acc2', holdings: [] })]
    const txs = [makeTransaction({ id: 'elsewhere', accountId: 'acc2', ticker: 'AAPL', instrument: 'Apple' })]
    expect(findHoldingTransactions(apple1, accounts, txs)).toEqual([])
  })

  it('always removes linked transactions, whichever account they sit in', () => {
    const accounts = [makeAccount({ id: 'acc1', holdings: [apple1] }), makeAccount({ id: 'acc2', holdings: [] })]
    const txs = [makeTransaction({ id: 'linked', accountId: 'acc2', type: 'dividend', amountPLN: 5, relatedHoldingId: 'apple-1' })]
    expect(ids(findHoldingTransactions(apple1, accounts, txs))).toEqual(['linked'])
  })

  it('keeps a transaction linked to another existing holding, even when its ticker matches', () => {
    const elsewhere = holding({ id: 'apple-acc2', accountId: 'acc2' })
    const accounts = [makeAccount({ id: 'acc1', holdings: [apple1] }), makeAccount({ id: 'acc2', holdings: [elsewhere] })]
    const txs = [makeTransaction({ id: 'theirs', type: 'dividend', amountPLN: 5, relatedTicker: 'AAPL', relatedHoldingId: 'apple-acc2' })]
    expect(findHoldingTransactions(apple1, accounts, txs)).toEqual([])
  })

  it('falls back to ticker matching when a link points at a holding that no longer exists', () => {
    const accounts = [makeAccount({ id: 'acc1', holdings: [apple1] })]
    const txs = [makeTransaction({ id: 'stale', type: 'dividend', amountPLN: 5, relatedTicker: 'AAPL', relatedHoldingId: 'gone' })]
    expect(ids(findHoldingTransactions(apple1, accounts, txs))).toEqual(['stale'])
  })

  it('matches by name alone for a holding without a ticker', () => {
    const bond = holding({ id: 'bond', name: 'EDO0136', ticker: undefined, category: 'bond' })
    const accounts = [makeAccount({ id: 'acc1', holdings: [bond] })]
    const txs = [makeTransaction({ id: 'bond-buy', instrument: 'EDO0136' }), makeTransaction({ id: 'other', instrument: 'COI0128' })]
    expect(ids(findHoldingTransactions(bond, accounts, txs))).toEqual(['bond-buy'])
  })

  it('gives a synthetic holding no transactions', () => {
    expect(findHoldingTransactions(cash, sameTicker, sameTickerTxs)).toEqual([])
  })
})

describe('findHoldingTransactions — closed holdings', () => {
  // AAPL bought by hand, closed (a filled-in buy and the sale), then bought again as a new holding.
  const closed = holding({ id: 'closed', closedAt: '2026-03-10' })
  const rebuy = holding({ id: 'rebuy' })
  const accounts = [{ ...makeAccount({ id: 'acc1', holdings: [rebuy] }), closedHoldings: [closed] }]
  const closeBuy = makeTransaction({ id: 'close-buy', ticker: 'AAPL', relatedHoldingId: 'closed' })
  const closeSale = makeTransaction({ id: 'close-sale', type: 'sell', amountPLN: 150, ticker: 'AAPL', relatedHoldingId: 'closed' })
  const rebuyBuy = makeTransaction({ id: 'rebuy-buy', ticker: 'AAPL' })
  const txs = [closeBuy, closeSale, rebuyBuy]

  it('gives a closed holding its own sale and filled-in buy', () => {
    expect(ids(findHoldingTransactions(closed, accounts, txs))).toEqual(['close-buy', 'close-sale'])
    expect(describeTransactions(findHoldingTransactions(closed, accounts, txs))).toBe('2 transactions (1 buy, 1 sell)')
  })

  it('never lets the open holding take the closed one\'s rows', () => {
    // The unlinked rebuy buy is ambiguous (two AAPL holdings), and the linked rows belong to `closed`.
    expect(findHoldingTransactions(rebuy, accounts, txs)).toEqual([])
  })

  it('drops the closed holding when re-linking the log after its delete', () => {
    const kept = deleteHoldingFromLog(closed, accounts, txs)
    expect(ids(kept)).toEqual(['rebuy-buy'])
  })
})

describe('deleteHoldingFromLog', () => {
  const apple1 = holding({ id: 'apple-1' })
  const apple2 = holding({ id: 'apple-2' })
  const accounts = [makeAccount({ id: 'acc1', holdings: [apple1, apple2] })]
  const txs = [
    makeTransaction({ id: 'buy-1', ticker: 'AAPL' }),
    makeTransaction({ id: 'buy-2', ticker: 'AAPL' }),
    makeTransaction({ id: 'div', type: 'dividend', amountPLN: 55, relatedTicker: 'AAPL', relatedHoldingId: 'apple-2' }),
    makeTransaction({ id: 'tax', type: 'withholding_tax', amountPLN: -8, relatedTicker: 'AAPL', relatedHoldingId: 'apple-2' }),
  ]
  const links = (log: Transaction[]) => log.map((t) => `${t.id}→${t.relatedHoldingId ?? '-'}`)

  it('re-links the kept dividends to the holding that remains', () => {
    expect(links(deleteHoldingFromLog(apple2, accounts, txs))).toEqual([
      'buy-1→-', 'buy-2→-', 'div→apple-1', 'tax→apple-1',
    ])
  })

  it('leaves the links alone when the holding they point at stays', () => {
    expect(links(deleteHoldingFromLog(apple1, accounts, txs))).toEqual([
      'buy-1→-', 'buy-2→-', 'div→apple-2', 'tax→apple-2',
    ])
  })

  it('removes what belongs to a unique holding', () => {
    const solo = [makeAccount({ id: 'acc1', holdings: [apple1] })]
    const log = [makeTransaction({ id: 'buy', ticker: 'AAPL' }), makeTransaction({ id: 'deposit', type: 'deposit', amountPLN: 10 })]
    expect(ids(deleteHoldingFromLog(apple1, solo, log))).toEqual(['deposit'])
  })
})

describe('findAccountTransactions', () => {
  it('returns every transaction in the account and nothing else', () => {
    const txs = [makeTransaction({ id: 'a' }), makeTransaction({ id: 'b', accountId: 'acc2' }), makeTransaction({ id: 'c', type: 'deposit' })]
    expect(ids(findAccountTransactions('acc1', txs))).toEqual(['a', 'c'])
  })
})

describe('describeTransactions', () => {
  it('returns null when nothing goes', () => {
    expect(describeTransactions([])).toBeNull()
  })

  it('names a single type without a breakdown', () => {
    expect(describeTransactions([makeTransaction({ id: 'a' })])).toBe('1 buy')
    expect(describeTransactions([makeTransaction({ id: 'a' }), makeTransaction({ id: 'b' })])).toBe('2 buys')
  })

  it('totals mixed types with a breakdown in a fixed order', () => {
    const txs = [
      makeTransaction({ id: 'd', type: 'dividend' }),
      makeTransaction({ id: 'b1' }),
      makeTransaction({ id: 'w', type: 'withholding_tax' }),
      makeTransaction({ id: 'b2' }),
    ]
    expect(describeTransactions(txs)).toBe('4 transactions (2 buys, 1 dividend, 1 dividend tax)')
  })
})

describe('holdingOnlyFrom', () => {
  const btc = holding({ id: 'btc', name: 'Bitcoin', ticker: 'BTC', category: 'crypto' })
  const accounts = [makeAccount({ id: 'acc1', holdings: [btc] })]
  const buy = makeTransaction({ id: 'buy', type: 'buy', ticker: 'BTC', quantity: 0.01 })

  it('is the holding when nothing else brought units in', () => {
    const sale = makeTransaction({ id: 'sale', type: 'sell', ticker: 'BTC', quantity: 0.005 })
    expect(holdingOnlyFrom(buy, accounts, [buy, sale])?.id).toBe('btc')
  })

  it.each(['buy', 'receive'] as const)('is none when another %s brought units in', (type) => {
    const other = makeTransaction({ id: 'other', type, ticker: 'BTC', quantity: 0.5 })
    expect(holdingOnlyFrom(buy, accounts, [buy, other])).toBeNull()
  })

  it('is none for a row that brings nothing in', () => {
    const sale = makeTransaction({ id: 'sale', type: 'sell', ticker: 'BTC' })
    expect(holdingOnlyFrom(sale, accounts, [sale])).toBeNull()
  })

  it('is none when two holdings share the ticker: the buy could be for either', () => {
    const two = [makeAccount({ id: 'acc1', holdings: [btc, { ...btc, id: 'btc-2' }] })]
    expect(holdingOnlyFrom(buy, two, [buy])).toBeNull()
  })

  it('is the lot a bond buy is for, though another lot shares the series', () => {
    const lots = ['lot-1', 'lot-2'].map((id) => holding({ id, name: 'EDO0136', ticker: 'EDO0136', category: 'bond' }))
    const buys = lots.map((l) => makeTransaction({ id: `buy-${l.id}`, ticker: 'EDO0136', source: 'bond_holding', relatedHoldingId: l.id }))
    expect(holdingOnlyFrom(buys[0], [makeAccount({ id: 'acc1', holdings: lots })], buys)?.id).toBe('lot-1')
  })
})
