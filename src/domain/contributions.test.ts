import { describe, expect, it } from 'vitest'
import type { Account, AccountType, ContributionTracking, Holding, Transaction, TransactionType } from '@/types'
import { makeAccount, makeHolding, makeTransaction, TEST_NOW } from '@/test/builders'
import { contributedThisYear, contributionsByAccount, contributionStatus } from '@/domain/contributions'

// How much of the IKE/IKZE limit is used: deposits where an account has them
// (#118), else what it bought; never read from storage (#117).
// Made-up accounts and amounts only.

const holding = (id: string, purchaseDate: string, cost: number, extra: Partial<Holding> = {}): Holding =>
  makeHolding({ id, quantity: 1, purchasePrice: cost, currentPrice: cost, purchaseDate, ...extra })

const account = (id: string, type: AccountType, holdings: Holding[] = [], closedHoldings: Holding[] = []): Account =>
  makeAccount({ id, name: `Account ${id}`, type, holdings, closedHoldings })

const tx = (accountId: string, type: TransactionType, date: string, amountPLN: number): Transaction =>
  makeTransaction({ accountId, type, date, amountPLN, source: 'xtb_import' })

describe('contributionsByAccount: an account with deposits', () => {
  const ike = account('x', 'ike', [holding('bought', '2026-03-01', 2000)])

  it('counts cash paid in but not yet invested', () => {
    const txs = [tx('x', 'deposit', '2026-02-01T09:00:00.000Z', 10000), tx('x', 'buy', '2026-03-01T10:00:00.000Z', -2000)]
    expect(contributionsByAccount([ike], txs, 'ike', 2026)).toEqual([
      { accountId: 'x', accountName: 'Account x', source: 'deposits', contributedPLN: 10000 },
    ])
  })

  it("doesn't count selling and buying again, or a reinvested dividend", () => {
    const txs = [
      tx('x', 'deposit', '2026-02-01T09:00:00.000Z', 5000),
      tx('x', 'buy', '2026-02-02T10:00:00.000Z', -5000),
      tx('x', 'sell', '2026-04-01T10:00:00.000Z', 5200),
      tx('x', 'buy', '2026-04-02T10:00:00.000Z', -5200),
      tx('x', 'dividend', '2026-05-01T10:00:00.000Z', 80),
      tx('x', 'buy', '2026-05-02T10:00:00.000Z', -80),
    ]
    expect(contributedThisYear([ike], txs, 'ike', 2026)).toBe(5000)
  })

  it("counts only the year's deposits, on the day they're stored under, and doesn't take off withdrawals", () => {
    const txs = [
      tx('x', 'deposit', '2025-12-31T23:30:00.000Z', 1000), // last year, though already 2026 in Warsaw
      tx('x', 'deposit', '2026-01-02T09:00:00.000Z', 3000),
      tx('x', 'deposit', '2026-06-01T09:00:00.000Z', 2000),
      tx('x', 'withdrawal', '2026-07-01T09:00:00.000Z', -1500),
    ]
    expect(contributedThisYear([ike], txs, 'ike', 2026)).toBe(5000)
  })

  it('counts nothing this year when every deposit was in an earlier year', () => {
    const txs = [tx('x', 'deposit', '2025-03-01T09:00:00.000Z', 4000)]
    expect(contributionsByAccount([ike], txs, 'ike', 2026)[0]).toMatchObject({ source: 'deposits', contributedPLN: 0 })
  })
})

describe('contributionsByAccount: an account with no deposits recorded', () => {
  it("falls back to this year's buys, closed ones too, leaving out cash", () => {
    const ike = account('y', 'ike', [
      holding('this-year', '2026-03-01', 1000),
      holding('two-units', '2026-04-01', 250, { quantity: 2 }),
      holding('last-year', '2025-12-31', 5000),
      holding('cash', '2026-01-02', 9000, { isSynthetic: true }),
    ], [holding('sold', '2026-02-01', 300)])
    expect(contributionsByAccount([ike], [], 'ike', 2026)).toEqual([
      { accountId: 'y', accountName: 'Account y', source: 'purchases', contributedPLN: 1800 },
    ])
  })
})

describe('contributedThisYear', () => {
  it('adds up every account of the type, each counted its own way, and nothing else', () => {
    const accounts = [
      account('dep', 'ike', [holding('ignored', '2026-03-01', 9999)]),
      account('buys', 'ike', [holding('bought', '2026-05-01', 700)]),
      account('ikze', 'ikze', [holding('ikze-buy', '2026-06-01', 400)]),
      account('broker', 'brokerage', [holding('not-ike', '2026-06-01', 8000)]),
    ]
    const txs = [tx('dep', 'deposit', '2026-02-01T09:00:00.000Z', 3000), tx('broker', 'deposit', '2026-02-01T09:00:00.000Z', 50000)]
    expect(contributedThisYear(accounts, txs, 'ike', 2026)).toBe(3700)
    expect(contributedThisYear(accounts, txs, 'ikze', 2026)).toBe(400)
  })
})

describe('contributionStatus', () => {
  const accounts = [account('x', 'ike', [holding('bought', '2026-03-01', 2500)])]
  // Older data stores `contributed: 0` next to the limit; it must be ignored.
  const contributions = {
    ike: [{ year: 2026, limit: 20000, contributed: 0 }],
    ikze: [{ year: 2025, limit: 9000, contributed: 0 }],
    updatedAt: TEST_NOW,
  } as unknown as ContributionTracking

  it('takes the limit from settings and the amount used from the accounts, not the stored 0', () => {
    expect(contributionStatus(accounts, [], contributions, 'ike', 2026)).toEqual({ limitPLN: 20000, contributedPLN: 2500 })
  })

  it('uses the official limit when none is typed in for the year (#232)', () => {
    expect(contributionStatus(accounts, [], contributions, 'ikze', 2026)).toEqual({ limitPLN: 11304, contributedPLN: 0 })
    expect(contributionStatus(accounts, [], { ...contributions, ike: [{ year: 2026, limit: 0 }] }, 'ike', 2026)).toEqual({ limitPLN: 28260, contributedPLN: 2500 })
  })

  it("is undefined while the year's limit is neither typed in nor known", () => {
    expect(contributionStatus(accounts, [], contributions, 'ike', 2030)).toBeUndefined()
  })
})
