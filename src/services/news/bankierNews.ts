import type { NewsCacheEntry } from '@/storage/portfolioStore'
import { localDateOf } from '@/utils/today'

/** One headline from a company's news page on Bankier, with the day it was published. */
export type BankierHeadline = {
  title: string
  /** `YYYY-MM-DD`, as the page shows it (Polish time). */
  date: string
}

// The same rule as Yahoo's headlines: the latest 3 from the last 7 days.
const MAX_HEADLINES = 3
const MAX_AGE_DAYS = 7

export async function fetchBankierNews(
  holdings: Array<{ ticker: string; name: string }>,
  now: Date = new Date(),
): Promise<NewsCacheEntry[]> {
  if (holdings.length === 0) return []
  const oldest = localDateOf(new Date(now.getTime() - MAX_AGE_DAYS * 86_400_000).toISOString())

  const results = await Promise.allSettled(
    holdings.map(async (h) => {
      // The company's own news page (Bankier takes the GPW ticker here, e.g.
      // PKN for Orlen): about 270 KB, against 2.2 MB for its quote page (#131).
      const url = `/api/bankier/gielda/notowania/akcje/${encodeURIComponent(h.ticker)}/wiadomosci`
      const res = await fetch(url)
      if (!res.ok) return null

      const headlines = parseBankierNews(await res.text())
        .filter((n) => n.date >= oldest)
        .sort((a, b) => b.date.localeCompare(a.date))
        .slice(0, MAX_HEADLINES)
        .map((n) => n.title)
      if (headlines.length === 0) return null

      return { ticker: h.ticker, name: h.name, headlines } satisfies NewsCacheEntry
    })
  )

  return results
    .filter((r): r is PromiseFulfilledResult<NewsCacheEntry> => r.status === 'fulfilled' && r.value !== null)
    .map((r) => r.value)
}

// Headlines from the article list on a company's Bankier news page, newest
// first as the page has them. Each item has its own date and title; the link
// around them also holds a lead paragraph, which isn't part of the headline,
// and a label inside the title (like "PB" or "SCAMMING OUT") isn't either.
// The page's other dated lists are Bankier's general news, not the company's,
// so anything outside the article list is ignored: no list, no headlines (#131).
export function parseBankierNews(html: string): BankierHeadline[] {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const items = doc.querySelectorAll('.m-listing-article-list .m-listing-article-list__item')

  const seen = new Set<string>()
  const headlines: BankierHeadline[] = []
  for (const item of Array.from(items)) {
    const date = item.querySelector('.m-listing-article-list__date-time')?.textContent?.trim().match(/^\d{4}-\d{2}-\d{2}/)?.[0]
    const titleEl = item.querySelector('.m-listing-article-list__title')
    if (!date || !titleEl) continue
    const copy = titleEl.cloneNode(true) as Element
    copy.querySelectorAll('[class*="label"]').forEach((label) => label.remove())
    const title = copy.textContent?.replace(/\s+/g, ' ').trim() ?? ''
    const key = item.querySelector('a[href]')?.getAttribute('href') ?? title
    if (title.length <= 10 || seen.has(key)) continue
    seen.add(key)
    headlines.push({ title, date })
  }
  return headlines
}
