import { describe, expect, it } from 'vitest'
import type { Account, AccountType, ContributionTracking, Holding } from '@/types'
import { contributedThisYear, contributionStatus } from '@/domain/contributions'

// Issue #117: how much of the IKE/IKZE limit is used is worked out from the
// accounts, never read from storage. Made-up accounts and amounts only.

const now = '2026-01-01T00:00:00.000Z'

const holding = (id: string, purchaseDate: string, cost: number, extra: Partial<Holding> = {}): Holding => ({
  id, accountId: 'a', name: id, category: 'stock', quantity: 1, purchasePrice: cost, currentPrice: cost,
  purchaseDate, createdAt: now, updatedAt: now, ...extra,
})

const account = (id: string, type: AccountType, holdings: Holding[], closedHoldings: Holding[] = []): Account => ({
  id, name: id, type, createdAt: now, lastUpdated: now, holdings, closedHoldings,
})

const accounts = [
  account('ike-1', 'ike', [
    holding('this-year', '2026-03-01', 1000),
    holding('two-units', '2026-04-01', 250, { quantity: 2 }),
    holding('last-year', '2025-12-31', 5000),
    holding('cash', '2026-01-02', 9000, { isSynthetic: true }),
  ], [holding('sold', '2026-02-01', 300)]),
  account('ike-2', 'ike', [holding('other-ike', '2026-05-01', 700)]),
  account('ikze', 'ikze', [holding('ikze-buy', '2026-06-01', 400)]),
  account('broker', 'brokerage', [holding('not-ike', '2026-06-01', 8000)]),
]

describe('contributedThisYear', () => {
  it("adds up this year's buys in every account of the type, closed ones too, leaving out cash", () => {
    expect(contributedThisYear(accounts, 'ike', 2026)).toBe(1000 + 500 + 300 + 700)
    expect(contributedThisYear(accounts, 'ikze', 2026)).toBe(400)
  })

  it('counts nothing for a year with no buys', () => {
    expect(contributedThisYear(accounts, 'ike', 2027)).toBe(0)
  })
})

describe('contributionStatus', () => {
  // Older data stores `contributed: 0` next to the limit; it must be ignored.
  const contributions = {
    ike: [{ year: 2026, limit: 20000, contributed: 0 }],
    ikze: [{ year: 2025, limit: 9000, contributed: 0 }],
    updatedAt: now,
  } as unknown as ContributionTracking

  it('takes the limit from settings and the amount used from the accounts, not the stored 0', () => {
    expect(contributionStatus(accounts, contributions, 'ike', 2026)).toEqual({ limitPLN: 20000, contributedPLN: 2500 })
  })

  it('is undefined while no limit is set for the year', () => {
    expect(contributionStatus(accounts, contributions, 'ikze', 2026)).toBeUndefined()
    expect(contributionStatus(accounts, { ...contributions, ike: [{ year: 2026, limit: 0 }] }, 'ike', 2026)).toBeUndefined()
  })
})
