/** Shared setup for tests that run on a saved portfolio, inside the app's real providers. */
import { render } from '@testing-library/react'
import { useLayoutEffect, type ReactNode } from 'react'
import { PortfolioProvider, usePortfolio } from '@/context/PortfolioContext'
import { SettingsProvider } from '@/context/SettingsContext'
import { KEYS } from '@/storage/portfolioStore'
import type { Account, Transaction } from '@/types'
import { TEST_NOW } from './builders'

/** The live portfolio of whatever `renderInProviders` last rendered. */
export let portfolio: ReturnType<typeof usePortfolio>

/**
 * A layout effect, so `portfolio` is current as soon as the page is: with a plain
 * effect a test that waited for some text could still read the portfolio from before it.
 */
function Spy() {
  const value = usePortfolio()
  useLayoutEffect(() => { portfolio = value })
  return null
}

export function renderInProviders(ui: ReactNode) {
  return render(ui, {
    wrapper: ({ children }) => <PortfolioProvider><SettingsProvider><Spy />{children}</SettingsProvider></PortfolioProvider>,
  })
}

/** Empties the browser storage, then saves these as the app's data. */
export function seedStore({ accounts = [], transactions = [], settings }: {
  accounts?: Account[]
  transactions?: Transaction[]
  settings?: Record<string, unknown>
} = {}) {
  localStorage.clear()
  localStorage.setItem(KEYS.VERSION, JSON.stringify({ version: '5.0.0', createdAt: TEST_NOW, updatedAt: TEST_NOW }))
  localStorage.setItem(KEYS.ACCOUNTS, JSON.stringify(accounts))
  localStorage.setItem(KEYS.SNAPSHOTS, '[]')
  localStorage.setItem(KEYS.TRANSACTIONS, JSON.stringify(transactions))
  if (settings) localStorage.setItem(KEYS.SETTINGS, JSON.stringify(settings))
}
