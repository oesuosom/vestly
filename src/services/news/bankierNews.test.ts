// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '@/types'
import { buildInsightPrompt, type InsightInput } from '@/services/claude'
import { fetchNewsHeadlines } from '@/services/news'
import { fetchBankierNews, parseBankierNews } from './bankierNews'

// #131: pages shaped like a Bankier quote page. Made-up headlines and links.
const MENU = `
  <nav><ul>
    <li><a href="/inwestowanie">Inwestowanie bez tajemnic dla każdego</a></li>
    <li><a href="/narzedzia">Narzędzia i kalkulatory dla oszczędzających</a></li>
  </ul></nav>`
const FOOTER = `
  <footer><ul><li><a href="/kontakt">Kontakt z redakcją i reklama w serwisie</a></li></ul></footer>`
const item = (href: string, title: string) => `
  <li class="m-link-with-image-list__item">
    <a class="m-link-with-image-list__anchor" href="${href}">
      <picture class="a-image"><img class="a-image__img" src="/example.jpg"></picture>
      <div class="m-link-with-image-list__text"><span class="m-link-with-image-list__title">${title}</span></div>
    </a>
  </li>`
const NEWS_BOX = `
  <section class="o-quotes-profile-news-box -main">
    <header class="m-heading-with-links">
      <h2 class="a-heading">Najnowsze informacje</h2>
      <ul class="m-heading-with-links__list">
        <li class="m-heading-with-links__item"><a href="/gielda/notowania/akcje/PRZK/wiadomosci">Więcej</a></li>
      </ul>
    </header>
    <ul class="m-link-with-image-list">
      ${item('https://www.bankier.pl/wiadomosc/przyklad-otwiera-nowa-fabryke-1.html', 'Przykład SA otwiera nową fabrykę pod Poznaniem')}
      ${item('https://www.example.pl/przyklad-wyniki-2', '<span class="m-listing-article-list__title-label">PB</span>Przykład SA pokazał wyniki za trzeci kwartał')}
      ${item('https://www.bankier.pl/wiadomosc/przyklad-otwiera-nowa-fabryke-1.html', 'Przykład SA otwiera nową fabrykę pod Poznaniem')}
      ${item('https://www.bankier.pl/wiadomosc/przyklad-dywidenda-3.html', 'Zarząd Przykład SA proponuje wyższą dywidendę')}
      ${item('https://www.bankier.pl/wiadomosc/przyklad-umowa-4.html', 'Przykład SA podpisał umowę z nowym klientem')}
    </ul>
  </section>`
const page = (body: string) => `<!doctype html><html><head><title>Przykład SA</title></head><body>${MENU}<main>${body}</main>${FOOTER}</body></html>`

const fetchMock = vi.fn(async (..._args: unknown[]) => new Response(page(NEWS_BOX), { status: 200 }))
afterEach(() => {
  vi.unstubAllGlobals()
  fetchMock.mockClear()
})

describe('parseBankierNews (#131)', () => {
  it('reads the headlines in the news box, not its Więcej link', () => {
    expect(parseBankierNews(page(NEWS_BOX))).toEqual([
      'Przykład SA otwiera nową fabrykę pod Poznaniem',
      'Przykład SA pokazał wyniki za trzeci kwartał',
      'Zarząd Przykład SA proponuje wyższą dywidendę',
      'Przykład SA podpisał umowę z nowym klientem',
    ])
  })

  it('leaves a source label like "PB" out of the headline', () => {
    const headlines = parseBankierNews(page(NEWS_BOX))
    expect(headlines).toContain('Przykład SA pokazał wyniki za trzeci kwartał')
    expect(headlines.some((h) => h.startsWith('PB'))).toBe(false)
  })

  it('gives no headlines without the news box, never menu or footer links', () => {
    expect(parseBankierNews(page('<h1>Przykład SA</h1><p>Notowania</p>'))).toEqual([])
  })

  it('gives no headlines when the heading has no section around it', () => {
    const loose = NEWS_BOX.replace('<section class="o-quotes-profile-news-box -main">', '<div>').replace('</section>', '</div>')
    expect(parseBankierNews(page(loose))).toEqual([])
  })

  it('gives no headlines from an empty news box', () => {
    const empty = NEWS_BOX.replace(/<ul class="m-link-with-image-list">[\s\S]*<\/ul>/, '<ul class="m-link-with-image-list"></ul>')
    expect(parseBankierNews(page(empty))).toEqual([])
  })
})

describe('fetchBankierNews (#131)', () => {
  it('keeps the first 3 headlines for each stock', async () => {
    vi.stubGlobal('fetch', fetchMock)
    const entries = await fetchBankierNews([{ ticker: 'PRZK', name: 'Przykład SA' }])

    expect(fetchMock).toHaveBeenCalledWith('/api/bankier/inwestowanie/profile/quote.html?symbol=PRZK')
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

  it('leaves out a stock whose page has no news box or fails to load', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) =>
      url.endsWith('PRZK')
        ? new Response(page('<p>Brak informacji</p>'), { status: 200 })
        : new Response('Not found', { status: 404 })
    ))
    expect(await fetchBankierNews([{ ticker: 'PRZK', name: 'Przykład SA' }, { ticker: 'BRAK', name: 'Brak SA' }])).toEqual([])
  })
})

describe('the AI insight gets Bankier headlines (#131)', () => {
  it('lists them under the Polish holding in the prompt', async () => {
    vi.stubGlobal('fetch', fetchMock)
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
