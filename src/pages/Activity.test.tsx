// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Link, MemoryRouter, Route, Routes, useLocation, useNavigationType } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Activity } from '@/pages/Activity'
import type { Account, Transaction } from '@/types'

const now = '2026-01-01T00:00:00.000Z'
const account = (id: string, name: string): Account => ({
  id, name, type: 'brokerage', createdAt: now, lastUpdated: now, holdings: [],
})
const deposit = (id: string, accountId: string, amountPLN: number): Transaction => ({
  id, accountId, type: 'deposit', date: '2026-02-01', amountPLN, externalId: id, source: 'manual', createdAt: now,
})

const portfolio = {
  accounts: [account('acc_a', 'Demo Broker'), account('acc_b', 'Other Broker')],
  transactions: [deposit('t1', 'acc_a', 111), deposit('t2', 'acc_b', 222)],
  deleteTransaction: vi.fn(),
  deleteHolding: vi.fn(),
  setTransactions: vi.fn(),
  replaceAccounts: vi.fn(),
}
vi.mock('@/context/PortfolioContext', () => ({ usePortfolio: () => portfolio }))

afterEach(() => {
  cleanup()
  sessionStorage.clear()
  vi.clearAllMocks()
})

/** Shows the current search and navigation type for the assertions. */
function Where() {
  const { search } = useLocation()
  return <output data-testid="where" data-search={search} data-navigation={useNavigationType()} />
}
const where = () => screen.getByTestId('where')

function renderAt(url: string) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Activity />
      <Where />
    </MemoryRouter>,
  )
}

/** Clicks the account chip's remove button (its left quarter). */
function clearAccountChip() {
  fireEvent.click(screen.getByRole('button', { name: 'Remove Account filter' }))
}

const shows = (text: string) => screen.queryAllByText(text, { exact: false }).length > 0

describe('Activity — ?account=', () => {
  it('shows every account without the parameter', () => {
    renderAt('/activity')
    expect(shows('+111,00')).toBe(true)
    expect(shows('+222,00')).toBe(true)
  })

  it('presets the account filter from the parameter', () => {
    renderAt('/activity?account=acc_a')
    expect(shows('+111,00')).toBe(true)
    expect(shows('+222,00')).toBe(false)
  })

  it('ignores an unknown account', () => {
    renderAt('/activity?account=nope')
    expect(shows('+111,00')).toBe(true)
    expect(shows('+222,00')).toBe(true)
  })

  it('clears like any other account filter', () => {
    renderAt('/activity?account=acc_a')
    clearAccountChip()
    expect(screen.queryByText('Demo Broker', { selector: 'span' })).toBeNull()
    expect(shows('+222,00')).toBe(true)
  })

  it('drops the parameter when the filter is cleared, keeping other parameters', () => {
    renderAt('/activity?account=acc_a&other=1')
    expect(where().dataset.search).toBe('?account=acc_a&other=1')
    clearAccountChip()
    expect(where().dataset.search).toBe('?other=1')
    // In place, so Back doesn't return to the filtered list.
    expect(where().dataset.navigation).toBe('REPLACE')
  })
})

describe('Activity — quantities', () => {
  const transactions = portfolio.transactions
  afterEach(() => { portfolio.transactions = transactions })

  it('shows a small amount to four places, and a long one short with the exact one in a tooltip', () => {
    const buy = (id: string, quantity: number): Transaction => ({ ...deposit(id, 'acc_a', -500), type: 'buy', instrument: 'Example Coin', quantity })
    portfolio.transactions = [buy('b1', 0.0015), buy('b2', 12345.67891)]
    renderAt('/activity')
    expect(screen.getByText('0,0015')).toBeTruthy()
    expect(screen.getByText('12 346')).toBeTruthy()
    expect(screen.getByRole('tooltip').textContent).toBe('12 345,67891')
  })
})

describe('Activity — summary cards', () => {
  const row = (id: string, type: Transaction['type'], amountPLN: number): Transaction => ({ ...deposit(id, 'acc_a', amountPLN), type })
  /** A card's number and unit, found from its label. */
  const card = (label: string) => screen.getByText(label).parentElement!.nextElementSibling!.textContent

  it('keeps the minus on a net sale and on tax without its dividend; costs show without one', () => {
    const before = portfolio.transactions
    portfolio.transactions = [row('b', 'buy', -1000), row('s', 'sell', 5000), row('w', 'withholding_tax', -7.5), row('f', 'fee', -12)]
    try {
      renderAt('/activity')
      expect(card('Invested')).toBe('-4 000PLN')
      expect(card('Dividends earned')).toBe('-7PLN')
      expect(card('Fees & Taxes')).toBe('20PLN')
      expect(card('Activities')).toBe('4')
    } finally {
      portfolio.transactions = before
    }
  })
})

describe('Activity — filter chips (#57)', () => {
  it('moves focus to the Filter button after a chip is removed', () => {
    renderAt('/activity?account=acc_a')
    const removeButton = screen.getByRole('button', { name: 'Remove Account filter' })
    removeButton.focus()
    clearAccountChip()
    expect(removeButton.isConnected).toBe(false)
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Filter transactions' }))
  })

  it('opens the filter at the account list from the chip', () => {
    renderAt('/activity?account=acc_a')
    fireEvent.click(screen.getByRole('button', { name: 'Account: Demo Broker, edit filter' }))
    expect(screen.getAllByText('Other Broker').length).toBeGreaterThan(0)
  })
})

describe('Activity — filter panel', () => {
  it('opens on the menu from the Filter button, also after a chip opened it at its list', () => {
    renderAt('/activity?account=acc_a')
    fireEvent.click(screen.getByRole('button', { name: 'Account: Demo Broker, edit filter' }))
    expect(screen.queryByPlaceholderText('Add filter...')).toBeNull()
    fireEvent.pointerDown(document.body) // closed

    fireEvent.click(screen.getByRole('button', { name: 'Filter transactions' }))
    expect(screen.getByPlaceholderText('Add filter...')).toBeTruthy()
  })
})

describe('Activity — instrument filter', () => {
  const row = (id: string, type: Transaction['type'], amountPLN: number, fields: Partial<Transaction> = {}): Transaction =>
    ({ ...deposit(id, 'acc_a', amountPLN), type, ...fields })
  const agnc = { instrument: 'AGNC Investment', ticker: 'AGNC' }
  const ofAgnc = { relatedInstrument: 'AGNC Investment', relatedTicker: 'AGNC' }
  /** A card's number and unit, found from its label. */
  const card = (label: string) => screen.getByText(label).parentElement!.nextElementSibling!.textContent
  /** The instruments the filter lists, in order. */
  const options = () => screen.getAllByRole('checkbox').map((box) => box.closest('label')!.textContent)

  const before = portfolio.transactions
  afterEach(() => { portfolio.transactions = before })

  function openInstruments(transactions: Transaction[]) {
    portfolio.transactions = transactions
    renderAt('/activity')
    fireEvent.click(screen.getByRole('button', { name: 'Filter transactions' }))
    fireEvent.click(screen.getByRole('button', { name: 'Instrument' }))
  }

  it("keeps the stock's dividends, taxes and fees, and leaves the rest out", () => {
    openInstruments([
      row('buy', 'buy', -1000, agnc),
      row('dividend', 'dividend', 50, ofAgnc),
      row('tax', 'withholding_tax', -7, ofAgnc),
      row('fee', 'fee', -2, { ...ofAgnc, relatedTicker: 'agnc' }),
      row('other', 'dividend', 300, { relatedInstrument: 'Example Corp', relatedTicker: 'EXMP' }),
      row('deposit', 'deposit', 5000),
    ])
    expect(options()).toEqual(['AGNC', 'EXMP'])
    fireEvent.click(screen.getByRole('checkbox', { name: 'AGNC' }))
    expect(card('Activities')).toBe('4')
    expect(card('Dividends earned')).toBe('43PLN')
    expect(card('Fees & Taxes')).toBe('9PLN')
    expect(card('Invested')).toBe('1 000PLN')
  })

  it('files a row that has only the name under the ticker other rows of that name have', () => {
    openInstruments([
      row('fee', 'fee', -2, { relatedInstrument: 'AGNC Investment' }),
      row('old buy', 'buy', -500, { instrument: 'AGNC investment' }),
      row('buy', 'buy', -1000, agnc),
      row('unknown', 'buy', -100, { instrument: 'Example Corp' }),
    ])
    expect(options()).toEqual(['AGNC', 'Example Corp'])
    fireEvent.click(screen.getByRole('checkbox', { name: 'AGNC' }))
    expect(card('Activities')).toBe('3')
  })
})

describe('Activity — filter panel without transactions', () => {
  it("doesn't open with F, as its button is disabled", () => {
    const before = portfolio.transactions
    portfolio.transactions = []
    try {
      renderAt('/activity')
      fireEvent.keyDown(document.body, { key: 'f' })
      expect(screen.queryByPlaceholderText('Add filter...')).toBeNull()
    } finally {
      portfolio.transactions = before
    }
  })
})

describe('Activity — delete buttons', () => {
  it('says which transaction each one deletes', () => {
    renderAt('/activity')
    fireEvent.click(screen.getByRole('button', { name: 'Delete Deposit, Demo Broker, 1 Feb 2026' }))
    expect(portfolio.deleteTransaction).toHaveBeenCalledWith('t1')
    expect(screen.getByRole('button', { name: 'Delete Deposit, Other Broker, 1 Feb 2026' })).toBeTruthy()
  })
})

describe('Activity — notes on rows the holdings check added', () => {
  const holding = (id: string, name: string, ticker: string) => ({
    id, accountId: 'acc_a', name, ticker, category: 'stock' as const, quantity: 1, purchasePrice: 0, currentPrice: 0,
    purchaseDate: '2026-01-01', createdAt: now, updatedAt: now,
  })
  const row = (t: Partial<Transaction> & Pick<Transaction, 'id' | 'type' | 'externalId'>): Transaction => ({
    accountId: 'acc_a', date: '2026-02-01', amountPLN: 0, source: 'xtb_import', createdAt: now, ...t,
  })
  const rows: Transaction[] = [
    row({ id: 'r', type: 'receive', externalId: 'xtb-open-position-70000012', instrument: 'Spinco Example', ticker: 'SPIN',
      quantity: 3, comment: 'Received without a purchase (free shares or a spin-off)' }),
    row({ id: 'b', type: 'buy', externalId: 'xtb-open-position-70000009', instrument: 'Sample Holdings', ticker: 'SMPL',
      quantity: 2, amountPLN: -18.72, pricePerUnitOriginal: 2.4, originalCurrency: 'USD' }),
    row({ id: 'i', type: 'buy', externalId: '90000007', instrument: 'Sample Holdings', ticker: 'SMPL', quantity: 4,
      amountPLN: -51.2, comment: 'OPEN BUY SMPL.UK 4 @ 2.50' }),
  ]

  const before = { accounts: portfolio.accounts, transactions: portfolio.transactions }
  afterEach(() => { Object.assign(portfolio, before) })

  function renderNotes() {
    portfolio.accounts = [{ ...account('acc_a', 'Demo Broker'), holdings: [holding('h1', 'Spinco Example', 'SPIN'), holding('h2', 'Sample Holdings', 'SMPL')] }]
    portfolio.transactions = rows
    return renderAt('/activity')
  }
  const describedBy = (el: HTMLElement) => document.getElementById(el.getAttribute('aria-describedby')!)!

  it('badges only the rows the check added, with the exact copy, linked for screen readers', () => {
    renderNotes()
    const badges = screen.getAllByRole('img', { name: 'Note' })
    expect(badges).toHaveLength(2)
    expect(badges.map((b) => describedBy(b).textContent)).toEqual([
      'Added from XTB’s Open Positions: 3 received at cost 0 (free shares or a spin-off)',
      'Added from XTB’s Open Positions: 2 @ 2,4 USD',
    ])
    expect(badges.map((b) => describedBy(b).getAttribute('role'))).toEqual(['tooltip', 'tooltip'])
    // No visible note line under the instrument, and the comment isn't printed anywhere else.
    expect(screen.queryByText(/Received without a purchase/)).toBeNull()
    expect(screen.queryByText(/OPEN BUY/)).toBeNull()
  })

  it('the badge takes keyboard focus, and the tooltip shows on hover and on focus', () => {
    renderNotes()
    const [badge] = screen.getAllByRole('img', { name: 'Note' })
    expect(badge.tabIndex).toBe(0)
    badge.focus()
    expect(document.activeElement).toBe(badge)
    // Shown by the badge's own named group, on hover and on focus — never by the row's hover.
    expect(describedBy(badge).className).toMatch(/group-hover\/tooltip:opacity-100/)
    expect(describedBy(badge).className).toMatch(/group-focus-within\/tooltip:opacity-100/)
    expect(badge.className).toMatch(/group\/tooltip/)
  })

  it('rows without a note add no tab stops', () => {
    portfolio.accounts = [{ ...account('acc_a', 'Demo Broker'), holdings: [holding('h2', 'Sample Holdings', 'SMPL')] }]
    portfolio.transactions = [rows[2]]
    renderAt('/activity')
    expect(screen.queryByRole('img', { name: 'Note' })).toBeNull()
    expect(document.querySelectorAll('tbody [tabindex="0"]')).toHaveLength(0)
  })
})

describe('Activity — filters are kept', () => {
  const save = (filters: object) => sessionStorage.setItem('ft_filters_activity', JSON.stringify(filters))
  const chip = (name: string) => screen.queryByRole('button', { name })
  const typeChip = () => chip('Type: Deposit, edit filter')
  const accountChip = () => chip('Account: Demo Broker, edit filter')

  it('when you leave the page and come back', () => {
    renderAt('/activity')
    fireEvent.click(screen.getByRole('button', { name: 'Filter transactions' }))
    fireEvent.click(screen.getByRole('button', { name: 'Type' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Deposit' }))
    cleanup()
    renderAt('/activity')
    expect(typeChip()).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Remove Type filter' }))
    cleanup()
    renderAt('/activity')
    expect(typeChip()).toBeNull()
  })

  it('with the same days in the date filter', () => {
    save({ from: '2026-02-01', to: '2026-02-03' })
    renderAt('/activity')
    expect(screen.getByText('Feb 1 – Feb 3, 2026')).toBeTruthy()
    expect(shows('+111,00')).toBe(true)
    expect(JSON.parse(sessionStorage.getItem('ft_filters_activity')!)).toMatchObject({ from: '2026-02-01', to: '2026-02-03' })
  })

  it('except for what is gone or can’t be read', () => {
    save({ account: 'gone', types: ['nope'], instruments: ['GONE'], from: 'never' })
    renderAt('/activity')
    expect(screen.queryByRole('button', { name: /edit filter/ })).toBeNull()
    expect(screen.getByText('All Time')).toBeTruthy()
    expect(shows('+222,00')).toBe(true)
  })

  it('on a refresh at an account, but a link to an account replaces them', () => {
    save({ account: 'acc_a', types: ['deposit'] })
    renderAt('/activity?account=acc_a')
    expect(typeChip()).toBeTruthy()
    expect(accountChip()).toBeTruthy()
    cleanup()

    render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<Link to="/activity?account=acc_a">View all</Link>} />
          <Route path="/activity" element={<Activity />} />
        </Routes>
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByText('View all'))
    expect(typeChip()).toBeNull()
    expect(accountChip()).toBeTruthy()
  })
})
