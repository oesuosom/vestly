// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HoldingSlidePanel } from '@/features/accounts/HoldingSlidePanel'
import { buildBondBuyTransaction } from '@/domain/transactions'
import { NO_SPLITS, type SplitBook } from '@/domain/splits'
import { makeAccount, makeBuy, makeHolding, makeSell, makeTransaction } from '@/test/builders'
import type { Account, Holding, Transaction } from '@/types'

const portfolio = {
  accounts: [] as Account[],
  transactions: [] as Transaction[],
  splits: NO_SPLITS as SplitBook,
  updateHolding: vi.fn(),
  deleteHolding: vi.fn(),
  applyPrices: vi.fn(),
  reopenPosition: vi.fn(),
  closePosition: vi.fn(),
}
vi.mock('@/context/PortfolioContext', () => ({ usePortfolio: () => portfolio }))

const settings = {
  priceProvider: { id: 'eodhd' as const, enabled: false, apiKey: '' },
  exchangeRateProvider: { id: 'yahoo' as const, enabled: false },
  coinGeckoEnabled: true,
}
vi.mock('@/context/SettingsContext', () => ({ useSettings: () => settings }))

afterEach(() => {
  cleanup()
  settings.priceProvider = { id: 'eodhd', enabled: false, apiKey: '' }
  settings.exchangeRateProvider = { id: 'yahoo', enabled: false }
  settings.coinGeckoEnabled = true
  portfolio.accounts = []
  portfolio.transactions = []
  portfolio.splits = NO_SPLITS
  vi.clearAllMocks()
})

const holding: Holding = {
  id: 'h1',
  accountId: 'a1',
  name: 'Test Holding',
  category: 'stock',
  quantity: 10,
  purchasePrice: 100,
  currentPrice: 120,
  purchaseDate: '2026-01-02',
  createdAt: '2026-01-02T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z',
}

/** The panel and its backdrop: the two direct children the panel portals into <body>. */
function overlayRoots() {
  const panel = screen.getByText('Test Holding').closest('.t-panel-slide')!
  return { panel, backdrop: panel.previousElementSibling! }
}

describe('HoldingSlidePanel', () => {
  it('leaves the panel reachable while open', () => {
    render(<HoldingSlidePanel onSelect={() => {}} holding={holding} isOpen onClose={() => {}} />)
    const { panel, backdrop } = overlayRoots()
    expect(panel.hasAttribute('inert')).toBe(false)
    expect(backdrop.hasAttribute('inert')).toBe(false)
  })

  it('closes with the header button, found by its accessible name', () => {
    const onClose = vi.fn()
    render(<HoldingSlidePanel onSelect={() => {}} holding={holding} isOpen onClose={onClose} />)
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('keeps the closed panel rendered but inert', () => {
    const { rerender } = render(<HoldingSlidePanel onSelect={() => {}} holding={holding} isOpen onClose={() => {}} />)
    // The parent clears the holding and closes at the same time.
    rerender(<HoldingSlidePanel onSelect={() => {}} holding={null} isOpen={false} onClose={() => {}} />)

    const { panel, backdrop } = overlayRoots()
    expect(panel.hasAttribute('inert')).toBe(true)
    expect(backdrop.hasAttribute('inert')).toBe(true)
  })
})

/** Fires Tab on the focused element; returns whether a focus trap took over the key. */
function tab(shift = false) {
  return !fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Tab', shiftKey: shift })
}

/** A holding row that opens the panel, as on the account page. */
function Row({ open, onClose = () => {} }: { open: boolean; onClose?: () => void }) {
  return (
    <>
      <button>Test Holding row</button>
      <HoldingSlidePanel onSelect={() => {}} holding={open ? holding : null} isOpen={open} onClose={onClose} />
    </>
  )
}

describe('HoldingSlidePanel — announced as a dialog, keeping keyboard focus (#207)', () => {
  function openFromRow() {
    const { rerender } = render(<Row open={false} />)
    const row = screen.getByRole('button', { name: 'Test Holding row' })
    row.focus()
    rerender(<Row open />)
    return { row, rerender }
  }

  it('is a modal dialog named by the holding', () => {
    render(<HoldingSlidePanel onSelect={() => {}} holding={holding} isOpen onClose={() => {}} />)
    expect(screen.getByRole('dialog', { name: 'Test Holding' }).getAttribute('aria-modal')).toBe('true')
  })

  it('takes focus on open, keeps Tab inside, and gives focus back to the row on close', () => {
    const { row, rerender } = openFromRow()
    const panel = screen.getByRole('dialog', { name: 'Test Holding' })
    expect(document.activeElement).toBe(panel)

    screen.getByRole('button', { name: 'Delete' }).focus()
    expect(tab()).toBe(true)
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close' }))
    expect(tab(true)).toBe(true)
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Delete' }))

    rerender(<Row open={false} />)
    expect(document.activeElement).toBe(row)
  })

  it('lets the delete dialog opened from it keep focus, then hands it back to Delete', () => {
    openFromRow()
    const del = screen.getByRole('button', { name: 'Delete' })
    del.focus()
    fireEvent.click(del)

    const confirm = screen.getByRole('dialog', { name: /delete/i })
    expect(confirm.contains(document.activeElement)).toBe(true)
    // Shift+Tab from its first control wraps to its last, not into the panel.
    within(confirm).getByRole('button', { name: 'Close' }).focus()
    expect(tab(true)).toBe(true)
    expect(confirm.contains(document.activeElement)).toBe(true)

    fireEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }))
    expect(document.activeElement).toBe(del)
  })
})

describe('HoldingSlidePanel — a closed holding', () => {
  const closed: Holding = { ...holding, ticker: 'TST', closedAt: '2026-03-10' }
  const now = '2026-01-02T00:00:00.000Z'
  const tx = (id: string, fields: Partial<Transaction>): Transaction => ({
    id, accountId: 'a1', type: 'buy', date: '2026-01-02', amountPLN: -1000, quantity: 10, ticker: 'TST',
    relatedHoldingId: 'h1', externalId: id, source: 'manual', createdAt: now, ...fields,
  })
  const log = [
    tx('close-buy', { externalId: 'close-buy-h1', affectsCash: false }),
    // 1 300 sale − 10 fee = 1 290; cost 1 000 → +290, +29 %.
    tx('close-sell', { type: 'sell', date: '2026-03-10', amountPLN: 1290, feePLN: 10, externalId: 'close-sell-h1' }),
  ]
  const account = (holdings: Holding[]): Account => ({
    id: 'a1', name: 'XTB', type: 'brokerage', createdAt: now, lastUpdated: now, holdings, closedHoldings: [closed],
  })

  it('is read-only: what the sale realized, its transactions, and Reopen and Delete', () => {
    portfolio.accounts = [account([])]
    portfolio.transactions = log
    render(<HoldingSlidePanel onSelect={() => {}} holding={closed} isOpen onClose={() => {}} />)

    expect(screen.getByText('10 Mar 2026')).toBeTruthy()
    expect(screen.getByText('After a 10,00 PLN fee')).toBeTruthy()
    expect(screen.getByText('+290,00 PLN')).toBeTruthy()
    expect(screen.getByText('(+29,00%)')).toBeTruthy()
    expect(screen.getAllByRole('row')).toHaveLength(3)
    const buttons = screen.getAllByRole('button').map((b) => b.textContent).filter(Boolean)
    expect(buttons).toEqual(['Reopen', 'Delete'])

    fireEvent.click(screen.getByRole('button', { name: 'Reopen' }))
    expect(portfolio.reopenPosition).toHaveBeenCalledWith('h1')
  })

  it('can’t be reopened while a rebuy with the same ticker is open', () => {
    const rebuy = { ...holding, id: 'h2', name: 'Test Holding (rebuy)', ticker: 'TST' }
    portfolio.accounts = [account([rebuy])]
    portfolio.transactions = log
    render(<HoldingSlidePanel onSelect={() => {}} holding={closed} isOpen onClose={() => {}} />)

    expect(screen.getByText('Reopen is unavailable while Test Holding (rebuy) is open in this account.')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Reopen' }) as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('HoldingSlidePanel — the Cash row', () => {
  const cash: Holding = {
    ...holding, id: 'cash_a1', name: 'Cash', category: 'cash', quantity: 1,
    purchasePrice: 1000, currentPrice: 1000, isSynthetic: true,
  }
  const now = '2026-01-02T00:00:00.000Z'
  let n = 0
  const tx = (fields: Partial<Transaction>): Transaction => {
    n += 1
    return {
      id: `c${n}`, accountId: 'a1', type: 'deposit', date: '2026-01-02', amountPLN: 100,
      externalId: `c${n}`, source: 'manual', createdAt: now, ...fields,
    }
  }
  const demo: Account = { id: 'a1', name: 'Demo Broker', type: 'brokerage', createdAt: now, lastUpdated: now, holdings: [cash] }

  function renderCash(transactions: Transaction[]) {
    portfolio.accounts = [demo]
    portfolio.transactions = transactions
    const onLocation = vi.fn()
    function Where() {
      onLocation(useLocation())
      return null
    }
    render(
      <MemoryRouter initialEntries={['/accounts/demo-broker']}>
        <HoldingSlidePanel onSelect={() => {}} holding={cash} isOpen onClose={() => {}} />
        <Where />
      </MemoryRouter>,
    )
    return { lastLocation: () => onLocation.mock.calls.at(-1)![0] as { pathname: string; search: string } }
  }

  /** The "How it adds up" table's rows as [kind, count, amount]. */
  function ledgerRows() {
    const table = screen.getByText('How it adds up').nextElementSibling!.querySelector('table')!
    return [...table.querySelectorAll('tbody tr, tfoot tr')].map((tr) =>
      [...tr.children].map((c) => c.textContent),
    )
  }

  const actions = () => screen.getAllByRole('button').map((b) => b.textContent).filter(Boolean)

  const full = [
    tx({ type: 'deposit', date: '2026-01-05', amountPLN: 2000 }),
    tx({ type: 'buy', date: '2026-01-10', amountPLN: -500, instrument: 'Acme Corp', quantity: 3 }),
    tx({ type: 'buy', date: '2026-01-11', amountPLN: -120, instrument: 'Globex Industries', quantity: 1 }),
    tx({ type: 'dividend', date: '2026-01-20', amountPLN: 12.4, relatedInstrument: 'Acme Corp' }),
    tx({ type: 'interest', date: '2026-01-21', amountPLN: 1.6 }),
    tx({ type: 'withholding_tax', date: '2026-01-20', amountPLN: -2.36, relatedInstrument: 'Acme Corp' }),
    tx({ type: 'fee', date: '2026-01-25', amountPLN: -5 }),
  ]

  it('names the account above “Cash”', () => {
    renderCash(full)
    expect(screen.getByText('Demo Broker')).toBeTruthy()
    expect(screen.getByText('Cash', { selector: 'span' })).toBeTruthy()
  })

  it('shows the balance and where it comes from, without unit, price or return fields', () => {
    renderCash(full)
    expect(screen.getByText('Available cash')).toBeTruthy()
    expect(screen.getByText('Available cash').nextElementSibling!.textContent).toBe('1 386,64 PLN')
    expect(screen.getByText('Calculated from this account’s deposits, withdrawals, trades, income, taxes and fees.')).toBeTruthy()
    for (const gone of ['Quantity', 'Avg cost / unit', 'Current price / unit', 'Unrealised P&L', 'Total return']) {
      expect(screen.queryByText(gone)).toBeNull()
    }
    expect(screen.queryByText(/Not yet refreshed/)).toBeNull()
  })

  it('adds the balance up by kind, hiding kinds with no transactions, to a total that equals it', () => {
    renderCash(full)
    expect(ledgerRows()).toEqual([
      ['Deposits', '1', '+2 000,00 PLN'],
      ['Buys', '2', '−620,00 PLN'],
      ['Dividends & interest', '2', '+14,00 PLN'],
      ['Taxes', '1', '−2,36 PLN'],
      ['Fees', '1', '−5,00 PLN'],
      ['Cash', '7', '1 386,64 PLN'],
    ])
  })

  /** The "Latest changes" rows' text, "View all →" included. */
  const latestRows = () =>
    [...screen.getByText('Latest changes').nextElementSibling!.querySelectorAll('tr')].map((tr) => tr.textContent)

  it('lists the latest changes, newest first, and links to the account’s Activity', () => {
    const { lastLocation } = renderCash(full)
    expect(latestRows()).toEqual([
      'Fee25/01/2026−5,00 PLN',
      'Interest21/01/2026+1,60 PLN',
      'DividendAcme Corp · 20/01/2026+12,40 PLN',
      'Dividend taxAcme Corp · 20/01/2026−2,36 PLN',
      'BuyGlobex Industries · 1 unit · 11/01/2026−120,00 PLN',
      'BuyAcme Corp · 3 units · 10/01/2026−500,00 PLN',
      'Deposit05/01/2026+2 000,00 PLN',
      'View all →',
    ])
    fireEvent.click(screen.getByRole('button', { name: 'View all →' }))
    expect(lastLocation()).toMatchObject({ pathname: '/activity', search: '?account=a1' })
  })

  it('stops the latest changes at ten', () => {
    const many = Array.from({ length: 12 }, (_, i) =>
      tx({ type: 'deposit', date: `2026-03-${String(i + 1).padStart(2, '0')}`, amountPLN: 10 }))
    renderCash(many)
    const rows = latestRows()
    expect(rows).toHaveLength(11)
    expect(rows[0]).toBe('Deposit12/03/2026+10,00 PLN')
    expect(rows[9]).toBe('Deposit03/03/2026+10,00 PLN')
    expect(rows[10]).toBe('View all →')
  })

  it('has no actions besides closing the panel', () => {
    renderCash(full)
    expect(actions()).toEqual(['View all →'])
  })

  it.each([
    ['emakler_import', '2 trades aren’t counted.', 'They came from an eMakler import and were paid from a bank account outside Vestly.'],
    ['bond_holding', '2 trades aren’t counted.', 'They’re bond purchases recorded with your bond holdings, paid from outside this account.'],
  ] as const)('explains trades from %s that aren’t counted', (source, title, body) => {
    renderCash([...full, tx({ type: 'buy', source }), tx({ type: 'buy', source })])
    expect(screen.getByText(title)).toBeTruthy()
    expect(screen.getByText(body)).toBeTruthy()
  })

  it('explains several uncounted trades of another kind or a mix', () => {
    renderCash([...full, tx({ type: 'buy', affectsCash: false }), tx({ type: 'buy', source: 'emakler_import' })])
    expect(screen.getByText('2 trades aren’t counted.')).toBeTruthy()
    expect(screen.getByText('They were paid from outside this account, so they don’t change its cash.')).toBeTruthy()
  })

  it.each([
    [{ source: 'emakler_import' }, 'It came from an eMakler import and was paid from a bank account outside Vestly.'],
    [{ source: 'bond_holding' }, 'It’s a bond purchase recorded with your bond holdings, paid from outside this account.'],
    [{ affectsCash: false }, 'It was paid from outside this account, so it doesn’t change the balance.'],
  ] as const)('explains a single uncounted trade in the singular (%o)', (fields, body) => {
    renderCash([...full, tx({ type: 'buy', ...fields })])
    expect(screen.getByText('1 trade isn’t counted.')).toBeTruthy()
    expect(screen.getByText(body)).toBeTruthy()
  })

  it('says nothing about uncounted trades when there are none', () => {
    renderCash(full)
    expect(screen.queryByText(/counted\./)).toBeNull()
  })

  it('points to Activity when there are no cash transactions yet', () => {
    const { lastLocation } = renderCash([tx({ type: 'buy', source: 'emakler_import' })])
    expect(screen.getByText('0,00 PLN').className).toContain('text-accent')
    expect(screen.getByText('No cash transactions yet')).toBeTruthy()
    expect(screen.queryByText('How it adds up')).toBeNull()
    expect(screen.queryByText('Latest changes')).toBeNull()
    expect(screen.getByText('1 trade isn’t counted.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Go to Activity →' }))
    expect(lastLocation()).toMatchObject({ pathname: '/activity', search: '?account=a1' })
  })

  it('warns when cash is below zero', () => {
    renderCash([tx({ type: 'buy', amountPLN: -300, quantity: 2, instrument: 'Initech' })])
    const balance = screen.getByText('Available cash').nextElementSibling!
    expect(balance.className).toContain('text-negative')
    // A true minus (U+2212), not a hyphen, in the balance and the total row.
    expect(balance.textContent).toBe('−300,00 PLN')
    expect(ledgerRows().at(-1)).toEqual(['Cash', '1', '−300,00 PLN'])
    const title = screen.getByText('Cash is below zero.')
    const note = title.parentElement!.parentElement!
    expect(note.className).toContain('bg-warningForeground')
    expect(note.lastElementChild!.textContent).toBe(
      'Some deposits for this account aren’t imported yet. Import XTB’s Cash Operations export starting from your first deposit to see the real balance.',
    )
  })

  it('doesn’t warn when cash is exactly zero', () => {
    renderCash([tx({ type: 'deposit', amountPLN: 300 }), tx({ type: 'buy', amountPLN: -300, quantity: 2, instrument: 'Initech' })])
    expect(screen.queryByText('Cash is below zero.')).toBeNull()
  })

  it('is at zero, with no warning, when fractions add up to nothing', () => {
    renderCash([tx({ type: 'deposit', amountPLN: 0.3 }), tx({ type: 'fee', amountPLN: -0.1 }), tx({ type: 'fee', amountPLN: -0.2 })])
    expect(ledgerRows().at(-1)).toEqual(['Cash', '3', '0,00 PLN'])
    expect(screen.queryByText('Cash is below zero.')).toBeNull()
  })

  it('doesn’t warn for a positive balance', () => {
    renderCash(full)
    expect(screen.queryByText('Cash is below zero.')).toBeNull()
  })

  it('leaves a real holding its actions', () => {
    render(<HoldingSlidePanel onSelect={() => {}} holding={holding} isOpen onClose={() => {}} />)
    expect(actions()).toEqual(['Edit', 'Close Position', 'Delete'])
  })
})

describe('HoldingSlidePanel — price provider off', () => {
  const listed: Holding = { ...holding, ticker: 'EXMP', exchange: 'US' }
  const coin: Holding = { ...holding, name: 'Test Coin', category: 'crypto', ticker: 'BTC', exchange: 'CC' }

  it('says the price isn’t updated and hides Refresh Price while Yahoo and EODHD are off, key or not', () => {
    settings.priceProvider = { id: 'eodhd', enabled: false, apiKey: 'fake-eodhd' }
    render(<HoldingSlidePanel onSelect={() => {}} holding={listed} isOpen onClose={() => {}} />)
    expect(screen.getByText('This price isn’t updated automatically')).toBeTruthy()
    expect(screen.getByText('Yahoo Finance and EODHD are off, so the current price is the last one you entered or imported.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Refresh Price' })).toBeNull()
  })

  it('shows Refresh Price and no warning with Yahoo on and EODHD off', () => {
    settings.exchangeRateProvider = { id: 'yahoo', enabled: true }
    render(<HoldingSlidePanel onSelect={() => {}} holding={listed} isOpen onClose={() => {}} />)
    expect(screen.queryByText('This price isn’t updated automatically')).toBeNull()
    expect(screen.getByRole('button', { name: 'Refresh Price' })).toBeTruthy()
  })

  it('names CoinGecko for crypto', () => {
    settings.coinGeckoEnabled = false
    render(<HoldingSlidePanel onSelect={() => {}} holding={coin} isOpen onClose={() => {}} />)
    expect(screen.getByText('CoinGecko is off, so the current price is the last one you entered or imported.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Refresh Price' })).toBeNull()
  })

  it('shows Refresh Price and no warning while the provider is on', () => {
    settings.priceProvider = { id: 'eodhd', enabled: true, apiKey: 'fake-eodhd' }
    render(<HoldingSlidePanel onSelect={() => {}} holding={listed} isOpen onClose={() => {}} />)
    expect(screen.queryByText('This price isn’t updated automatically')).toBeNull()
    expect(screen.getByRole('button', { name: 'Refresh Price' })).toBeTruthy()
  })

  it('crypto refreshes through CoinGecko even with EODHD off', () => {
    render(<HoldingSlidePanel onSelect={() => {}} holding={coin} isOpen onClose={() => {}} />)
    expect(screen.queryByText('This price isn’t updated automatically')).toBeNull()
    expect(screen.getByRole('button', { name: 'Refresh Price' })).toBeTruthy()
  })

  it('shows no warning for a holding nothing can price, like a bond', () => {
    render(<HoldingSlidePanel onSelect={() => {}} holding={{ ...holding, category: 'bond' }} isOpen onClose={() => {}} />)
    expect(screen.queryByText('This price isn’t updated automatically')).toBeNull()
  })
})

describe('HoldingSlidePanel — changing the ticker (#183)', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('asks for the new price of that holding only', async () => {
    settings.priceProvider = { id: 'eodhd', enabled: true, apiKey: 'fake-eodhd' }
    const listed: Holding = { ...holding, ticker: 'AAA', exchange: 'PL' }
    portfolio.accounts = [
      { id: 'a1', name: 'Test Broker', type: 'brokerage', createdAt: '', lastUpdated: '', holdings: [listed, { ...listed, id: 'h2', ticker: 'BBB' }] },
      { id: 'a2', name: 'Second Broker', type: 'brokerage', createdAt: '', lastUpdated: '', holdings: [{ ...listed, id: 'h3', accountId: 'a2', ticker: 'CCC' }] },
    ]
    const fetchMock = vi.fn(async (_url: unknown) => Response.json({ close: 50 }))
    vi.stubGlobal('fetch', fetchMock)
    render(<HoldingSlidePanel onSelect={() => {}} holding={listed} isOpen onClose={() => {}} />)

    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    fireEvent.change(screen.getByDisplayValue('AAA'), { target: { value: 'NEW' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })) })
    await waitFor(() => expect(portfolio.applyPrices).toHaveBeenCalled())

    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([expect.stringContaining('/real-time/NEW.WAR')])
    expect(portfolio.applyPrices.mock.calls[0][0]).toEqual([expect.objectContaining({ holdingId: 'h1', price: 50 })])
  })
})

describe('HoldingSlidePanel — Refresh Price', () => {
  afterEach(() => vi.unstubAllGlobals())
  const listed: Holding = { ...holding, ticker: 'AAA', exchange: 'PL' }

  /** Clicks Refresh Price with EODHD answering like this; returns the addresses asked. */
  async function refresh(answer: () => Response) {
    settings.priceProvider = { id: 'eodhd', enabled: true, apiKey: 'fake-eodhd' }
    portfolio.accounts = [
      { id: 'a1', name: 'Test Broker', type: 'brokerage', createdAt: '', lastUpdated: '', holdings: [listed, { ...listed, id: 'h2', ticker: 'BBB' }] },
    ]
    const fetchMock = vi.fn(async (_url: unknown) => answer())
    vi.stubGlobal('fetch', fetchMock)
    render(<HoldingSlidePanel onSelect={() => {}} holding={listed} isOpen onClose={() => {}} />)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Refresh Price' })) })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Refresh Price' }).hasAttribute('disabled')).toBe(false))
    return fetchMock.mock.calls.map(([url]) => String(url))
  }

  it('asks for this holding alone and saves its price', async () => {
    expect(await refresh(() => Response.json({ close: 50 }))).toEqual([expect.stringContaining('/real-time/AAA.WAR')])
    expect(portfolio.applyPrices.mock.calls).toEqual([[[expect.objectContaining({ holdingId: 'h1', price: 50 })]]])
    expect(screen.queryByText(/^Fetch failed/)).toBeNull()
  })

  it.each([
    ['is refused', () => new Response('error', { status: 500 })],
    ['has no price', () => Response.json({ close: 'NA' })],
    ['has a price of 0', () => Response.json({ close: 0 })],
  ])('says so and saves nothing when the request %s', async (_, answer) => {
    await refresh(answer)
    expect(portfolio.applyPrices).not.toHaveBeenCalled()
    expect(screen.getByText(/^Fetch failed/)).toBeTruthy()
  })
})

describe('HoldingSlidePanel — purchase history', () => {
  const onSelect = vi.fn()

  /** The table's rows after its header, each as its cells' text. `others` are in the same account. */
  function purchases(h: Holding, transactions: Transaction[], others: Partial<Account> = {}) {
    portfolio.accounts = [makeAccount({ ...others, holdings: [h, ...(others.holdings ?? [])] })]
    portfolio.transactions = transactions
    render(<HoldingSlidePanel onSelect={onSelect} holding={h} isOpen onClose={() => {}} />)
    const table = screen.getByText('Purchase History').parentElement!.querySelector('table')!
    return [...table.querySelectorAll('tr')].slice(1)
      .map((tr) => [...tr.cells].map((c) => c.textContent!.replace(/\s/g, ' ')))
  }

  describe('of a bond', () => {
    const bond = (quantity: number, purchaseDate: string, fields: Partial<Holding> = {}) =>
      makeHolding({ ticker: 'EDO0535', name: 'EDO0535', category: 'bond', purchasePrice: 100, quantity, purchaseDate, ...fields })
    const small = bond(5, '2025-05-10')
    const big = bond(20, '2025-05-02')

    it('lists the open bonds of its series in the account, marks this one and totals the series', () => {
      const others = [bond(7, '2025-06-03', { ticker: 'EDO0635', name: 'EDO0635' })]
      const closed = bond(3, '2025-05-05', { closedAt: '2025-12-01' })
      expect(purchases(small, [big, small, closed, ...others].map(buildBondBuyTransaction), {
        holdings: [big, ...others], closedHoldings: [closed],
      })).toEqual([
        ['02/05/2025', '20', '100,00 PLN', '2 000,00 PLN'],
        ['10/05/2025 · This one', '5', '100,00 PLN', '500,00 PLN'],
        ['Series total', '25', '~100,00 PLN', '2 500,00 PLN'],
      ])
    })

    it('opens another bond of the series with a click or the keyboard, and keeps focus in the panel', () => {
      purchases(small, [big, small].map(buildBondBuyTransaction), { holdings: [big] })
      const row = screen.getByRole('row', { name: 'EDO0535 bought 02/05/2025, open details' })
      row.focus()
      fireEvent.keyDown(row, { key: 'Enter' })
      expect(onSelect).toHaveBeenLastCalledWith(big.id)
      expect(document.activeElement).toBe(screen.getByRole('dialog'))
      fireEvent.click(row)
      expect(onSelect).toHaveBeenCalledTimes(2)

      fireEvent.click(screen.getByText(/This one/))
      expect(onSelect).toHaveBeenCalledTimes(2)
    })

    it('shows just its purchase when it is the only one of its series', () => {
      expect(purchases(small, [buildBondBuyTransaction(small)])).toEqual([['10/05/2025', '5', '100,00 PLN', '500,00 PLN']])
    })
  })

  it('adds up the purchases above it in the Total row, also after a partial sale', () => {
    const stock = makeHolding({ ticker: 'EXMP', quantity: 15, purchasePrice: 150 })
    const rows = purchases(stock, [
      makeBuy({ ticker: 'EXMP', date: '2025-01-10', quantity: 10, amountPLN: -1000 }),
      makeBuy({ ticker: 'EXMP', date: '2025-02-10', quantity: 10, amountPLN: -2000 }),
      makeSell({ ticker: 'EXMP', date: '2025-03-10', quantity: 5, amountPLN: 900 }),
    ])
    expect(rows).toHaveLength(3)
    expect(rows.at(-1)).toEqual(['Total', '20', '~150,00 PLN', '3 000,00 PLN'])
  })

  it("counts purchases before a split in today's shares", () => {
    portfolio.splits = new Map([['EXMP', [{ date: '2025-06-01', ratio: 2 }]]])
    const stock = makeHolding({ ticker: 'EXMP', quantity: 30, purchasePrice: 60 })
    expect(purchases(stock, [
      makeBuy({ ticker: 'EXMP', date: '2025-01-10', quantity: 10, amountPLN: -1000, pricePerUnitPLN: 100 }),
      makeBuy({ ticker: 'EXMP', date: '2025-07-10', quantity: 10, amountPLN: -800, pricePerUnitPLN: 80 }),
    ])).toEqual([
      ['10/01/2025', '20', '50,00 PLN', '1 000,00 PLN'],
      ['10/07/2025', '10', '80,00 PLN', '800,00 PLN'],
      ['Total', '30', '~60,00 PLN', '1 800,00 PLN'],
    ])
  })
})

describe('HoldingSlidePanel — dividend history', () => {
  /** The table's rows after its header, each as its cells' text. */
  function dividends(...paid: [type: 'dividend' | 'withholding_tax', day: string, amountPLN: number][]) {
    const stock = makeHolding({ ticker: 'EXMP' })
    portfolio.accounts = [makeAccount({ holdings: [stock] })]
    portfolio.transactions = paid.map(([type, day, amountPLN]) =>
      makeTransaction({ type, date: `${day}T09:00:00.000Z`, amountPLN, relatedTicker: 'EXMP', relatedHoldingId: stock.id }))
    render(<HoldingSlidePanel onSelect={() => {}} holding={stock} isOpen onClose={() => {}} />)
    const table = screen.getByText('Dividend History').parentElement!.querySelector('table')!
    return [...table.querySelectorAll('tr')].slice(1)
      .map((tr) => [...tr.cells].map((c) => c.textContent!.replace(/\s/g, ' ')))
  }

  it("splits a day's tax between its dividends by their size", () => {
    expect(dividends(
      ['dividend', '2026-02-02', 100], ['withholding_tax', '2026-02-02', -15],
      ['dividend', '2026-02-02', 50], ['withholding_tax', '2026-02-02', -7.5],
      ['dividend', '2026-01-02', 40], ['withholding_tax', '2026-01-02', -6],
    )).toEqual([
      ['02/02/2026', '+100,00 PLN', '-15,00 PLN', '+85,00 PLN'],
      ['02/02/2026', '+50,00 PLN', '-7,50 PLN', '+42,50 PLN'],
      ['02/01/2026', '+40,00 PLN', '-6,00 PLN', '+34,00 PLN'],
      ['Total (3)', '+190,00 PLN', '-28,50 PLN', '+161,50 PLN'],
    ])
  })

  it('loses no grosz to rounding', () => {
    const rows = dividends(
      ['dividend', '2026-02-02', 10], ['dividend', '2026-02-02', 10], ['dividend', '2026-02-02', 10],
      ['withholding_tax', '2026-02-02', -1],
    )
    expect(rows.map((r) => r[2])).toEqual(['-0,33 PLN', '-0,34 PLN', '-0,33 PLN', '-1,00 PLN'])
  })

  it('shows no tax on a day without any', () => {
    expect(dividends(['dividend', '2026-02-02', 10])[0]).toEqual(['02/02/2026', '+10,00 PLN', '—', '+10,00 PLN'])
  })
})
