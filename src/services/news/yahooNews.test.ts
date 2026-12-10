// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '@/types'
import { getNewsCache, saveNewsCache } from '@/storage/portfolioStore'
import { insightHeadlines } from '@/services/news'
import { fetchYahooNews } from './yahooNews'
import { safeLink } from './headlines'

// #134: Yahoo search answers with made-up stories, links and publishers.
const NOW = new Date('2026-12-09T12:00:00Z')
const at = (iso: string) => Math.floor(new Date(iso).getTime() / 1000)
const story = (title: string, iso: string, extra: Record<string, unknown> = {}) => ({
  uuid: title, title, type: 'STORY', providerPublishTime: at(iso),
  link: `https://finance.yahoo.com/m/${encodeURIComponent(title)}`, publisher: 'Example Wire', ...extra,
})

function answer(news: unknown[]) {
  return vi.fn(async (..._args: unknown[]) => new Response(JSON.stringify({ news }), { status: 200 }))
}

afterEach(() => vi.unstubAllGlobals())

describe('fetchYahooNews (#134)', () => {
  it('asks for 10 stories and keeps each with its date, link and publisher, newest first', async () => {
    const fetchMock = answer([
      story('Example Corp beats estimates', '2026-12-05T15:00:00Z'),
      story('Example Corp names a new CFO', '2026-12-08T09:00:00Z', { publisher: 'Reuters' }),
      { uuid: 'v', title: 'Example Corp video', type: 'VIDEO', providerPublishTime: at('2026-12-08T10:00:00Z') },
      story('Example Corp without a publisher', '2026-12-01T12:00:00Z', { publisher: undefined }),
    ])
    vi.stubGlobal('fetch', fetchMock)
    const entries = await fetchYahooNews([{ ticker: 'EXMP', name: 'Example Corp' }], DEFAULT_SETTINGS, NOW)

    expect(fetchMock).toHaveBeenCalledWith('/api/yahoo/v1/finance/search?q=EXMP&newsCount=10&quotesCount=0')
    expect(entries).toEqual([{
      ticker: 'EXMP',
      name: 'Example Corp',
      headlines: [
        { title: 'Example Corp names a new CFO', date: '2026-12-08', link: 'https://finance.yahoo.com/m/Example%20Corp%20names%20a%20new%20CFO', source: 'Reuters' },
        { title: 'Example Corp beats estimates', date: '2026-12-05', link: 'https://finance.yahoo.com/m/Example%20Corp%20beats%20estimates', source: 'Example Wire' },
        { title: 'Example Corp without a publisher', date: '2026-12-01', link: 'https://finance.yahoo.com/m/Example%20Corp%20without%20a%20publisher', source: 'Yahoo Finance' },
      ],
    }])
  })

  it('keeps at most 10 from the last 30 days, and a story without a safe link with no link', async () => {
    const stories = Array.from({ length: 12 }, (_, i) => story(`Example Corp story ${i + 1}`, `2026-12-${String(9 - (i % 9)).padStart(2, '0')}T08:00:00Z`))
    stories.push(story('Example Corp old story', '2026-11-01T08:00:00Z'))
    stories[0] = { ...stories[0], link: 'javascript:alert(1)' }
    vi.stubGlobal('fetch', answer(stories))
    const [entry] = await fetchYahooNews([{ ticker: 'EXMP', name: 'Example Corp' }], DEFAULT_SETTINGS, NOW)

    expect(entry.headlines).toHaveLength(10)
    expect(entry.headlines.some((h) => h.title === 'Example Corp old story')).toBe(false)
    expect(entry.headlines.find((h) => h.title === 'Example Corp story 1')?.link).toBeNull()
  })

  it('gives the insight the latest 3 from the last 7 days, titles only', async () => {
    vi.stubGlobal('fetch', answer([
      story('Example Corp one', '2026-12-08T09:00:00Z'),
      story('Example Corp two', '2026-12-07T09:00:00Z'),
      story('Example Corp three', '2026-12-06T09:00:00Z'),
      story('Example Corp four', '2026-12-05T09:00:00Z'),
      story('Example Corp older', '2026-11-25T09:00:00Z'),
    ]))
    const news = await fetchYahooNews([{ ticker: 'EXMP', name: 'Example Corp' }], DEFAULT_SETTINGS, NOW)

    expect(news[0].headlines).toHaveLength(5)
    expect(insightHeadlines(news, NOW)).toEqual([
      { ticker: 'EXMP', name: 'Example Corp', headlines: ['Example Corp one', 'Example Corp two', 'Example Corp three'] },
    ])
  })
})

describe('safeLink (#134)', () => {
  it('keeps http(s) links, makes relative ones full, and drops anything else', () => {
    expect(safeLink('/wiadomosc/a-1.html', 'https://www.bankier.pl')).toBe('https://www.bankier.pl/wiadomosc/a-1.html')
    expect(safeLink('https://www.example.pl/a')).toBe('https://www.example.pl/a')
    expect(safeLink('http://www.example.pl/a')).toBe('http://www.example.pl/a')
    expect(safeLink('javascript:alert(1)', 'https://www.bankier.pl')).toBeNull()
    expect(safeLink('data:text/html,hi')).toBeNull()
    expect(safeLink('/relative-without-base')).toBeNull()
    expect(safeLink(undefined)).toBeNull()
  })
})

describe('getNewsCache (#134)', () => {
  beforeEach(() => localStorage.clear())

  it('reads news saved with dates, links and sources', () => {
    const cache = { cachedAt: NOW.toISOString(), entries: [{ ticker: 'EXMP', name: 'Example Corp', headlines: [{ title: 'Example Corp one', date: '2026-12-08', link: null, source: 'Reuters' }] }] }
    saveNewsCache(cache)
    expect(getNewsCache()).toEqual(cache)
  })

  it('treats news saved as titles only, before #134, as none, so it is fetched again', () => {
    localStorage.setItem('ft_news_cache', JSON.stringify({ cachedAt: NOW.toISOString(), entries: [{ ticker: 'EXMP', name: 'Example Corp', headlines: ['Example Corp one'] }] }))
    expect(getNewsCache()).toBeNull()
  })
})
