import { useCallback, useEffect, useRef, useState } from 'react'
import type { Account } from '@/types'
import { isProviderOn, type ProviderSettings } from '@/services/providers'
import {
  describeInsightError,
  generateAccountInsight,
  type AccountInsightInput,
  type AccountInsightHolding,
} from '@/services/claude'
import {
  getAccountInsightCache,
  saveAccountInsightCache,
  type AccountInsightCache,
} from '@/storage/portfolioStore'
import { getHoldingValue, getHoldingPnL } from '@/domain/calculations'
import type { ContributionStatus } from '@/domain/contributions'
import { INSIGHT_SETTLE_MS, isSmallMove } from '@/hooks/insightNumbers'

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

export type UseAccountInsightResult = {
  summary: string | null
  isLoading: boolean
  error: string | null
  cachedAt: string | null
  regenerate: () => void
}

type Props = {
  account: Account | undefined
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
  costBasisPLN,
  totalReturnPLN,
  totalReturnPercent,
  currentValuePLN,
  contribution,
  settings,
}: Props): UseAccountInsightResult {
  const [summary, setSummary] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [cachedAt, setCachedAt] = useState<string | null>(null)
  const [forceRefresh, setForceRefresh] = useState(false)
  // Bumped when an answer came back for numbers the page no longer shows.
  const [askAgain, setAskAgain] = useState(0)

  const isFetchingRef = useRef(false)
  // The numbers the running request was asked for, if one is running.
  const askedRef = useRef<AccountInsightNumbers | null>(null)
  // The numbers (and key) of the last request that failed: not asked again on
  // its own, only by Refresh.
  const failedRef = useRef<{ numbers: AccountInsightNumbers; key: string } | null>(null)
  // The account the text on the card is about.
  const shownForRef = useRef<string | null>(null)

  // Nothing about the account is sent to Anthropic unless AI is on with a key.
  const aiOn = isProviderOn(settings, 'anthropic')
  const accountId = account?.id ?? ''
  const limit = contribution ? Math.round(contribution.limitPLN) : null
  const contributed = contribution ? Math.round(contribution.contributedPLN) : null
  const numbersNow: AccountInsightNumbers = {
    accountId,
    week: getIsoWeek(new Date()),
    totalValue: currentValuePLN,
    totalReturn: totalReturnPLN,
    limit,
    contributed,
  }

  const settingsRef = useRef(settings)
  // What the page shows now, for a request that finishes to compare against.
  const numbersRef = useRef(numbersNow)
  useEffect(() => {
    settingsRef.current = settings
    numbersRef.current = numbersNow
  })

  const regenerate = useCallback(() => {
    setForceRefresh((prev) => !prev)
  }, [])

  useEffect(() => {
    if (!account || !aiOn || currentValuePLN === 0) {
      // Nothing to ask: don't leave the card loading if this happened mid-request.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setIsLoading(false)
      return
    }
    const asked = numbersNow
    const key = settings.claudeApiKey

    if (!forceRefresh) {
      const saved = getAccountInsightCache(account.id)
      if (saved && fitsSameNumbers(saved, asked)) {
        // Shows the answer saved in localStorage (an outside system) for these
        // numbers; none of the values set here is a dependency, so this can't loop.
        shownForRef.current = account.id
        setSummary(saved.summary)
        setCachedAt(saved.cachedAt)
        // Still loading if a request for these numbers is running (Refresh).
        const asking = askedRef.current
        setIsLoading(isFetchingRef.current && asking !== null && fitsSameNumbers(asking, asked))
        return
      }
    }

    // Another account's text never stays on the card. This account's older one
    // does: the card fades it while the new one is written.
    if (shownForRef.current !== account.id) {
      setSummary(null)
      setCachedAt(null)
    }

    // A request is running: when it finishes, its answer is checked against
    // the numbers then, and asked again if they moved.
    if (isFetchingRef.current) {
      setIsLoading(true)
      return
    }

    const failed = failedRef.current
    if (!forceRefresh && failed && failed.key === key && fitsSameNumbers(failed.numbers, asked)) {
      setIsLoading(false)
      return
    }

    setIsLoading(true)

    const holdings: AccountInsightHolding[] = account.holdings
      .filter((h) => !h.isSynthetic)
      .map((h) => {
        const value = getHoldingValue(h)
        const { pnl, pnlPercent } = getHoldingPnL(h)
        return {
          name: h.name,
          ticker: h.ticker,
          category: h.category,
          quantity: h.quantity,
          valuePLN: value,
          returnPLN: pnl,
          returnPercent: pnlPercent,
          allocationPercent: currentValuePLN > 0 ? (value / currentValuePLN) * 100 : 0,
        }
      })
      .sort((a, b) => b.valuePLN - a.valuePLN)

    const insightInput: AccountInsightInput = {
      accountName: account.name,
      accountType: account.type,
      totalValuePLN: currentValuePLN,
      costBasisPLN,
      totalReturnPLN,
      totalReturnPercent,
      holdings,
      contribution,
    }

    const timer = setTimeout(() => {
      isFetchingRef.current = true
      askedRef.current = asked
      // Cleared here, not when the request ends: `forceRefresh` is an effect
      // dep, so the reset re-runs this effect, which then hits the in-flight
      // guard above instead of asking again for the same numbers.
      setForceRefresh(false)
      setError(null)

      const run = async () => {
        const text = await generateAccountInsight(insightInput, settingsRef.current)
        const now = new Date().toISOString()
        saveAccountInsightCache(account.id, { ...asked, summary: text, cachedAt: now })
        failedRef.current = null
        // Cleared before the state updates below, so the effect they re-run
        // can ask again straight away.
        isFetchingRef.current = false
        askedRef.current = null
        if (fitsSameNumbers(asked, numbersRef.current)) {
          shownForRef.current = account.id
          setSummary(text)
          setCachedAt(now)
          setIsLoading(false)
        } else {
          // The page moved on while Claude wrote this: ask for what it shows now.
          setAskAgain((n) => n + 1)
        }
      }

      run().catch((err) => {
        isFetchingRef.current = false
        askedRef.current = null
        failedRef.current = { numbers: asked, key }
        setError(describeInsightError(err))
        setIsLoading(false)
      })
    }, INSIGHT_SETTLE_MS)
    return () => clearTimeout(timer)
  // Deps are deliberately narrowed to the values that should trigger a new
  // insight. `account` is read inside but left out: it is a fresh object on
  // most renders, so listing it would restart this on every one.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aiOn, settings.claudeApiKey, accountId, currentValuePLN, totalReturnPLN, limit, contributed, forceRefresh, askAgain])

  return { summary, isLoading, error, cachedAt, regenerate }
}
