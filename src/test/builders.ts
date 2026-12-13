/**
 * Shared made-up data for tests.
 *
 * Each builder returns a complete, valid record filled with neutral defaults
 * ("Example Corp", round numbers), so a test passes only the fields it is
 * about: `makeHolding({ quantity: 0 })`.
 *
 * - A test that depends on a value sets it itself, even when it matches the
 *   default, so the reader sees it and a change of default can't quietly
 *   change what the test checks.
 * - A test about a specific real company uses its real public ticker and
 *   name, e.g. `makeHolding({ ticker: 'CDR', exchange: 'PL', name: 'CD Projekt' })`.
 * - Personal data (real amounts, account or order numbers, broker files)
 *   never goes in tests.
 *
 * Ids count up per test file (h1, h2…, t1, t2…), so records built without an
 * id never collide. A test that checks ids sets them.
 */
import type { Account, Holding, Transaction } from '@/types'

/** When every made-up record was created and last updated. */
export const TEST_NOW = '2026-01-01T00:00:00.000Z'

/** The default account's id, which default holdings and transactions belong to. */
export const TEST_ACCOUNT_ID = 'acc1'

let holdingCount = 0
let transactionCount = 0

/** A stock held in the default account: 10 shares bought at 100 on 2 Jan 2026, still at 100. */
export function makeHolding(fields: Partial<Holding> = {}): Holding {
  return {
    id: `h${++holdingCount}`,
    accountId: TEST_ACCOUNT_ID,
    name: 'Example Corp',
    category: 'stock',
    quantity: 10,
    purchasePrice: 100,
    currentPrice: 100,
    purchaseDate: '2026-01-02',
    createdAt: TEST_NOW,
    updatedAt: TEST_NOW,
    ...fields,
  }
}

/** An empty brokerage account. Holdings passed in are used as they are. */
export function makeAccount(fields: Partial<Account> = {}): Account {
  return {
    id: TEST_ACCOUNT_ID,
    name: 'Example Broker',
    type: 'brokerage',
    createdAt: TEST_NOW,
    lastUpdated: TEST_NOW,
    holdings: [],
    ...fields,
  }
}

/**
 * A manual transaction in the default account on 2 Jan 2026: a buy of
 * 1,000 PLN unless `type` and `amountPLN` say otherwise. `externalId`
 * follows the id unless set.
 */
export function makeTransaction(fields: Partial<Transaction> = {}): Transaction {
  const id = fields.id ?? `t${++transactionCount}`
  return {
    id,
    accountId: TEST_ACCOUNT_ID,
    type: 'buy',
    date: '2026-01-02T10:00:00.000Z',
    amountPLN: -1000,
    externalId: id,
    source: 'manual',
    createdAt: TEST_NOW,
    ...fields,
  }
}

/** A buy of 10 shares for 1,000 PLN (money out). */
export function makeBuy(fields: Partial<Transaction> = {}): Transaction {
  return makeTransaction({ type: 'buy', quantity: 10, amountPLN: -1000, ...fields })
}

/** A sale of 10 shares for 1,000 PLN (money in). */
export function makeSell(fields: Partial<Transaction> = {}): Transaction {
  return makeTransaction({ type: 'sell', quantity: 10, amountPLN: 1000, ...fields })
}

/** A deposit of 1,000 PLN. */
export function makeDeposit(fields: Partial<Transaction> = {}): Transaction {
  return makeTransaction({ type: 'deposit', amountPLN: 1000, ...fields })
}
