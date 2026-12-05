import type { Account, ContributionTracking } from '@/types'

export type ContributionAccountType = 'ike' | 'ikze'

/**
 * How much has been paid into IKE (or IKZE) accounts this year, in PLN, worked
 * out from the holdings: the cost of every holding first bought this year,
 * across all accounts of that type, since the yearly limit is per person.
 *
 * Closed holdings count too: money paid into an IKE/IKZE this year still uses
 * up this year's limit after what it bought is sold.
 */
export function contributedThisYear(
  accounts: Account[],
  accountType: ContributionAccountType,
  year = new Date().getFullYear(),
): number {
  return accounts
    .filter((a) => a.type === accountType)
    .flatMap((a) => [...a.holdings, ...(a.closedHoldings ?? [])])
    .filter((h) => !h.isSynthetic && h.purchaseDate.startsWith(String(year)))
    .reduce((sum, h) => sum + h.purchasePrice * h.quantity, 0)
}

export type ContributionStatus = { limitPLN: number; contributedPLN: number }

/**
 * This year's limit and how much of it is used, for IKE or IKZE. Undefined
 * while no limit is set for the year. Only the limit comes from the stored
 * settings; how much is used is always worked out from the accounts (#117).
 */
export function contributionStatus(
  accounts: Account[],
  contributions: ContributionTracking,
  accountType: ContributionAccountType,
  year = new Date().getFullYear(),
): ContributionStatus | undefined {
  const limitPLN = contributions[accountType].find((e) => e.year === year)?.limit ?? 0
  if (limitPLN <= 0) return undefined
  return { limitPLN, contributedPLN: contributedThisYear(accounts, accountType, year) }
}
