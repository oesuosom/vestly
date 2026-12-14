// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PortfolioProvider, usePortfolio } from '@/context/PortfolioContext'
import { SettingsProvider } from '@/context/SettingsContext'
import { KEYS } from '@/storage/portfolioStore'
import { loadSplitLookups } from '@/storage/splitStorage'
import { resetSplitLookupFailures } from '@/services/market-data/splitLookup'
import { EMaklerImportFlow } from './EMaklerImportFlow'

// #128: an eMakler import of a stock that split after it was bought. 10
// made-up shares bought for 1,000 PLN on 2 Jan, a 2-for-1 split on 6 Jan, and
// 20 held today. Made-up instrument, ticker, amounts and account only.

const NOW = '2026-11-01T00:00:00.000Z'
let portfolio: ReturnType<typeof usePortfolio>

function Spy() {
  const value = usePortfolio()
  useEffect(() => { portfolio = value })
  return null
}

/** eMakler's files are windows-1250; these lines are plain ASCII, so each character is its byte. */
const csv = (name: string, lines: string[]) =>
  new File([Uint8Array.from([...lines.join('\r\n')].map((c) => c.charCodeAt(0)))], name, { type: 'text/csv' })

const HEADER_BLOCK = ['Imie i nazwisko;Jan Example', 'Numer rachunku;00000000000000000000000000', '']
const portfolioFile = () => csv('portfolio.csv', [
  ...HEADER_BLOCK,
  'Papier;Gielda;Liczba dostepna (Blokady);Kurs;Waluta;Wartosc;Waluta',
  'EXAMPLE SA;WWA-GPW;20;55,00;PLN;1100,00;PLN',
])
const ordersFile = () => csv('orders.csv', [
  ...HEADER_BLOCK,
  'Stan;Papier;Gielda;K/S;Liczba zlecona;Liczba zrealizowana;Limit ceny;Walute;Limit aktywacji;Data zlecenia',
  'Zrealizowane;EXAMPLE SA;WWA-GPW;K;10;10;100,00;PLN;;02.01.2026 10:00:00',
])

let splitsAnswer: unknown
const fetchMock = vi.fn(async (input: unknown) => {
  const url = String(input)
  if (url.startsWith('/api/eodhd/splits/EXMP.')) return Response.json(splitsAnswer)
  return new Response('not found', { status: 404 })
})

beforeEach(() => {
  localStorage.clear()
  resetSplitLookupFailures()
  localStorage.setItem(KEYS.VERSION, JSON.stringify({ version: '5.0.0', createdAt: NOW, updatedAt: NOW }))
  localStorage.setItem(KEYS.ACCOUNTS, JSON.stringify([{ id: 'mb', name: 'Broker M', type: 'brokerage', createdAt: NOW, lastUpdated: NOW, holdings: [] }]))
  localStorage.setItem(KEYS.SNAPSHOTS, '[]')
  localStorage.setItem(KEYS.TRANSACTIONS, '[]')
  localStorage.setItem(KEYS.SETTINGS, JSON.stringify({ nbpEnabled: false, priceProvider: { id: 'eodhd', apiKey: 'fake-eodhd', enabled: true } }))
  splitsAnswer = [{ date: '2026-01-06', split: '2.000000/1.000000' }]
  fetchMock.mockClear()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

async function openPreview({ ordersOnly = false } = {}) {
  const files: { file: File; type: 'portfolio' | 'order_history' }[] = [{ file: ordersFile(), type: 'order_history' }]
  if (!ordersOnly) files.unshift({ file: portfolioFile(), type: 'portfolio' })
  render(
    <PortfolioProvider>
      <SettingsProvider>
        <Spy />
        <EMaklerImportFlow accountId="mb" accountName="Broker M" files={files} onComplete={vi.fn()} onBack={vi.fn()} />
      </SettingsProvider>
    </PortfolioProvider>,
  )
  return screen.findByPlaceholderText('e.g. AAA')
}

const example = () => portfolio.accounts[0].holdings.find((h) => h.name === 'EXAMPLE SA')
const confirm = () => fireEvent.click(screen.getByRole('button', { name: 'Confirm Import' }))
const splitCalls = () => fetchMock.mock.calls.filter(([u]) => String(u).startsWith('/api/eodhd/splits/'))

describe('an eMakler import of a stock that split since it was bought (#128)', () => {
  it('with the portfolio file: looks the split up for the typed ticker and saves 20 shares at 50 PLN', async () => {
    fireEvent.change(await openPreview(), { target: { value: 'exmp' } })
    confirm()

    await waitFor(() => expect(example()).toMatchObject({ ticker: 'EXMP', quantity: 20, purchasePrice: 50 }))
    expect(splitCalls()).toHaveLength(1)
    expect(loadSplitLookups().EXMP).toMatchObject({ splits: [{ date: '2026-01-06', ratio: 2 }], from: '2026-01-02' })
    // The order is kept as eMakler recorded it.
    await waitFor(() => expect(portfolio.transactions.find((t) => t.type === 'buy')).toMatchObject({ ticker: 'EXMP', quantity: 10, amountPLN: -1000 }))
  })

  it('with the order history alone: saves 20 shares at 50 PLN', async () => {
    fireEvent.change(await openPreview({ ordersOnly: true }), { target: { value: 'EXMP' } })
    confirm()

    await waitFor(() => expect(example()).toMatchObject({ quantity: 20, purchasePrice: 50 }))
  })

  it('the preview shows the cost per share held today once the typed ticker’s split is found', async () => {
    const ticker = await openPreview({ ordersOnly: true })
    const row = ticker.closest('tr')!
    expect(within(row).getByText('10')).toBeTruthy()
    expect(within(row).getByText('100 PLN')).toBeTruthy()

    fireEvent.change(ticker, { target: { value: 'EXMP' } })
    fireEvent.blur(ticker)

    expect(await within(row).findByText('50 PLN')).toBeTruthy()
    expect(within(row).getByText('20')).toBeTruthy()
    // Confirming doesn't ask again.
    confirm()
    await waitFor(() => expect(example()).toMatchObject({ quantity: 20, purchasePrice: 50 }))
    expect(splitCalls()).toHaveLength(1)
  })

  it('a stock without a split imports as before', async () => {
    splitsAnswer = []
    fireEvent.change(await openPreview(), { target: { value: 'EXMP' } })
    confirm()

    await waitFor(() => expect(example()).toMatchObject({ quantity: 20, purchasePrice: 100 }))
  })
})

describe('an eMakler order history for a holding already held (#175)', () => {
  it('shows the holding’s category as the rest of the app writes it: “ETF”', async () => {
    localStorage.setItem(KEYS.ACCOUNTS, JSON.stringify([{
      id: 'mb', name: 'Broker M', type: 'brokerage', createdAt: NOW, lastUpdated: NOW,
      holdings: [{
        id: 'h1', accountId: 'mb', name: 'EXAMPLE SA', ticker: 'EXMP', exchange: 'PL', category: 'etf',
        quantity: 20, purchasePrice: 50, currentPrice: 55, purchaseDate: '2026-01-02', createdAt: NOW, updatedAt: NOW,
      }],
    }]))
    render(
      <PortfolioProvider>
        <SettingsProvider>
          <EMaklerImportFlow accountId="mb" accountName="Broker M" files={[{ file: ordersFile(), type: 'order_history' }]} onComplete={vi.fn()} onBack={vi.fn()} />
        </SettingsProvider>
      </PortfolioProvider>,
    )
    // With the order history alone, a held stock's row shows the holding as it stands.
    const row = (await screen.findByText('EXAMPLE SA')).closest('tr')!
    expect(within(row).getByText('ETF')).toBeTruthy()
  })
})
