import type { Holding } from '@/types'
import type { NewsCacheEntry } from '@/storage/portfolioStore'
import { fetchYahooNews } from './yahooNews'
import { fetchBankierNews } from './bankierNews'
import { isProviderOn, type ProviderSettings } from '@/services/providers'
import type { InsightNewsEntry } from '@/services/claude'
import { daysBefore } from './headlines'

export type { NewsCacheEntry }

// What the AI insight gets, as before #134: the latest 3 titles per holding
// from the last 7 days. The rest is kept for a news view later.
const INSIGHT_HEADLINES = 3
const INSIGHT_DAYS = 7

/** The saved news cut down to what the Overview insight sends to Claude: titles only. */
export function insightHeadlines(entries: NewsCacheEntry[], now: Date = new Date()): InsightNewsEntry[] {
  const oldest = daysBefore(now, INSIGHT_DAYS)
  return entries
    .map((e) => ({
      ticker: e.ticker,
      name: e.name,
      headlines: e.headlines.filter((h) => h.date >= oldest).slice(0, INSIGHT_HEADLINES).map((h) => h.title),
    }))
    .filter((e) => e.headlines.length > 0)
}

export async function fetchNewsHeadlines(
  topHoldings: Pick<Holding, 'ticker' | 'name' | 'exchange' | 'category'>[],
  settings: ProviderSettings,
): Promise<NewsCacheEntry[]> {
  // US headlines come from Yahoo, so they follow its switch.
  const usHoldings = topHoldings.filter(
    (h) => h.ticker && h.exchange === 'US' && isProviderOn(settings, 'yahoo')
  ).map((h) => ({ ticker: h.ticker!, name: h.name }))

  const plHoldings = topHoldings.filter(
    (h) => h.ticker && h.exchange === 'PL'
  ).map((h) => ({ ticker: h.ticker!, name: h.name }))

  const [usNews, plNews] = await Promise.all([
    usHoldings.length > 0 ? fetchYahooNews(usHoldings, settings) : Promise.resolve([]),
    plHoldings.length > 0 ? fetchBankierNews(plHoldings) : Promise.resolve([]),
  ])

  return [...usNews, ...plNews]
}
