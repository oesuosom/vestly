// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Portfolio } from '@/pages/Portfolio'
import { DEFAULT_SETTINGS, type Account, type Settings } from '@/types'

const now = '2026-01-01T00:00:00.000Z'
const account: Account = {
  id: 'a1', name: 'Demo Broker', type: 'brokerage', createdAt: now, lastUpdated: now,
  holdings: [{
    id: 'h1', accountId: 'a1', name: 'Example Corp', category: 'stock', quantity: 10,
    purchasePrice: 100, currentPrice: 100, purchaseDate: '2026-01-02', createdAt: now, updatedAt: now,
  }],
}
let accounts = [account]
vi.mock('@/context/PortfolioContext', () => ({
  usePortfolio: () => ({ accounts, transactions: [], updateHolding: vi.fn(), deleteHolding: vi.fn() }),
}))
let settings: Settings = DEFAULT_SETTINGS
vi.mock('@/context/SettingsContext', () => ({ useSettings: () => settings }))

afterEach(() => {
  cleanup()
  sessionStorage.clear()
  accounts = [account]
  settings = DEFAULT_SETTINGS
})

describe('Portfolio — allocation toggle', () => {
  it('is named after what it switches to', () => {
    render(<MemoryRouter><Portfolio /></MemoryRouter>)
    fireEvent.click(screen.getByRole('button', { name: 'Show percentages' }))
    expect(screen.getByRole('button', { name: 'Show amounts' })).toBeTruthy()
  })
})

describe('Portfolio — quantities', () => {
  it('shows a small amount to four places, and a long one short with the exact one in a tooltip', () => {
    const [holding] = account.holdings
    account.holdings = [{ ...holding, category: 'crypto', quantity: 0.0015 }, { ...holding, id: 'h2', category: 'crypto', quantity: 12345.67891 }]
    render(<MemoryRouter><Portfolio /></MemoryRouter>)
    account.holdings = [holding]
    expect(screen.getByText('0,0015')).toBeTruthy()
    expect(screen.getByText('12 346')).toBeTruthy()
    expect(screen.getByRole('tooltip').textContent).toBe('12 345,67891')
  })
})

describe('Portfolio — rebalancing alert', () => {
  // The account holds one stock, so stocks are at 100%.
  const renderWithTarget = (target: number) => {
    settings = {
      ...DEFAULT_SETTINGS,
      rebalancingThreshold: 5,
      allocationGroups: [{ id: 'g1', name: 'Stocks', categories: ['stock'], target }],
    }
    render(<MemoryRouter><Portfolio /></MemoryRouter>)
  }

  it('shows when a group is further from its target than the threshold', () => {
    renderWithTarget(94)
    expect(screen.getByText(/Stocks 6,0% above target/)).toBeTruthy()
  })

  it('stays away when the difference is exactly the threshold', () => {
    renderWithTarget(95)
    expect(screen.queryByText(/consider rebalancing/)).toBeNull()
  })
})

describe('Portfolio — allocation of one account', () => {
  const rows = () => within(screen.getAllByRole('table')[0]).getAllByRole('row')
    .map((row) => within(row).getAllByRole('cell').map((cell) => cell.textContent))

  it('adds up to 100% of that account, without targets or the rebalancing alert, until the filter is removed', () => {
    const [holding] = account.holdings
    accounts = [account, {
      ...account, id: 'a2', name: 'Demo Crypto', type: 'crypto',
      holdings: [{ ...holding, id: 'h2', accountId: 'a2', name: 'Example Coin', category: 'crypto', quantity: 30 }],
    }]
    settings = {
      ...DEFAULT_SETTINGS,
      rebalancingThreshold: 5,
      allocationGroups: [
        { id: 'equity', name: 'Stocks', categories: ['stock'], target: 60 },
        { id: 'crypto', name: 'Coins', categories: ['crypto'], target: 40 },
      ],
    }
    const whole = [['Stocks', '25,0%', '60,0%', '-35,0%'], ['Coins', '75,0%', '40,0%', '+35,0%']]
    render(<MemoryRouter><Portfolio /></MemoryRouter>)
    expect(rows()).toEqual(whole)

    fireEvent.click(screen.getByRole('button', { name: 'Filter holdings' }))
    fireEvent.click(screen.getByRole('button', { name: 'Account' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Demo Crypto' }))
    expect(rows()).toEqual([['Stocks', '0,0%'], ['Coins', '100,0%']])
    expect(screen.queryByText(/consider rebalancing/)).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Remove Account filter' }))
    expect(rows()).toEqual(whole)
    expect(screen.getByText(/consider rebalancing/)).toBeTruthy()
  })
})

describe('Portfolio — filter panel', () => {
  const menu = () => screen.queryByPlaceholderText('Add filter...')
  const filterButton = () => screen.getByRole('button', { name: 'Filter holdings' })
  const escape = () => fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
  const pick = (role: 'button' | 'checkbox', name: string) => fireEvent.click(screen.getByRole(role, { name }))

  it('filters by a category, and Escape steps back, then closes and returns focus', () => {
    render(<MemoryRouter><Portfolio /></MemoryRouter>)
    filterButton().focus()
    fireEvent.click(filterButton())
    fireEvent.change(menu()!, { target: { value: 'cat' } })
    pick('button', 'Category')
    expect(menu()).toBeNull()
    pick('checkbox', 'Bond')
    expect(screen.getByText('No holdings match filters')).toBeTruthy()

    escape()
    expect((menu() as HTMLInputElement).value).toBe('')
    escape()
    expect(menu()).toBeNull()
    expect(document.activeElement).toBe(filterButton())
  })

  it('opens and closes with F, and closes on a press outside', () => {
    render(<MemoryRouter><Portfolio /></MemoryRouter>)
    fireEvent.keyDown(document.body, { key: 'f' })
    expect(menu()).toBeTruthy()
    fireEvent.keyDown(document.body, { key: 'f' })
    expect(menu()).toBeNull()
    fireEvent.keyDown(document.body, { key: 'f' })
    fireEvent.pointerDown(menu()!)
    expect(menu()).toBeTruthy()
    fireEvent.pointerDown(document.body)
    expect(menu()).toBeNull()
  })

  it('opens at its own list from a chip, and moves focus to Filter when the chip is removed', () => {
    render(<MemoryRouter><Portfolio /></MemoryRouter>)
    fireEvent.click(filterButton())
    pick('button', 'Instrument')
    pick('checkbox', 'Example Corp')
    escape()
    escape()
    fireEvent.click(screen.getByRole('button', { name: 'Instrument: Example Corp, edit filter' }))
    expect(screen.getByPlaceholderText('Filter...')).toBeTruthy()
    escape()
    escape()
    fireEvent.click(screen.getByRole('button', { name: 'Remove Instrument filter' }))
    expect(document.activeElement).toBe(filterButton())
  })
})

describe('Portfolio — filters are kept', () => {
  const chip = (name: string) => screen.queryByRole('button', { name })
  const open = () => render(<MemoryRouter><Portfolio /></MemoryRouter>)

  it('when you leave the page and come back', () => {
    open()
    fireEvent.click(screen.getByRole('button', { name: 'Filter holdings' }))
    fireEvent.click(screen.getByRole('button', { name: 'Category' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Bond' }))
    cleanup()
    open()
    expect(chip('Category: Bond, edit filter')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Remove Category filter' }))
    cleanup()
    open()
    expect(chip('Category: Bond, edit filter')).toBeNull()
  })

  it('except for an account or instrument that is gone', () => {
    sessionStorage.setItem('ft_filters_portfolio', JSON.stringify({ account: 'gone', instruments: ['Gone', 'Example Corp'] }))
    open()
    expect(chip('Remove Account filter')).toBeNull()
    expect(chip('Instrument: Example Corp, edit filter')).toBeTruthy()
  })
})
