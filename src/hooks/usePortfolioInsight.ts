import type { Holding } from '@/types'
import { generateInsight, type InsightInput } from '@/services/claude'
import type { ProviderSettings } from '@/services/providers'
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
import { isSmallMove } from '@/hooks/insightNumbers'
import { useInsight, type UseInsightResult } from '@/hooks/useInsight'
import { getHoldingValue } from '@/domain/calculations'
import { todayISO } from '@/utils/today'

const DIVIDEND_TTL_MS = 24 * 60 * 60 * 1000   // 24 hours
const DIVIDEND_RETRY_MS = 60 * 60 * 1000      // 1 hour, when some couldn't be fetched
const NEWS_TTL_MS = 60 * 60 * 1000            // 1 hour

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
  return isSmallMove({ totalValue: a.totalValue, change: a.delta }, { totalValue: b.totalValue, change: b.delta })
}

/** Keep today's answers, one per range, with this one for its range. */
function saveAnswer(entry: InsightCacheEntry): void {
  const kept = getInsightCache().entries.filter((e) => e.day === entry.day && e.range !== entry.range)
  saveInsightCache({ entries: [...kept, entry] })
}

export type BaseInsightInput = Omit<InsightInput, 'upcomingDividends' | 'newsHeadlines'> & { allHoldings: Holding[] }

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
): UseInsightResult {
  const topHolding = baseInput.topHoldings[0]
  const topHoldingKey = topHolding ? (topHolding.ticker ?? topHolding.name) : ''
  const { totalValue, delta } = baseInput

  return useInsight<InsightNumbers>(settings, {
    numbers: totalValue !== 0 ? { range, day: todayISO(), totalValue, delta, topHolding: topHoldingKey } : null,
    changeKey: JSON.stringify([range, totalValue, delta, topHoldingKey]),
    ready,
    fits: fitsSameNumbers,
    readSaved: (numbers) => getInsightCache().entries.find((e) => fitsSameNumbers(e, numbers)),
    save: (numbers, answer) => saveAnswer({ ...numbers, ...answer }),
    ask: async (current) => {
      const [upcomingDividends, newsHeadlines] = await Promise.all([
        loadDividends(baseInput.allHoldings, current),
        loadNews(baseInput.allHoldings, current),
      ])
      return generateInsight({ ...baseInput, upcomingDividends, newsHeadlines: insightHeadlines(newsHeadlines) }, current)
    },
  })
}

async function loadDividends(holdings: Holding[], settings: ProviderSettings) {
  const saved = getDividendCache()
  if (saved && isFresh(saved.cachedAt, saved.incomplete ? DIVIDEND_RETRY_MS : DIVIDEND_TTL_MS)) return saved.dividends
  const fresh = await fetchUpcomingDividends(holdings, settings)
  saveDividendCache({ ...fresh, cachedAt: new Date().toISOString() })
  return fresh.dividends
}

/** Headlines for the ten largest holdings. */
async function loadNews(holdings: Holding[], settings: ProviderSettings) {
  const saved = getNewsCache()
  if (saved && isFresh(saved.cachedAt, NEWS_TTL_MS)) return saved.entries
  const largest = holdings
    .filter((h) => !h.isSynthetic)
    .sort((a, b) => getHoldingValue(b) - getHoldingValue(a))
    .slice(0, 10)
  const entries = await fetchNewsHeadlines(largest, settings)
  saveNewsCache({ entries, cachedAt: new Date().toISOString() })
  return entries
}
