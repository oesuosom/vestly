import type { NewsCacheEntry, NewsHeadline } from '@/storage/portfolioStore'
import { isProviderOn, type ProviderSettings } from '@/services/providers'
import { localDateOf } from '@/utils/today'
import { KEEP_HEADLINES, keepRecent, safeLink } from './headlines'

type YahooNewsItem = {
  title: string
  /** Seconds since 1970. */
  providerPublishTime: number
  type: string
  link?: string
  publisher?: string
}

type YahooSearchResponse = {
  news?: YahooNewsItem[]
}

const DELAY_MS = 1200

async function fetchNewsForTicker(
  h: { ticker: string; name: string },
  now: Date,
): Promise<NewsCacheEntry | null> {
  const url = `/api/yahoo/v1/finance/search?q=${encodeURIComponent(h.ticker)}&newsCount=${KEEP_HEADLINES}&quotesCount=0`
  const res = await fetch(url)
  if (!res.ok) return null
  const data = (await res.json()) as { finance?: { result?: YahooSearchResponse[] } } | YahooSearchResponse

  // Yahoo returns either {finance: {result: [...]}} or direct {news: [...]}
  let newsItems: YahooNewsItem[] = []
  if ('finance' in data && data.finance?.result?.[0]?.news) {
    newsItems = data.finance.result[0].news
  } else if ('news' in data && Array.isArray(data.news)) {
    newsItems = data.news as YahooNewsItem[]
  }

  const stories: NewsHeadline[] = newsItems
    .filter((n) => n.type === 'STORY' && typeof n.title === 'string' && Number.isFinite(n.providerPublishTime))
    .sort((a, b) => b.providerPublishTime - a.providerPublishTime)
    .map((n) => ({
      title: n.title.trim(),
      date: localDateOf(new Date(n.providerPublishTime * 1000).toISOString()),
      link: safeLink(n.link),
      source: n.publisher?.trim() || 'Yahoo Finance',
    }))
  // Kept as the source's rule for all of its news (#134); the insight picks
  // its latest 3 from these.
  const headlines = keepRecent(stories, now)

  if (headlines.length === 0) return null

  return { ticker: h.ticker, name: h.name, headlines } satisfies NewsCacheEntry
}

export async function fetchYahooNews(
  holdings: Array<{ ticker: string; name: string }>,
  settings: ProviderSettings,
  now: Date = new Date(),
): Promise<NewsCacheEntry[]> {
  if (holdings.length === 0 || !isProviderOn(settings, 'yahoo')) return []

  const entries: NewsCacheEntry[] = []

  for (let i = 0; i < holdings.length; i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, DELAY_MS))
    try {
      const entry = await fetchNewsForTicker(holdings[i], now)
      if (entry) entries.push(entry)
    } catch {
      // Skip on error; news is non-critical
    }
  }

  return entries
}
