// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Account, type Holding } from '@/types'
import { saveHistoricalPricesCache } from '@/storage/historicalPriceStorage'
import { OpenSettingsContext } from '@/features/settings/openSettings'
import { AccountDetail } from '@/pages/AccountDetail'
import { Overview } from '@/pages/Overview'

// #126, on the pages: Yahoo refused the price history with EODHD off (the
// defaults). Synthetic data only.
const now = '2026-01-01T00:00:00.000Z'
const stock = (id: string, name: string, ticker: string): Holding => ({
  id, accountId: 'a1', name, ticker, exchange: 'PL', category: 'stock',
  quantity: 10, purchasePrice: 100, currentPrice: 110, purchaseDate: '2026-01-02', createdAt: now, updatedAt: now,
})
const bond: Holding = {
  id: 'b1', accountId: 'a1', name: 'Bond', category: 'bond',
  quantity: 10, purchasePrice: 100, currentPrice: 100, purchaseDate: '2026-01-02', createdAt: now, updatedAt: now,
}
let holdings: Holding[]

vi.mock('@/context/SettingsContext', () => ({ useSettings: () => DEFAULT_SETTINGS }))
vi.mock('@/context/PortfolioContext', () => ({
  usePortfolio: () => ({
    accounts: [{ id: 'a1', name: 'Test Broker', type: 'brokerage', createdAt: now, lastUpdated: now, holdings } satisfies Account],
    snapshots: [], transactions: [], isLoading: false,
    replaceAccounts: vi.fn(), addAccount: vi.fn(), updateAccount: vi.fn(), deleteAccount: vi.fn(),
    addHolding: vi.fn(), updateHolding: vi.fn(), applyPrices: vi.fn(),
  }),
}))
vi.mock('@/components/charts/PortfolioAreaChart', () => ({ PortfolioAreaChart: () => <div data-testid="chart" /> }))

const fetchMock = vi.fn(async (..._args: unknown[]) => new Response('Too Many Requests', { status: 429 }))
const openSettings = vi.fn()

function saveRefused(...ids: string[]) {
  const fetchedAt = new Date()
  saveHistoricalPricesCache({
    histories: [
      ...ids.map((holdingId) => ({ holdingId, prices: [], refusedBy: 'yahoo' as const })),
      { holdingId: 'b1', prices: [{ date: '2026-01-02', pricePLN: 100 }] },
    ],
    fetchedAt: fetchedAt.toISOString(),
    expiresAt: new Date(fetchedAt.getTime() + 7 * 864e5).toISOString(),
    providers: 'yahoo,nbp,coingecko',
  })
}

beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  fetchMock.mockClear()
  openSettings.mockClear()
})
const flush = () => act(() => new Promise((r) => setTimeout(r, 20)))

const pages = {
  'account page': () => (
    <MemoryRouter initialEntries={['/accounts/test-broker']}>
      <Routes><Route path="/accounts/:accountSlug" element={<AccountDetail />} /></Routes>
    </MemoryRouter>
  ),
  Overview: () => <MemoryRouter><Overview /></MemoryRouter>,
}
const renderPage = (page: () => React.ReactNode) =>
  render(<OpenSettingsContext.Provider value={openSettings}>{page()}</OpenSettingsContext.Provider>)

describe.each(Object.entries(pages))('%s: Yahoo refused the price history (#126)', (_name, page) => {
  it('says Yahoo is refusing requests, and the button opens Market data', async () => {
    holdings = [stock('s1', 'Przykład SA', 'PRZK')]
    saveRefused('s1')
    renderPage(page)
    await flush()

    expect(screen.getByText('Yahoo Finance is refusing requests')).toBeTruthy()
    expect(screen.getByText(/An EODHD key in Market data gets around it\./)).toBeTruthy()
    expect(screen.queryByText("Couldn't load price history")).toBeNull()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Open Market data' }))
    expect(openSettings).toHaveBeenCalledWith('market-data')
    // No history was refetched on its own (Overview may refresh today's prices).
    const history = fetchMock.mock.calls.map(([u]) => String(u)).filter((u) => u.includes('period1=') || u.includes('market_chart'))
    expect(history).toEqual([])
  })

  it('names Yahoo in the pill when it refused some holdings', async () => {
    holdings = [stock('s1', 'Przykład SA', 'PRZK'), bond]
    saveRefused('s1')
    renderPage(page)
    await flush()

    expect(screen.getByTestId('chart')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toBe("Przykład SA isn't in this chart: Yahoo Finance refused the request.")
  })
})
