// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AccountCard } from '@/features/dashboard/AccountCard'
import { AccountDetail } from '@/pages/AccountDetail'
import { makeTransaction } from '@/test/builders'
import type { Account, Holding } from '@/types'

const now = '2026-01-01T00:00:00.000Z'
const stock: Holding = {
  id: 'h1', accountId: 'a1', name: 'Example Corp', category: 'stock', quantity: 10,
  purchasePrice: 100, currentPrice: 100, purchaseDate: '2026-01-02', createdAt: now, updatedAt: now,
}
// What upsertSyntheticCashHolding builds: 2 000 deposited, 1 000 spent.
const cash: Holding = {
  id: 'cash_a1', accountId: 'a1', name: 'Cash', category: 'cash', quantity: 1,
  purchasePrice: 1000, currentPrice: 1000, purchaseDate: '2026-01-01', isSynthetic: true, createdAt: now, updatedAt: now,
}
const account: Account = {
  id: 'a1', name: 'Test Broker', type: 'brokerage', createdAt: now, lastUpdated: now, holdings: [stock, cash],
}

const portfolio = {
  accounts: [account],
  snapshots: [],
  transactions: [],
  replaceAccounts: vi.fn(),
  applyPrices: vi.fn(),
  updateAccount: vi.fn(),
  deleteAccount: vi.fn(),
  addHolding: vi.fn(),
  updateHolding: vi.fn(),
  deleteHolding: vi.fn(),
  closePosition: vi.fn(),
  reopenPosition: vi.fn(),
}
vi.mock('@/context/PortfolioContext', () => ({ usePortfolio: () => portfolio }))
const settings = { claudeApiKey: '', coinGeckoApiKey: '', priceProvider: { id: 'eodhd', enabled: false, apiKey: '' } }
vi.mock('@/context/SettingsContext', () => ({ useSettings: () => settings }))
vi.mock('@/hooks/useHistoricalPrices', () => ({ useHistoricalPrices: () => ({ historicalPrices: {} }) }))
vi.mock('@/hooks/useAccountInsight', () => ({
  useAccountInsight: () => ({ summary: null, isLoading: false, error: null, cachedAt: null, regenerate: vi.fn() }),
}))
vi.mock('@/components/charts/PortfolioAreaChart', () => ({ PortfolioAreaChart: () => null }))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/accounts/test-broker']}>
      <Routes>
        <Route path="/accounts/:accountSlug" element={<AccountDetail />} />
      </Routes>
    </MemoryRouter>
  )
}

/** The holdings-table row whose first cell names the holding. */
function row(name: string) {
  const cell = screen.getAllByRole('cell').find((c) => c.textContent === name)!
  return cell.closest('tr')!
}

describe('AccountDetail — row actions', () => {
  it('gives a real holding Edit, Close position and Delete', () => {
    renderPage()
    const stockRow = row('Example Corp')
    fireEvent.click(within(stockRow).getByRole('button'))

    // The menu is portalled out of the table: its rounded container clips
    // overflow, which used to hide the bottom row's menu (#43).
    const menu = document.querySelector<HTMLElement>('[data-dropdown-popover]')!
    expect(menu.parentElement).toBe(document.body)
    expect(stockRow.closest('table')!.parentElement!.contains(menu)).toBe(false)
    expect(within(menu).getByText('Edit')).toBeTruthy()
    expect(within(menu).getByText('Close position')).toBeTruthy()
    expect(within(menu).getByText('Delete')).toBeTruthy()
  })

  it("doesn't open the holding panel when a menu item is picked", () => {
    renderPage()
    fireEvent.click(within(row('Example Corp')).getByRole('button'))
    const menu = document.querySelector<HTMLElement>('[data-dropdown-popover]')!
    fireEvent.click(within(menu).getByText('Delete'))
    // React events bubble out of the portal to the row; the actions cell stops them.
    expect(document.querySelector('[data-dropdown-popover]')).toBeNull()
    expect(screen.getByText(/Are you sure you want to delete/)).toBeTruthy()
    // The holding panel stays closed: not mounted, or inert.
    const panel = document.querySelector('.t-panel-slide')
    expect(panel === null || panel.hasAttribute('inert')).toBe(true)
  })

  it('gives the Cash row no actions', () => {
    renderPage()
    expect(within(row('Cash')).queryByRole('button')).toBeNull()
  })
})

describe('AccountDetail — holding rows with the keyboard (#218)', () => {
  const openRow = (name: string) => screen.getByRole('row', { name: `${name}, open details` })

  it.each([
    ['Example Corp', 'Enter'],
    ['Example Corp', ' '],
    ['Cash', 'Enter'],
    ['Cash', ' '],
  ])('opens the panel for %s with "%s", and closing returns focus to the row', async (name, key) => {
    renderPage()
    const target = openRow(name)
    expect(target.tabIndex).toBe(0)
    target.focus()
    // false: the default was prevented, so Space doesn't scroll the page.
    expect(fireEvent.keyDown(target, { key })).toBe(false)

    const panel = await screen.findByRole('dialog', { name })
    await waitFor(() => expect(panel.contains(document.activeElement)).toBe(true))

    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    await waitFor(() => expect(document.activeElement).toBe(target))
  })

  it('ignores other keys', () => {
    renderPage()
    fireEvent.keyDown(openRow('Example Corp'), { key: 'a' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it("doesn't open the panel for keys pressed on the ⋯ button or in its menu", () => {
    renderPage()
    const button = screen.getByRole('button', { name: 'Actions for Example Corp' })
    // true: the default is left alone, so the browser still presses the button.
    expect(fireEvent.keyDown(button, { key: 'Enter' })).toBe(true)
    expect(fireEvent.keyDown(button, { key: ' ' })).toBe(true)

    fireEvent.click(button)
    const menu = document.querySelector<HTMLElement>('[data-dropdown-popover]')!
    expect(fireEvent.keyDown(within(menu).getByText('Edit'), { key: 'Enter' })).toBe(true)
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('AccountDetail — icon-only buttons are named', () => {
  it('names the account menu, the price refresh and each row menu by its holding', () => {
    renderPage()
    expect(screen.getByRole('button', { name: 'Account actions' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Refresh prices' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Actions for Example Corp' }))
    expect(document.querySelector('[data-dropdown-popover]')).not.toBeNull()
  })
})

describe('AccountDetail — renaming the account (#99)', () => {
  /** Shows where the router is, so a test can see the page move. */
  function Location() {
    return <output data-testid="location">{useLocation().pathname}</output>
  }

  function renderAt(path: string) {
    return render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/accounts/:accountSlug" element={<><AccountDetail /><Location /></>} />
        </Routes>
      </MemoryRouter>
    )
  }

  function rename(to: string) {
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    fireEvent.change(screen.getByLabelText('Account Name'), { target: { value: to } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  }

  const original = portfolio.accounts
  afterEach(() => {
    portfolio.accounts = original
  })

  it('moves to the new address and keeps showing the account', async () => {
    // Stand-in for the context: the rename lands in the accounts the page reads.
    portfolio.updateAccount.mockImplementationOnce((id: string, data: Partial<Account>) => {
      portfolio.accounts = portfolio.accounts.map((a) => (a.id === id ? { ...a, ...data } : a))
    })
    renderAt('/accounts/test-broker')

    rename('Złote Konto')

    expect(await screen.findByText('/accounts/zlote-konto')).toBeTruthy()
    expect(portfolio.updateAccount).toHaveBeenCalledWith('a1', expect.objectContaining({ name: 'Złote Konto' }))
    expect(screen.queryByText('Account not found')).toBeNull()
  })

  it('refuses a name another account already has, and saves nothing', async () => {
    portfolio.accounts = [account, { ...account, id: 'a2', name: 'IKE PKO', holdings: [] }]
    renderAt('/accounts/test-broker')

    rename('ike pko')

    expect(await screen.findByText('You already have an account with this name')).toBeTruthy()
    expect(portfolio.updateAccount).not.toHaveBeenCalled()
    expect(screen.getByTestId('location').textContent).toBe('/accounts/test-broker')
  })

  it('opens the second of two same-name accounts at its own address', () => {
    portfolio.accounts = [account, { ...account, id: 'a2', name: 'test broker', holdings: [] }]
    renderAt('/accounts/test-broker-2')
    expect(screen.queryByText('Account not found')).toBeNull()
    expect(screen.getAllByText('test broker').length).toBeGreaterThan(0)
    expect(screen.queryByText('Example Corp')).toBeNull()
  })
})

describe('AccountDetail — changing a holding’s price currency (#183)', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    portfolio.accounts = [account]
    settings.priceProvider = { id: 'eodhd', enabled: false, apiKey: '' }
  })

  it('asks for the new price of that holding only', async () => {
    settings.priceProvider = { id: 'eodhd', enabled: true, apiKey: 'fake-eodhd' }
    const listed: Holding = { ...stock, ticker: 'AAA', exchange: 'US' }
    portfolio.accounts = [{ ...account, holdings: [listed, { ...listed, id: 'h2', name: 'Other Corp', ticker: 'BBB' }] }]
    const fetchMock = vi.fn(async (_url: unknown) => Response.json({ close: 50 }))
    vi.stubGlobal('fetch', fetchMock)
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: 'Actions for Example Corp' }))
    fireEvent.click(within(document.querySelector<HTMLElement>('[data-dropdown-popover]')!).getByText('Edit'))
    fireEvent.click(screen.getByText('Price currency').parentElement!.querySelector('button')!)
    fireEvent.click(within(document.body.lastElementChild as HTMLElement).getByRole('button', { name: 'PLN' }))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })) })
    await waitFor(() => expect(portfolio.applyPrices).toHaveBeenCalled())

    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([expect.stringContaining('/real-time/AAA.US')])
    expect(portfolio.applyPrices.mock.calls[0][0]).toEqual([expect.objectContaining({ holdingId: 'h1', price: 50 })])
  })
})

describe('AccountDetail — changing a holding’s ticker', () => {
  const listed: Holding = { ...stock, ticker: 'AAA', exchange: 'PL' }
  const fetchMock = vi.fn(async (_url: unknown) => Response.json({ close: 50 }))
  const requests = () => fetchMock.mock.calls.map(([url]) => String(url))

  function renderListed(enabled = true) {
    settings.priceProvider = { id: 'eodhd', enabled, apiKey: 'fake-eodhd' }
    portfolio.accounts = [{ ...account, holdings: [listed, { ...listed, id: 'h2', name: 'Other Corp', ticker: 'BBB' }] }]
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
  }
  async function saveTicker(ticker: string) {
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Example Corp' }))
    fireEvent.click(within(document.querySelector<HTMLElement>('[data-dropdown-popover]')!).getByText('Edit'))
    fireEvent.change(screen.getByDisplayValue('AAA'), { target: { value: ticker } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })) })
    expect(portfolio.updateHolding).toHaveBeenCalledWith('h1', expect.objectContaining({ ticker }))
  }

  afterEach(() => {
    vi.unstubAllGlobals()
    portfolio.accounts = [account]
    settings.priceProvider = { id: 'eodhd', enabled: false, apiKey: '' }
  })

  it('asks for the new price of that holding only', async () => {
    renderListed()
    await saveTicker('NEW')
    await waitFor(() => expect(portfolio.applyPrices).toHaveBeenCalled())
    expect(requests()).toEqual([expect.stringContaining('/real-time/NEW.WAR')])
    expect(portfolio.applyPrices.mock.calls).toEqual([[[expect.objectContaining({ holdingId: 'h1', price: 50 })]]])
  })

  it('asks for it while the account’s prices are still being refreshed', async () => {
    renderListed()
    fetchMock.mockImplementationOnce(() => new Promise(() => {}))
    fireEvent.click(screen.getByRole('button', { name: 'Refresh prices' }))
    await saveTicker('NEW')
    await waitFor(() => expect(requests()).toContainEqual(expect.stringContaining('/real-time/NEW.WAR')))
  })

  it('asks for nothing while the price provider is off', async () => {
    renderListed(false)
    await saveTicker('NEW')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('AccountDetail — prices that can’t be fetched', () => {
  const listed: Holding = { ...stock, ticker: 'AAA', exchange: 'PL' }
  const other: Holding = { ...listed, id: 'h2', name: 'Other Corp', ticker: 'BBB' }
  const FAILED = "Couldn't update prices. Check your connection and API key."
  const fetchMock = vi.fn(async (_url: unknown): Promise<Response> => Response.json({ close: 50 }))
  const requests = () => fetchMock.mock.calls.map(([url]) => String(url))
  const offline = async () => { throw new TypeError('Failed to fetch') }

  function renderListed({ enabled = true, holdings = [listed, other] } = {}) {
    settings.priceProvider = { id: 'eodhd', enabled, apiKey: 'fake-eodhd' }
    portfolio.accounts = [{ ...account, holdings }]
    vi.stubGlobal('fetch', fetchMock)
    renderPage()
  }
  const refresh = () => fireEvent.click(screen.getByRole('button', { name: 'Refresh prices' }))
  const said = (message: string) => waitFor(() => expect(screen.getByRole('status').textContent).toBe(message))
  const isDone = () => waitFor(() => {
    expect((screen.getByRole('button', { name: 'Refresh prices' }) as HTMLButtonElement).disabled).toBe(false)
  })

  afterEach(() => {
    fetchMock.mockReset().mockImplementation(async () => Response.json({ close: 50 }))
    vi.unstubAllGlobals()
    localStorage.clear()
    portfolio.accounts = [account]
    settings.priceProvider = { id: 'eodhd', enabled: false, apiKey: '' }
  })

  it('says so when every price failed, and Retry asks again', async () => {
    fetchMock.mockImplementation(offline)
    renderListed()
    refresh()
    await said(FAILED)
    await isDone()

    fetchMock.mockReset().mockImplementation(async () => Response.json({ close: 50 }))
    portfolio.applyPrices.mockClear()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(portfolio.applyPrices).toHaveBeenCalled())
    expect(requests()).toHaveLength(2)
    await said('')
  })

  it('says how many failed, and saves the others', async () => {
    fetchMock.mockImplementation(async (url) => String(url).includes('BBB') ? offline() : Response.json({ close: 50 }))
    renderListed()
    refresh()
    await said("Updated 1 of 2 prices. 1 couldn't be fetched.")
    expect(portfolio.applyPrices.mock.calls).toEqual([[[expect.objectContaining({ holdingId: 'h1', price: 50 })]]])
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy()
  })

  it('says which providers are off, without Retry', async () => {
    renderListed({ enabled: false })
    refresh()
    await said('Yahoo Finance and EODHD are off, so no prices were updated. Switch them on in Settings › Market Data.')
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('says nothing when it worked', async () => {
    renderListed()
    refresh()
    await waitFor(() => expect(portfolio.applyPrices).toHaveBeenCalled())
    await isDone()
    await said('')
  })

  it('says so after a ticker change, and Retry asks for that holding only', async () => {
    fetchMock.mockImplementation(offline)
    renderListed()
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Example Corp' }))
    fireEvent.click(within(document.querySelector<HTMLElement>('[data-dropdown-popover]')!).getByText('Edit'))
    fireEvent.change(screen.getByDisplayValue('AAA'), { target: { value: 'NEW' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })) })
    await said(FAILED)

    fetchMock.mockClear()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(requests()).toEqual([expect.stringContaining('/real-time/NEW.WAR')]))
  })
})

describe('AccountDetail — total return', () => {
  afterEach(() => { Object.assign(portfolio, { accounts: [account], transactions: [] }) })

  it('counts dividends after tax, in the table and on the card, as Overview does', () => {
    const accounts = [{ ...account, holdings: [{ ...stock, currentPrice: 90 }, cash] }]
    const transactions = [
      makeTransaction({ accountId: 'a1', type: 'dividend', relatedHoldingId: 'h1', amountPLN: 400 }),
      makeTransaction({ accountId: 'a1', type: 'withholding_tax', relatedHoldingId: 'h1', amountPLN: -60 }),
    ]
    Object.assign(portfolio, { accounts, transactions })
    renderPage()

    // 10 × (90 − 100) + 400 − 60, on a cost of 1 000.
    expect(row('Example Corp').textContent).toContain('+240 PLN+24,0%')
    expect(screen.getByText('Total return').parentElement!.parentElement!.textContent).toContain('240')

    cleanup()
    render(<AccountCard account={accounts[0]} transactions={transactions} onClick={vi.fn()} />)
    expect(screen.getByText('+240 PLN')).toBeTruthy()
    expect(screen.getByText('(+24,00%)')).toBeTruthy()
  })
})
