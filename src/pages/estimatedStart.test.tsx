// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addDays, format, parseISO } from 'date-fns'
import { DEFAULT_SETTINGS, type Account, type Holding, type HoldingPricePoint } from '@/types'
import { saveHistoricalPricesCache } from '@/storage/historicalPriceStorage'
import { historyProviderSignature } from '@/services/market-data/yahooHistorical'
import { AccountDetail } from '@/pages/AccountDetail'
import { Overview } from '@/pages/Overview'

// Synthetic data only. A stock with market prices and a coin bought on 10 Jan 2025
// whose price history starts on 2 Jun 2025: ALL starts on an estimated value, 1M doesn't.
const TODAY = '2026-05-15'
const now = `${TODAY}T12:00:00.000Z`
const PURCHASE = '2025-01-10'
const holding = (fields: Partial<Holding> & Pick<Holding, 'id' | 'name' | 'category'>): Holding => ({
  accountId: 'a1', quantity: 1, purchasePrice: 1000, currentPrice: 1000, purchaseDate: PURCHASE,
  createdAt: now, updatedAt: now, ...fields,
})
const stock = holding({ id: 'stock', name: 'Demo Stock', ticker: 'DEMO', exchange: 'PL', currency: 'PLN', category: 'stock', quantity: 10, purchasePrice: 100, currentPrice: 100 })
const coin = holding({ id: 'coin', name: 'Bitcoin', ticker: 'BTC', exchange: 'CC', category: 'crypto', currentPrice: 1500 })
const account: Account = { id: 'a1', name: 'Demo Broker', type: 'brokerage', createdAt: now, lastUpdated: now, holdings: [stock, coin] }

function daily(start: string, from: number, to: number): HoldingPricePoint[] {
  const out: HoldingPricePoint[] = []
  for (let d = parseISO(start); format(d, 'yyyy-MM-dd') < TODAY; d = addDays(d, 1)) out.push({ date: format(d, 'yyyy-MM-dd'), pricePLN: from })
  out.at(-1)!.pricePLN = to
  return out
}

vi.mock('@/context/SettingsContext', () => ({ useSettings: () => DEFAULT_SETTINGS }))
vi.mock('@/context/PortfolioContext', () => ({
  usePortfolio: () => ({
    accounts: [account], snapshots: [], transactions: [], isLoading: false,
    replaceAccounts: vi.fn(), addAccount: vi.fn(), updateAccount: vi.fn(), deleteAccount: vi.fn(),
    addHolding: vi.fn(), updateHolding: vi.fn(), applyPrices: vi.fn(),
  }),
}))

beforeEach(() => {
  localStorage.clear()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(now))
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 503 })))
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  saveHistoricalPricesCache({
    histories: [
      { holdingId: 'stock', prices: daily(PURCHASE, 100, 100), currency: 'PLN' },
      { holdingId: 'coin', prices: daily('2025-06-02', 1000, 1500) },
    ],
    fetchedAt: now,
    expiresAt: new Date(new Date(now).getTime() + 7 * 864e5).toISOString(),
    providers: historyProviderSignature(DEFAULT_SETTINGS),
  })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
const flush = () => act(() => new Promise((r) => setTimeout(r, 20)))

async function renderOverview() {
  render(<MemoryRouter><Overview /></MemoryRouter>)
  await flush()
  return document.body
}
async function renderAccount() {
  render(
    <MemoryRouter initialEntries={['/accounts/demo-broker']}>
      <Routes><Route path="/accounts/:accountSlug" element={<AccountDetail />} /></Routes>
    </MemoryRouter>,
  )
  await flush()
  return screen.getByRole('button', { name: 'Refresh prices' }).closest('.rounded-xl') as HTMLElement
}
function label(scope: HTMLElement) {
  const since = within(scope).getByText(/^since /)
  return { since: since.textContent, change: since.previousElementSibling?.textContent ?? null }
}

describe.each([
  { page: 'Overview', renderPage: renderOverview },
  { page: 'account page', renderPage: renderAccount },
])('$page: the change says when it starts on an estimate', ({ renderPage }) => {
  it('ALL starts at the purchase, before the coin has prices: "≈ …" and "· estimated start"', async () => {
    const scope = await renderPage()
    fireEvent.click(within(scope).getByRole('button', { name: 'ALL' }))
    const { since, change } = label(scope)
    expect(since).toBe('since 10 Jan 2025 · estimated start')
    // 2 000 then (stock 1 000 + coin bought for 1 000), 2 500 today.
    expect(change).toMatch(/^≈ \+500 PLN \(\+25,0+%\)$/)
  })

  it('1M starts on a priced day: unchanged', async () => {
    const scope = await renderPage()
    fireEvent.click(within(scope).getByRole('button', { name: '1M' }))
    const { since, change } = label(scope)
    expect(since).toBe('since 15 Apr 2026')
    expect(change).not.toMatch(/≈/)
  })
})
