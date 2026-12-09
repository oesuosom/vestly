// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '@/types'
import { buildInsightPrompt, type InsightInput } from '@/services/claude'
import { fetchNewsHeadlines } from '@/services/news'
import { fetchBankierNews, parseBankierNews } from './bankierNews'

// #131: pages shaped like a company's news page on Bankier. Made-up headlines,
// links and dates.
const SIDEBAR = `
  <aside><h2>Najnowsze</h2><ul class="m-sidebar-news">
    <li><div class="m-sidebar-news__date-time">2026-12-09 10:00</div><a href="/wiadomosc/frank-1.html">Kurs franka spada po decyzji banku centralnego</a></li>
    <li><div class="m-sidebar-news__date-time">2026-12-09 08:15</div><a href="/wiadomosc/paliwa-2.html">Ceny paliw na stacjach znowu w górę</a></li>
  </ul></aside>`
const item = (href: string, dateTime: string, title: string) => `
  <li class="m-listing-article-list__item">
    <a class="m-listing-article-list__anchor" href="${href}">
      <picture class="a-image"><img class="a-image__img" src="/example.jpg"></picture>
      <div class="m-listing-article-list__text">
        <div class="m-listing-article-list__date-time">${dateTime}</div>
        <div class="m-listing-article-list__title">${title}</div>
        <div class="m-listing-article-list__lead">Krótki wstęp do artykułu, który nie jest częścią nagłówka.</div>
      </div>
    </a>
  </li>`
const LIST = `
  <section class="o-listing-article-list-box">
    <ul class="m-listing-article-list">
      ${item('/wiadomosc/fabryka-1.html', '2026-12-08 09:35', 'Przykład SA otwiera nową fabrykę pod Poznaniem')}
      ${item('https://www.example.pl/wyniki-2', '2026-12-06 13:56', '<span class="m-listing-article-list__title-label">PB</span>Przykład SA pokazał wyniki za trzeci kwartał')}
      ${item('/wiadomosc/fabryka-1.html', '2026-12-06 12:00', 'Przykład SA otwiera nową fabrykę pod Poznaniem')}
      ${item('/wiadomosc/dywidenda-3.html', '2026-12-03 12:20', 'Zarząd Przykład SA proponuje wyższą dywidendę')}
      ${item('/wiadomosc/umowa-4.html', '2026-12-02 10:31', 'Przykład SA podpisał umowę z nowym klientem')}
      ${item('/wiadomosc/prezes-5.html', '2026-11-20 16:32', 'Przykład SA zmienia prezesa zarządu')}
    </ul>
  </section>`
const page = (body: string) => `<!doctype html><html><head><title>Przykład SA - wiadomości</title></head><body><main><h1>Przykład SA - wiadomości</h1>${body}</main>${SIDEBAR}</body></html>`

const okPage = (body = LIST) => vi.fn(async (..._args: unknown[]) => new Response(page(body), { status: 200 }))
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('parseBankierNews (#131)', () => {
  it('reads each headline with its date, without the lead, the label or the general news', () => {
    expect(parseBankierNews(page(LIST))).toEqual([
      { title: 'Przykład SA otwiera nową fabrykę pod Poznaniem', date: '2026-12-08' },
      { title: 'Przykład SA pokazał wyniki za trzeci kwartał', date: '2026-12-06' },
      { title: 'Zarząd Przykład SA proponuje wyższą dywidendę', date: '2026-12-03' },
      { title: 'Przykład SA podpisał umowę z nowym klientem', date: '2026-12-02' },
      { title: 'Przykład SA zmienia prezesa zarządu', date: '2026-11-20' },
    ])
  })

  it('gives no headlines without the article list, never the general news', () => {
    expect(parseBankierNews(page('<p>Brak wiadomości</p>'))).toEqual([])
  })

  it('skips an item without a date', () => {
    const undated = LIST.replace('<div class="m-listing-article-list__date-time">2026-12-08 09:35</div>', '')
    expect(parseBankierNews(page(undated)).map((n) => n.date)).toEqual(['2026-12-06', '2026-12-06', '2026-12-03', '2026-12-02', '2026-11-20'])
  })
})

describe('fetchBankierNews (#131)', () => {
  it('asks for the company news page and keeps the latest 3 from the last 7 days', async () => {
    const fetchMock = okPage()
    vi.stubGlobal('fetch', fetchMock)
    const entries = await fetchBankierNews([{ ticker: 'PRZK', name: 'Przykład SA' }], new Date('2026-12-09T12:00:00Z'))

    expect(fetchMock).toHaveBeenCalledWith('/api/bankier/gielda/notowania/akcje/PRZK/wiadomosci')
    expect(entries).toEqual([{
      ticker: 'PRZK',
      name: 'Przykład SA',
      headlines: [
        'Przykład SA otwiera nową fabrykę pod Poznaniem',
        'Przykład SA pokazał wyniki za trzeci kwartał',
        'Zarząd Przykład SA proponuje wyższą dywidendę',
      ],
    }])
  })

  it('counts the day 7 days ago and leaves out anything older', async () => {
    vi.stubGlobal('fetch', okPage())
    const [entry] = await fetchBankierNews([{ ticker: 'PRZK', name: 'Przykład SA' }], new Date('2026-12-13T12:00:00Z'))
    expect(entry.headlines).toEqual([
      'Przykład SA otwiera nową fabrykę pod Poznaniem',
      'Przykład SA pokazał wyniki za trzeci kwartał',
    ])
  })

  it('leaves out a stock with no news in the last 7 days', async () => {
    vi.stubGlobal('fetch', okPage())
    expect(await fetchBankierNews([{ ticker: 'PRZK', name: 'Przykład SA' }], new Date('2026-12-20T12:00:00Z'))).toEqual([])
  })

  it('leaves out a stock whose page has no article list or fails to load', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) =>
      url.includes('/PRZK/')
        ? new Response(page('<p>Brak wiadomości</p>'), { status: 200 })
        : new Response('Not found', { status: 404 })
    ))
    const now = new Date('2026-12-09T12:00:00Z')
    expect(await fetchBankierNews([{ ticker: 'PRZK', name: 'Przykład SA' }, { ticker: 'BRAK', name: 'Brak SA' }], now)).toEqual([])
  })
})

describe('the AI insight gets Bankier headlines (#131)', () => {
  it('lists them under the Polish holding in the prompt', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-09T12:00:00Z'))
    vi.stubGlobal('fetch', okPage())
    const news = await fetchNewsHeadlines(
      [{ ticker: 'PRZK', name: 'Przykład SA', exchange: 'PL', category: 'stock' }],
      DEFAULT_SETTINGS,
    )
    const input: InsightInput = {
      totalValue: 10_000, delta: 100, deltaPercent: 1, period: 'this week',
      currentAllocation: { bonds: 0, stocks: 100, cash: 0, crypto: 0 },
      unrealizedPnL: 100, realizedPnL: 0, topHoldings: [], upcomingDividends: [], newsHeadlines: news,
    }

    expect(buildInsightPrompt(input)).toContain([
      'Recent news headlines:',
      'Przykład SA:',
      '  • "Przykład SA otwiera nową fabrykę pod Poznaniem"',
      '  • "Przykład SA pokazał wyniki za trzeci kwartał"',
      '  • "Zarząd Przykład SA proponuje wyższą dywidendę"',
    ].join('\n'))
  })
})
