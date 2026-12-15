import { useCallback, useEffect, useRef, useState } from 'react'
import type { Holding } from '@/types'
import { describeInsightError, generateInsight, type InsightInput, type InsightTopHolding } from '@/services/claude'
import { isProviderOn, type ProviderSettings } from '@/services/providers'
import { fetchUpcomingDividends } from '@/services/market-data/eodhdDividends'
import { fetchNewsHeadlines, insightHeadlines } from '@/services/news'
import {
  getInsightCache,
  saveInsightCache,
  getDividendCache,
  saveDividendCache,
  getNewsCache,
  saveNewsCache,
  type InsightCacheEntry,
} from '@/storage/portfolioStore'
import { todayISO } from '@/utils/today'

const DIVIDEND_TTL_MS = 24 * 60 * 60 * 1000   // 24 hours
const DIVIDEND_RETRY_MS = 60 * 60 * 1000      // 1 hour, when some couldn't be fetched
const NEWS_TTL_MS = 60 * 60 * 1000            // 1 hour

/**
 * How long the numbers must stay put before Claude is asked. Covers changes
 * that land a render or two after the first numbers (today's snapshot, a
 * history build that is about to start), so only the last ones are sent.
 */
export const INSIGHT_SETTLE_MS = 600

/** A move smaller than this share of the total doesn't ask Claude again. */
const SMALL_MOVE = 0.01

function isFresh(cachedAt: string, ttlMs: number): boolean {
  return Date.now() - new Date(cachedAt).getTime() < ttlMs
}

/** The numbers an insight is written for; an answer is saved and matched by them. */
type InsightNumbers = Pick<InsightCacheEntry, 'range' | 'day' | 'totalValue' | 'delta' | 'topHolding'>

/**
 * True when an answer written for `a` still fits `b`: the same day, range and
 * largest holding, and the total and the change each within 1% of the total.
 */
export function fitsSameNumbers(a: InsightNumbers, b: InsightNumbers): boolean {
  if (a.day !== b.day || a.range !== b.range || a.topHolding !== b.topHolding) return false
  const slack = Math.max(Math.abs(a.totalValue), Math.abs(b.totalValue)) * SMALL_MOVE
  return Math.abs(a.totalValue - b.totalValue) <= slack && Math.abs(a.delta - b.delta) <= slack
}

/** Keep today's answers, one per range, with this one for its range. */
function saveAnswer(entry: InsightCacheEntry): void {
  const kept = getInsightCache().entries.filter((e) => e.day === entry.day && e.range !== entry.range)
  saveInsightCache({ entries: [...kept, entry] })
}

export type BaseInsightInput = {
  totalValue: number
  delta: number
  deltaPercent: number
  period: string
  currentAllocation: { bonds: number; stocks: number; cash: number; crypto: number }
  unrealizedPnL: number
  realizedPnL: number
  topHoldings: InsightTopHolding[]
  allHoldings: Holding[]
}

export type UsePortfolioInsightResult = {
  summary: string | null
  isLoading: boolean
  error: string | null
  cachedAt: string | null
  regenerate: () => void
}

export type PortfolioInsightOptions = {
  /** The chart's range; each range has its own answer. */
  range: string
  /**
   * The page's numbers are final: price history and the price refresh on load
   * are done. Claude is asked only then, so the answer quotes the change the
   * page shows (#136).
   */
  ready: boolean
}

export function usePortfolioInsight(
  baseInput: BaseInsightInput,
  settings: ProviderSettings,
  { range, ready }: PortfolioInsightOptions,
): UsePortfolioInsightResult {
  const [summary, setSummary] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [cachedAt, setCachedAt] = useState<string | null>(null)
  const [forceRefresh, setForceRefresh] = useState(false)
  // Bumped when an answer came back for numbers the page no longer shows.
  const [askAgain, setAskAgain] = useState(0)

  const isFetchingRef = useRef(false)
  // The numbers the running request was asked for, if one is running.
  const askedRef = useRef<InsightNumbers | null>(null)
  // The numbers (and key) of the last request that failed: not asked again on
  // its own, so an error doesn't turn into a paid request on every re-render.
  // Refresh asks again.
  const failedRef = useRef<{ numbers: InsightNumbers; key: string } | null>(null)

  // Nothing is sent to Anthropic (or fetched for it) unless AI is on with a key.
  const aiOn = isProviderOn(settings, 'anthropic')
  const topHolding = baseInput.topHoldings[0]
  const topHoldingKey = topHolding ? (topHolding.ticker ?? topHolding.name) : ''
  const numbersNow: InsightNumbers = {
    range,
    day: todayISO(),
    totalValue: baseInput.totalValue,
    delta: baseInput.delta,
    topHolding: topHoldingKey,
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
    if (!aiOn || baseInput.totalValue === 0) return
    const asked = numbersNow
    const key = settings.claudeApiKey

    // An answer saved today for these numbers (within 1%) is shown as is.
    if (!forceRefresh) {
      const saved = getInsightCache().entries.find((e) => fitsSameNumbers(e, asked))
      if (saved) {
        // Shows the answer saved in localStorage (an outside system) for these
        // numbers; none of the values set here is a dependency, so this can't loop.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setSummary(saved.summary)
        setCachedAt(saved.cachedAt)
        // Still loading if a request for these numbers is running: Refresh
        // asks again over a saved answer, and the card shows that (#113).
        const asking = askedRef.current
        setIsLoading(isFetchingRef.current && asking !== null && fitsSameNumbers(asking, asked))
        return
      }
    }

    // A request is running: when it finishes, its answer is checked against
    // the numbers then, and asked again if they moved.
    if (isFetchingRef.current) return

    const failed = failedRef.current
    if (!forceRefresh && failed && failed.key === key && fitsSameNumbers(failed.numbers, asked)) return

    // What's on the card was written for other numbers (another range, or
    // before prices moved): don't leave it next to these.
    if (!forceRefresh) {
      setSummary(null)
      setCachedAt(null)
    }
    setIsLoading(true)

    if (!ready) return
    const timer = setTimeout(() => {
      isFetchingRef.current = true
      askedRef.current = asked
      // Cleared here, not in .finally(): `forceRefresh` is an effect dep, so
      // the reset re-runs this effect, which then hits the in-flight guard
      // above instead of asking again for the same numbers.
      setForceRefresh(false)
      setError(null)
      const current = settingsRef.current

      const run = async () => {
        // Dividends — use cache if fresh
        let dividends = (() => {
          const dc = getDividendCache()
          return dc && isFresh(dc.cachedAt, dc.incomplete ? DIVIDEND_RETRY_MS : DIVIDEND_TTL_MS) ? dc.dividends : null
        })()

        // News — use cache if fresh
        let news = (() => {
          const nc = getNewsCache()
          return nc && isFresh(nc.cachedAt, NEWS_TTL_MS) ? nc.entries : null
        })()

        // Fetch stale/missing data in parallel
        const [freshDividends, freshNews] = await Promise.all([
          dividends === null
            ? fetchUpcomingDividends(baseInput.allHoldings, current)
            : Promise.resolve(null),
          news === null
            ? fetchNewsHeadlines(
                baseInput.allHoldings
                  .filter((h) => !h.isSynthetic)
                  .sort((a, b) => b.quantity * b.currentPrice - a.quantity * a.currentPrice)
                  .slice(0, 10),
                current,
              )
            : Promise.resolve(null),
        ])

        if (freshDividends !== null) {
          dividends = freshDividends.dividends
          saveDividendCache({ ...freshDividends, cachedAt: new Date().toISOString() })
        }

        if (freshNews !== null) {
          news = freshNews
          saveNewsCache({ entries: freshNews, cachedAt: new Date().toISOString() })
        }

        const insightInput: InsightInput = {
          ...baseInput,
          upcomingDividends: dividends ?? [],
          newsHeadlines: insightHeadlines(news ?? []),
        }

        const text = await generateInsight(insightInput, current)
        const now = new Date().toISOString()
        // Saved for the numbers it was written for, so it's shown again if
        // the page comes back to them (switching back to this range).
        saveAnswer({ ...asked, summary: text, cachedAt: now })
        failedRef.current = null
        // Cleared before the state updates below, so the effect they re-run
        // can ask again straight away.
        isFetchingRef.current = false
        askedRef.current = null
        if (fitsSameNumbers(asked, numbersRef.current)) {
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
  // Deps are deliberately narrowed, as in useAccountInsight: `baseInput` is
  // rebuilt each render, so depending on the object would re-run this on every
  // render. Only what changes the answer (or when to ask) is listed.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aiOn, settings.claudeApiKey, range, ready, baseInput.totalValue, baseInput.delta, topHoldingKey, forceRefresh, askAgain])

  return { summary, isLoading, error, cachedAt, regenerate }
}
