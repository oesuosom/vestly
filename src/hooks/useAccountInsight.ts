import type { Account, Holding, Transaction } from '@/types'
import type { ProviderSettings } from '@/services/providers'
import {
  generateAccountInsight,
  type AccountInsightHolding,
} from '@/services/claude'
import {
  getAccountInsightCache,
  saveAccountInsightCache,
  type AccountInsightCache,
} from '@/storage/portfolioStore'
import { getHoldingValue, getTotalReturn } from '@/domain/calculations'
import type { ContributionStatus } from '@/domain/contributions'
import { isSmallMove } from '@/hooks/insightNumbers'
import { useInsight, type UseInsightResult } from '@/hooks/useInsight'

function getIsoWeek(date: Date): string {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()))
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7))
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1))
  const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7)
  return `${d.getUTCFullYear()}-W${weekNo}`
}

/** The numbers an insight is written for; an answer is saved and matched by them. */
type AccountInsightNumbers = Omit<AccountInsightCache, 'summary' | 'cachedAt'>

/**
 * True when an answer written for `a` still fits `b`: the same account, week
 * and IKE/IKZE limit and amount used, and the total and the return each within
 * 1% of the total.
 */
function fitsSameNumbers(a: AccountInsightNumbers, b: AccountInsightNumbers): boolean {
  return (
    a.accountId === b.accountId &&
    a.week === b.week &&
    a.limit === b.limit &&
    a.contributed === b.contributed &&
    isSmallMove({ totalValue: a.totalValue, change: a.totalReturn }, { totalValue: b.totalValue, change: b.totalReturn })
  )
}

type Props = {
  account: Account | undefined
  transactions: Transaction[]
  costBasisPLN: number
  totalReturnPLN: number
  totalReturnPercent: number
  currentValuePLN: number
  /** This year's IKE/IKZE limit and how much is used, for an IKE or IKZE account with a limit set. */
  contribution?: ContributionStatus
  settings: ProviderSettings
}

export function useAccountInsight({
  account,
  transactions,
  costBasisPLN,
  totalReturnPLN,
  totalReturnPercent,
  currentValuePLN,
  contribution,
  settings,
}: Props): UseInsightResult {
  const accountId = account?.id ?? ''
  const limit = contribution ? Math.round(contribution.limitPLN) : null
  const contributed = contribution ? Math.round(contribution.contributedPLN) : null

  return useInsight<AccountInsightNumbers>(settings, {
    numbers: account && currentValuePLN !== 0
      ? { accountId, week: getIsoWeek(new Date()), totalValue: currentValuePLN, totalReturn: totalReturnPLN, limit, contributed }
      : null,
    changeKey: JSON.stringify([accountId, currentValuePLN, totalReturnPLN, limit, contributed]),
    fits: fitsSameNumbers,
    // Another account's text never stays on the card. This account's older one
    // does: the card fades it while the new one is written.
    keepsOlder: (shown, now) => shown.accountId === now.accountId,
    readSaved: (numbers) => {
      const saved = getAccountInsightCache(accountId)
      return saved && fitsSameNumbers(saved, numbers) ? saved : undefined
    },
    save: (numbers, answer) => saveAccountInsightCache(accountId, { ...numbers, ...answer }),
    ask: (current) => generateAccountInsight({
      accountType: account!.type,
      totalValuePLN: currentValuePLN,
      costBasisPLN,
      totalReturnPLN,
      totalReturnPercent,
      holdings: describeHoldings(account!.holdings, transactions, currentValuePLN),
      contribution,
    }, current),
  })
}

function describeHoldings(holdings: Holding[], transactions: Transaction[], totalPLN: number): AccountInsightHolding[] {
  return holdings
    .filter((h) => !h.isSynthetic)
    .map((h) => {
      const value = getHoldingValue(h)
      const { totalPLN: returnPLN, totalPercent: returnPercent } = getTotalReturn(h, transactions)
      return {
        name: h.name,
        ticker: h.ticker,
        category: h.category,
        quantity: h.quantity,
        valuePLN: value,
        returnPLN,
        returnPercent,
        allocationPercent: totalPLN > 0 ? (value / totalPLN) * 100 : 0,
      }
    })
    .sort((a, b) => b.valuePLN - a.valuePLN)
}
