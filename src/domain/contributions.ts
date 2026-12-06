import type { Account, ContributionTracking, Transaction } from '@/types'
import { transactionDay } from '@/domain/transactionDay'

export type ContributionAccountType = 'ike' | 'ikze'

/**
 * Where an account's amount paid in comes from: its deposits, or, while it has
 * none recorded, what it bought.
 */
export type ContributionSource = 'deposits' | 'purchases'

export type AccountContribution = {
  accountId: string
  accountName: string
  source: ContributionSource
  contributedPLN: number
}

/**
 * How much was paid into each IKE (or IKZE) account in `year`, in PLN.
 *
 * The yearly limit applies to money paid in, so an account with deposits
 * recorded (XTB's Cash Operations: deposits and transfers in) counts the
 * deposits made that year (#118). Buying, selling and reinvesting dividends
 * move money inside the account and don't count. Withdrawals don't give any
 * of the limit back, so they aren't taken off.
 *
 * An account with no deposit recorded at all (added by hand, or from
 * eMakler) falls back to what it bought: the cost of every holding first
 * bought that year, closed ones included.
 */
export function contributionsByAccount(
  accounts: Account[],
  transactions: Transaction[],
  accountType: ContributionAccountType,
  year = new Date().getFullYear(),
): AccountContribution[] {
  const yearPrefix = String(year)
  const deposits = transactions.filter((t) => t.type === 'deposit')
  return accounts
    .filter((a) => a.type === accountType)
    .map((a) => {
      const own = deposits.filter((t) => t.accountId === a.id)
      if (own.length > 0) {
        const contributedPLN = own
          .filter((t) => transactionDay(t).startsWith(yearPrefix))
          .reduce((sum, t) => sum + t.amountPLN, 0)
        return { accountId: a.id, accountName: a.name, source: 'deposits', contributedPLN }
      }
      const contributedPLN = [...a.holdings, ...(a.closedHoldings ?? [])]
        .filter((h) => !h.isSynthetic && h.purchaseDate.startsWith(yearPrefix))
        .reduce((sum, h) => sum + h.purchasePrice * h.quantity, 0)
      return { accountId: a.id, accountName: a.name, source: 'purchases', contributedPLN }
    })
}

/**
 * How much has been paid into IKE (or IKZE) accounts in `year`, in PLN,
 * across all accounts of that type, since the yearly limit is per person.
 */
export function contributedThisYear(
  accounts: Account[],
  transactions: Transaction[],
  accountType: ContributionAccountType,
  year = new Date().getFullYear(),
): number {
  return contributionsByAccount(accounts, transactions, accountType, year).reduce((sum, c) => sum + c.contributedPLN, 0)
}

export type ContributionStatus = { limitPLN: number; contributedPLN: number }

/**
 * This year's limit and how much of it is used, for IKE or IKZE. Undefined
 * while no limit is set for the year. Only the limit comes from the stored
 * settings; how much is used is always worked out from the accounts (#117).
 */
export function contributionStatus(
  accounts: Account[],
  transactions: Transaction[],
  contributions: ContributionTracking,
  accountType: ContributionAccountType,
  year = new Date().getFullYear(),
): ContributionStatus | undefined {
  const limitPLN = contributions[accountType].find((e) => e.year === year)?.limit ?? 0
  if (limitPLN <= 0) return undefined
  return { limitPLN, contributedPLN: contributedThisYear(accounts, transactions, accountType, year) }
}
