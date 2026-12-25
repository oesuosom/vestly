/** Shared setup for tests of Overview and the account page on a made-up portfolio. */
import { act, cleanup, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, vi } from 'vitest'
import type { usePortfolio } from '@/context/PortfolioContext'
import { AccountDetail } from '@/pages/AccountDetail'
import { Overview } from '@/pages/Overview'

/** What `usePortfolio` returns in a test that mocks it: this data, and actions that do nothing. */
export const stubPortfolio = (data: Partial<ReturnType<typeof usePortfolio>>) => ({
  snapshots: [], transactions: [],
  replaceAccounts: vi.fn(), addAccount: vi.fn(), updateAccount: vi.fn(), deleteAccount: vi.fn(),
  addHolding: vi.fn(), updateHolding: vi.fn(), applyPrices: vi.fn(),
  ...data,
})

export const overviewPage = () => <MemoryRouter><Overview /></MemoryRouter>
export const accountPage = (slug = 'test-broker') => (
  <MemoryRouter initialEntries={[`/accounts/${slug}`]}>
    <Routes><Route path="/accounts/:accountSlug" element={<AccountDetail />} /></Routes>
  </MemoryRouter>
)
export const pages = { 'account page': () => accountPage(), Overview: overviewPage }

/** Lets what the page started on opening finish. */
export const flush = () => act(() => new Promise((r) => setTimeout(r, 20)))

export async function renderOverview() {
  render(overviewPage())
  await flush()
  return document.body
}

/** Renders the account page and returns its value + chart card: the one with the Refresh prices button. */
export async function renderAccount(slug?: string) {
  render(accountPage(slug))
  await flush()
  return screen.getByRole('button', { name: 'Refresh prices' }).closest('.rounded-xl') as HTMLElement
}

/** The "since …" label and the change next to it. */
export function changeLabel(scope: HTMLElement) {
  const since = within(scope).getByText(/^since /)
  return { since: since.textContent, change: since.previousElementSibling?.textContent ?? null }
}

/** Runs the file's tests at a fixed time, with empty storage, every request failing, and room for the chart to render. */
export function setUpPagesAt(now: string) {
  beforeEach(() => {
    localStorage.clear()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(now))
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 503 })))
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  })
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })
}
