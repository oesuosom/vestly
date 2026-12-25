// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PortfolioProvider, usePortfolio } from '@/context/PortfolioContext'
import { SettingsProvider } from '@/context/SettingsContext'
import { KEYS } from '@/storage/portfolioStore'
import { cashOperationsCSV, type CashOpRow } from '@/importers/xtbStatement.fixture'
import type { UnmatchedRow, UnresolvedRow } from '@/importers/xtbPostProcessing'
import { makeAccount, TEST_NOW } from '@/test/builders'
import { UnmatchedStep, type UnmatchedConfirmPayload } from './XTBReconcileSteps'
import { XTBTransactionFlow } from './XTBTransactionFlow'

// The step that creates holdings for bought stocks that have none yet. First
// through a whole made-up XTB import, then the step on its own.

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

/** The option in the open dropdown, which is portalled to the end of <body>. */
const option = (name: string) =>
  within(document.body.lastElementChild as HTMLElement).getByRole('button', { name })

/** Opens the dropdown in `row` currently showing `current`, and picks `next`. */
function choose(row: HTMLElement, current: string, next: string) {
  fireEvent.click(within(row).getByRole('button', { name: current }))
  fireEvent.click(option(next))
}

const rowOf = (name: string) => screen.getByRole('checkbox', { name: `Create holding: ${name}` }).closest('tr')!
const box = (name: string) => screen.getByRole('checkbox', { name: `Create holding: ${name}` }) as HTMLInputElement
const createButton = () => screen.getByRole('button', { name: /^Create \d+ holdings?$/ }) as HTMLButtonElement

// ─── Through an XTB import ─────────────────────────────────────────────────────

const buy = (instrument: string, ticker: string, time: string, amount: number, id: string, comment: string): CashOpRow =>
  ['Stock purchase', instrument, ticker, 'STOCK', time, amount, id, comment, 'My Trades', '']

const ROWS: CashOpRow[] = [
  buy('Example Fund', '', '2026-02-12 10:00:00', -40, '90000004', 'OPEN BUY 2 @ 20.00'),
  buy('Wzor SA', 'WZOR.PL', '2026-02-11 10:00:00', -50, '90000003', 'OPEN BUY 5 @ 10.00'),
  buy('Przyklad SA', 'PRZK.PL', '2026-02-10 10:00:00', -105, '90000002', 'OPEN BUY 10 @ 10.50'),
  ['Deposit', '', '', '', '2026-02-01 08:00:00', 500, '90000001', 'Deposit', 'My Trades', ''],
]

let portfolio: ReturnType<typeof usePortfolio>

function Spy() {
  const value = usePortfolio()
  useEffect(() => { portfolio = value })
  return null
}

describe('creating the missing holdings after an XTB import', () => {
  beforeEach(() => {
    localStorage.clear()
    localStorage.setItem(KEYS.VERSION, JSON.stringify({ version: '5.0.0', createdAt: TEST_NOW, updatedAt: TEST_NOW }))
    localStorage.setItem(KEYS.ACCOUNTS, JSON.stringify([makeAccount({ id: 'xtb' })]))
    localStorage.setItem(KEYS.SNAPSHOTS, '[]')
    localStorage.setItem(KEYS.TRANSACTIONS, '[]')
    // No price or rate requests are expected; fail loudly if one is made.
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 500 })))
  })

  async function importUpToHoldings() {
    render(
      <PortfolioProvider>
        <SettingsProvider>
          <Spy />
          <XTBTransactionFlow
            accountId="xtb"
            file={new File([cashOperationsCSV(ROWS)], 'cash_operations.csv', { type: 'text/csv' })}
            onComplete={vi.fn()}
            onBack={vi.fn()}
          />
        </SettingsProvider>
      </PortfolioProvider>,
    )
    fireEvent.click(await screen.findByRole('button', { name: /^Import \d+ transactions$/ }))
    await screen.findByRole('button', { name: /^Create \d+ holdings?$/ })
  }

  const holdings = () => portfolio.accounts[0].holdings.filter((h) => !h.isSynthetic)

  it('lists each stock with what the trades say, all ticked', async () => {
    await importUpToHoldings()

    expect(screen.getByText('Resolved Instruments')).toBeTruthy()
    expect(screen.getByText('Unresolved Instruments')).toBeTruthy()
    expect(within(rowOf('PRZK')).getAllByRole('cell').map((c) => c.textContent))
      .toEqual(['', 'PRZK', 'Przyklad SA', 'PL', 'Stock', '10', '11 PLN'])
    expect(within(rowOf('Example Fund')).getAllByRole('cell').map((c) => c.textContent))
      .toEqual(['', '', 'Example Fund', '—', 'Stock', '2', '20 PLN'])
    expect([box('PRZK'), box('WZOR'), box('Example Fund')].every((b) => b.checked)).toBe(true)
    expect(createButton().textContent).toBe('Create 3 holdings')
  })

  it('an unticked row is left out, and the ticker, exchange and category chosen are what is saved', async () => {
    await importUpToHoldings()

    fireEvent.click(box('WZOR'))
    choose(rowOf('PRZK'), 'Stock', 'ETF')
    fireEvent.change(screen.getByRole('textbox', { name: 'Ticker for Example Fund' }), { target: { value: 'exfd' } })
    choose(rowOf('Example Fund'), '—', 'XETRA')
    choose(rowOf('Example Fund'), 'Stock', 'ETF')
    fireEvent.click(createButton())

    await waitFor(() => expect(holdings()).toHaveLength(2))
    expect(holdings().map((h) => [h.name, h.ticker, h.exchange, h.category, h.quantity, h.purchasePrice])).toEqual([
      ['Przyklad SA', 'PRZK', 'PL', 'etf', 10, 10.5],
      ['Example Fund', 'EXFD', 'XETRA', 'etf', 2, 20],
    ])
    // The fund's trades now carry the ticker typed for it.
    expect(portfolio.transactions.find((t) => t.instrument === 'Example Fund')).toMatchObject({ ticker: 'EXFD', exchange: 'XETRA' })
  })

  it('Skip creates nothing', async () => {
    await importUpToHoldings()
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }))
    await screen.findByRole('button', { name: 'Done' })
    expect(holdings()).toEqual([])
  })
})

// ─── The step on its own ───────────────────────────────────────────────────────

const MATCHED: UnmatchedRow[] = [
  { instrument: 'Przyklad SA', ticker: 'PRZK', exchange: 'PL', totalQuantity: 10, avgCostPLN: 10.5, earliestDate: '2026-02-10', suggestedCategory: 'etf' },
  { instrument: 'Wzor SA', ticker: 'WZOR', exchange: 'PL', totalQuantity: 5, avgCostPLN: 10, earliestDate: '2026-02-11' },
]
const UNRESOLVED: UnresolvedRow[] = [
  { instrument: 'Example Fund', totalQuantity: 2, avgCostPLN: 20, earliestDate: '2026-02-12' },
]

describe('UnmatchedStep', () => {
  const onConfirm = vi.fn<(payload: UnmatchedConfirmPayload) => void>()
  const onSkip = vi.fn()
  beforeEach(() => {
    onConfirm.mockClear()
    onSkip.mockClear()
  })

  const step = (rows = MATCHED, unresolvedRows = UNRESOLVED) =>
    <UnmatchedStep rows={rows} unresolvedRows={unresolvedRows} onConfirm={onConfirm} onSkip={onSkip} />

  it('starts with a stock’s suggested category', () => {
    render(step())
    expect(within(rowOf('PRZK')).getByRole('button', { name: 'ETF' })).toBeTruthy()
    expect(within(rowOf('WZOR')).getByRole('button', { name: 'Stock' })).toBeTruthy()
  })

  it('offers the categories as the rest of the app writes them, ETF in capitals (#175)', () => {
    render(step())
    fireEvent.click(within(rowOf('WZOR')).getByRole('button', { name: 'Stock' }))
    expect(within(document.body.lastElementChild as HTMLElement).getAllByRole('button').map((o) => o.textContent)).toEqual(['Stock', 'ETF', 'Bond', 'Crypto', 'Cash'])
  })

  it('“select all” unticks and reticks each table, and nothing ticked disables Create', () => {
    render(step())
    const allResolved = screen.getByRole('checkbox', { name: 'Select all resolved instruments' }) as HTMLInputElement
    const allUnresolved = screen.getByRole('checkbox', { name: 'Select all unresolved instruments' }) as HTMLInputElement
    expect(allResolved.checked).toBe(true)

    fireEvent.click(allResolved)
    expect([box('PRZK').checked, box('WZOR').checked, box('Example Fund').checked]).toEqual([false, false, true])
    expect(createButton().textContent).toBe('Create 1 holding')

    fireEvent.click(allUnresolved)
    expect(box('Example Fund').checked).toBe(false)
    expect(createButton().textContent).toBe('Create 0 holdings')
    expect(createButton().disabled).toBe(true)

    // With one ticked, “select all” ticks the rest.
    fireEvent.click(box('WZOR'))
    expect(allResolved.checked).toBe(false)
    fireEvent.click(allResolved)
    expect([box('PRZK').checked, box('WZOR').checked]).toEqual([true, true])
    fireEvent.click(allUnresolved)
    expect(box('Example Fund').checked).toBe(true)
  })

  it('Create passes on the choices; Skip passes on nothing', () => {
    render(step())
    fireEvent.click(box('Example Fund'))
    fireEvent.click(box('Example Fund'))
    fireEvent.click(box('PRZK'))
    fireEvent.click(createButton())

    const payload = onConfirm.mock.calls[0][0]
    expect([...payload.checkedTickers]).toEqual(['WZOR'])
    expect([...payload.checkedInstruments]).toEqual(['Example Fund'])

    fireEvent.click(screen.getByRole('button', { name: 'Skip' }))
    expect(onSkip).toHaveBeenCalledTimes(1)
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })

  it('shows only the tables it has rows for', () => {
    render(step(MATCHED, []))
    expect(box('PRZK')).toBeTruthy()
    expect(screen.queryByText('Resolved Instruments')).toBeNull()
    expect(screen.queryByText('Unresolved Instruments')).toBeNull()
    expect(screen.queryByRole('checkbox', { name: 'Select all unresolved instruments' })).toBeNull()
  })

  it('new rows start the choices over', () => {
    const { rerender } = render(step())
    fireEvent.click(box('PRZK'))
    fireEvent.change(screen.getByRole('textbox', { name: 'Ticker for Example Fund' }), { target: { value: 'EXFD' } })

    rerender(step([...MATCHED], [...UNRESOLVED]))
    expect(box('PRZK').checked).toBe(true)
    expect((screen.getByRole('textbox', { name: 'Ticker for Example Fund' }) as HTMLInputElement).value).toBe('')
    expect(createButton().textContent).toBe('Create 3 holdings')
  })
})
