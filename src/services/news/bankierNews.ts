import type { NewsCacheEntry, NewsHeadline } from '@/storage/portfolioStore'
import { keepRecent, safeLink } from './headlines'

const BANKIER = 'https://www.bankier.pl'
const SOURCE = 'Bankier.pl'

export async function fetchBankierNews(
  holdings: Array<{ ticker: string; name: string }>,
  now: Date = new Date(),
): Promise<NewsCacheEntry[]> {
  if (holdings.length === 0) return []

  const results = await Promise.allSettled(
    holdings.map(async (h) => {
      // The company's own news page (Bankier takes the GPW ticker here, e.g.
      // PKN for Orlen): about 270 KB, against 2.2 MB for its quote page (#131).
      const url = `/api/bankier/gielda/notowania/akcje/${encodeURIComponent(h.ticker)}/wiadomosci`
      const res = await fetch(url)
      if (!res.ok) return null

      // Kept as the source's rule for all of its news (#134); the insight
      // picks its latest 3 from these.
      const headlines = keepRecent(parseBankierNews(await res.text()), now)
      if (headlines.length === 0) return null

      return { ticker: h.ticker, name: h.name, headlines } satisfies NewsCacheEntry
    })
  )

  return results
    .filter((r): r is PromiseFulfilledResult<NewsCacheEntry> => r.status === 'fulfilled' && r.value !== null)
    .map((r) => r.value)
}

// Headlines from the article list on a company's Bankier news page, newest
// first as the page has them. Each item has its own date, title and link; the
// link around them also holds a lead paragraph, which isn't part of the
// headline, and a label inside the title (like "PB" or "SCAMMING OUT") isn't
// either. Bankier's own links are relative, so they're made full (#134).
// The page's other dated lists are Bankier's general news, not the company's,
// so anything outside the article list is ignored: no list, no headlines (#131).
export function parseBankierNews(html: string): NewsHeadline[] {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const items = doc.querySelectorAll('.m-listing-article-list .m-listing-article-list__item')

  const seen = new Set<string>()
  const headlines: NewsHeadline[] = []
  for (const item of Array.from(items)) {
    const date = item.querySelector('.m-listing-article-list__date-time')?.textContent?.trim().match(/^\d{4}-\d{2}-\d{2}/)?.[0]
    const titleEl = item.querySelector('.m-listing-article-list__title')
    if (!date || !titleEl) continue
    const copy = titleEl.cloneNode(true) as Element
    copy.querySelectorAll('[class*="label"]').forEach((label) => label.remove())
    const title = copy.textContent?.replace(/\s+/g, ' ').trim() ?? ''
    const href = item.querySelector('a[href]')?.getAttribute('href')
    const key = href ?? title
    if (title.length <= 10 || seen.has(key)) continue
    seen.add(key)
    headlines.push({ title, date, link: safeLink(href, BANKIER), source: SOURCE })
  }
  return headlines
}
