import type { NewsCacheEntry } from '@/storage/portfolioStore'

export async function fetchBankierNews(
  holdings: Array<{ ticker: string; name: string }>,
): Promise<NewsCacheEntry[]> {
  if (holdings.length === 0) return []

  const results = await Promise.allSettled(
    holdings.map(async (h) => {
      const url = `/api/bankier/inwestowanie/profile/quote.html?symbol=${encodeURIComponent(h.ticker)}`
      const res = await fetch(url)
      if (!res.ok) return null

      const html = await res.text()
      const headlines = parseBankierNews(html).slice(0, 3)
      if (headlines.length === 0) return null

      return { ticker: h.ticker, name: h.name, headlines } satisfies NewsCacheEntry
    })
  )

  return results
    .filter((r): r is PromiseFulfilledResult<NewsCacheEntry> => r.status === 'fulfilled' && r.value !== null)
    .map((r) => r.value)
}

const NEWS_HEADING = 'Najnowsze informacje'

// Headlines from the "Najnowsze informacje" box on a Bankier quote page: the
// article links in the heading's <section>, past its own header (which holds
// a "Więcej" link). A label inside a link, like Puls Biznesu's "PB", isn't
// part of the headline. No box, no headlines: links from elsewhere on the
// page are the site's menu and footer, not news about the stock (#131).
export function parseBankierNews(html: string): string[] {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const heading = Array.from(doc.querySelectorAll('h2, h3, h4')).find((el) =>
    el.textContent?.includes(NEWS_HEADING)
  )
  const box = heading?.closest('section')
  if (!heading || !box) return []
  const header = heading.closest('header') ?? heading

  const seen = new Set<string>()
  const headlines: string[] = []
  for (const link of Array.from(box.querySelectorAll('a[href]'))) {
    if (header.contains(link)) continue
    const href = link.getAttribute('href') ?? ''
    if (seen.has(href)) continue
    const copy = link.cloneNode(true) as Element
    copy.querySelectorAll('[class*="label"]').forEach((label) => label.remove())
    const text = copy.textContent?.replace(/\s+/g, ' ').trim() ?? ''
    if (text.length <= 10) continue
    seen.add(href)
    headlines.push(text)
  }
  return headlines
}
