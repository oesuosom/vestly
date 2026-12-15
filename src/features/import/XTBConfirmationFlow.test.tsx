// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PortfolioProvider, usePortfolio } from '@/context/PortfolioContext'
import { SettingsProvider } from '@/context/SettingsContext'
import { KEYS } from '@/storage/portfolioStore'
import type { LayoutPage } from '@/importers/pdfText'
import { AAPL_USD_BUY, KRU_ROW, PKN_SALE, confirmationFile, confirmationPage } from '@/importers/xtbConfirmation.fixture'
import { makeAccount, makeBuy, TEST_NOW } from '@/test/builders'
import { XTBConfirmationFlow } from './XTBConfirmationFlow'

// The flow from made-up daily confirmations to the done screen. The PDF reader
// is replaced by the statement's layout; everything after it is real.

let pages: LayoutPage[] = []
vi.mock('@/importers/pdfText', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/importers/pdfText')>()),
  extractPDFLayout: async () => pages,
}))

let portfolio: ReturnType<typeof usePortfolio>

function Spy() {
  const value = usePortfolio()
  useEffect(() => { portfolio = value })
  return null
}

const onComplete = vi.fn()
const onBack = vi.fn()

function renderFlow(files = [confirmationFile()]) {
  return render(
    <PortfolioProvider>
      <SettingsProvider>
        <Spy />
        <XTBConfirmationFlow accountId="xtb" files={files} onComplete={onComplete} onBack={onBack} />
      </SettingsProvider>
    </PortfolioProvider>,
  )
}

beforeEach(() => {
  pages = [confirmationPage([KRU_ROW, PKN_SALE])]
  localStorage.clear()
  localStorage.setItem(KEYS.VERSION, JSON.stringify({ version: '5.0.0', createdAt: TEST_NOW, updatedAt: TEST_NOW }))
  localStorage.setItem(KEYS.ACCOUNTS, JSON.stringify([makeAccount({ id: 'xtb', name: 'Example Broker' })]))
  localStorage.setItem(KEYS.SNAPSHOTS, '[]')
  localStorage.setItem(KEYS.TRANSACTIONS, '[]')
  // No price or rate requests are expected; fail loudly if one is made.
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 500 })))
  onComplete.mockClear()
  onBack.mockClear()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const importButton = () => screen.getByRole('button', { name: /^Import \d+ trades?$/ }) as HTMLButtonElement
const tradeBox = (ticker: string) => screen.getByRole('checkbox', { name: new RegExp(`^Import ${ticker},`) }) as HTMLInputElement
/** A trade's row in the preview, found from its tick box. */
const tradeRow = (ticker: string) => tradeBox(ticker).closest('label')!.parentElement as HTMLElement
const saved = () => portfolio.transactions.map((t) => [t.type, t.ticker, t.quantity, t.amountPLN, t.externalId])

/** The statement's KRU buy as an earlier import saved it. */
const savedKru = (fields: Parameters<typeof makeBuy>[0] = {}) => makeBuy({
  accountId: 'xtb', ticker: 'KRU', quantity: 0.25, amountPLN: -99.125,
  date: '2026-09-08T09:02:54.000Z', externalId: 'xtb-order:1000000001', source: 'xtb_confirmation', ...fields,
})

/** Import, then skip creating holdings, up to the done screen. */
async function importAndFinish() {
  fireEvent.click(importButton())
  fireEvent.click(await screen.findByRole('button', { name: 'Skip' }))
  await screen.findByRole('button', { name: 'Done' })
}

describe('XTB order confirmations: preview', () => {
  it('shows each trade with the amount it will save, and the statement’s free cash', async () => {
    renderFlow()
    expect(await screen.findByText('2 of 2 trades to import')).toBeTruthy()

    expect(tradeBox('KRU').checked).toBe(true)
    expect(within(tradeRow('KRU')).getByText('KRUK SA')).toBeTruthy()
    expect(tradeRow('KRU').textContent).toBe('KRUKRUK SA0,25 @ 396,50 PLN · 8 Sep 2026Buy-99 PLN')

    // A sale's costs come off its proceeds.
    expect(tradeRow('PKN').textContent).toBe('PKNORLEN SA2 @ 60,00 PLN · 9 Sep 2026Sell119 PLN')

    expect(screen.getByText('Example Broker')).toBeTruthy()
    expect(screen.getByText('Free cash on statement').nextElementSibling!.textContent).toBe('12 PLN')
    expect(importButton().textContent).toBe('Import 2 trades')
  })

  it('shows a foreign trade’s unit price in its own currency, and the amount it will save in PLN (#174)', async () => {
    // 0,5 AAPL at 230 USD, converted at 3,75 with 0,75 PLN of costs: 432 PLN.
    pages = [confirmationPage([AAPL_USD_BUY])]
    renderFlow()
    expect(await screen.findByText('1 of 1 trade to import')).toBeTruthy()
    expect(tradeRow('AAPL').textContent).toBe('AAPLAPPLE INC0,5 @ 230,00 USD · 10 Sep 2026Buy-432 PLN')
  })

  it('Import saves exactly what the preview showed, once, and Done reports it', async () => {
    renderFlow()
    await screen.findByText('2 of 2 trades to import')

    // A second click while importing does nothing.
    fireEvent.click(importButton())
    fireEvent.click(screen.getByRole('button', { name: 'Importing…' }))

    // Neither stock has a holding yet; skip creating them.
    fireEvent.click(await screen.findByRole('button', { name: 'Skip' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Done' }))

    expect(saved()).toEqual([
      ['buy', 'KRU', 0.25, -99.125, 'xtb-order:1000000001'],
      ['sell', 'PKN', 2, 119, 'xtb-order:1000000002'],
    ])
    expect(portfolio.transactions.every((t) => t.accountId === 'xtb' && t.source === 'xtb_confirmation')).toBe(true)
    expect(onComplete).toHaveBeenCalledTimes(1)
    expect(onComplete.mock.calls[0][0]).toBe('2 transactions imported.')
  })

  it('an unticked trade is left out', async () => {
    renderFlow()
    await screen.findByText('2 of 2 trades to import')

    fireEvent.click(tradeBox('PKN'))
    expect(screen.getByText('1 of 2 trades to import')).toBeTruthy()
    expect(importButton().textContent).toBe('Import 1 trade')

    await importAndFinish()
    expect(saved()).toEqual([['buy', 'KRU', 0.25, -99.125, 'xtb-order:1000000001']])
  })

  it('a trade whose direction couldn’t be read has to be set first, and is saved as set', async () => {
    pages = [confirmationPage([{ ...KRU_ROW, badge: null }])]
    renderFlow()

    expect(await screen.findByText(/could not be read automatically/)).toBeTruthy()
    expect(within(tradeRow('KRU')).getByText('—')).toBeTruthy()
    expect(importButton().disabled).toBe(true)

    fireEvent.click(within(tradeRow('KRU')).getByRole('button', { name: /Set…/ }))
    fireEvent.click(within(document.body.lastElementChild as HTMLElement).getByRole('button', { name: 'Sell' }))

    expect(screen.queryByText(/could not be read automatically/)).toBeNull()
    expect(within(tradeRow('KRU')).getByText('99 PLN')).toBeTruthy()
    expect(importButton().disabled).toBe(false)

    fireEvent.click(importButton())
    await screen.findByRole('button', { name: 'Done' })
    expect(saved()).toEqual([['sell', 'KRU', 0.25, 99.125, 'xtb-order:1000000001']])
  })

  it('a trade already saved from XTB’s Cash Operations is shown as a likely duplicate and left unticked', async () => {
    // The same KRU buy, from the other export: its own id, the settlement time and a rounded amount.
    localStorage.setItem(KEYS.TRANSACTIONS, JSON.stringify([makeBuy({
      accountId: 'xtb', ticker: 'KRU', quantity: 0.25, amountPLN: -99.13,
      date: '2026-09-08T15:00:00.000Z', externalId: 'xtb-cash:90000001', source: 'xtb_import',
    })]))
    renderFlow()

    expect(await screen.findByText('1 of 2 trades to import')).toBeTruthy()
    expect(screen.getByText('1 looks like a transaction you already have')).toBeTruthy()
    expect(within(tradeRow('KRU')).getByText('Matches an existing transaction from 8 Sep 2026')).toBeTruthy()
    expect(tradeBox('KRU').checked).toBe(false)
    expect(tradeBox('PKN').checked).toBe(true)

    await importAndFinish()
    expect(saved()).toEqual([
      ['buy', 'KRU', 0.25, -99.13, 'xtb-cash:90000001'],
      ['sell', 'PKN', 2, 119, 'xtb-order:1000000002'],
    ])
  })

  it('importing the same statement again shows its trades as already imported, with nothing to import (#176)', async () => {
    renderFlow()
    await screen.findByText('2 of 2 trades to import')
    await importAndFinish()
    cleanup()

    renderFlow()
    expect(await screen.findByText('0 of 2 trades to import')).toBeTruthy()
    expect(screen.getByText('2 already imported')).toBeTruthy()
    // Each row keeps its amount, and says Imported where Buy or Sell is picked.
    expect(tradeRow('KRU').textContent).toBe('KRUKRUK SA0,25 @ 396,50 PLN · 8 Sep 2026Imported-99 PLN')
    expect(tradeRow('PKN').textContent).toBe('PKNORLEN SA2 @ 60,00 PLN · 9 Sep 2026Imported119 PLN')
    for (const ticker of ['KRU', 'PKN']) {
      expect(tradeBox(ticker).checked).toBe(false)
      expect(tradeBox(ticker).disabled).toBe(true)
    }
    expect(screen.getByRole('checkbox', { name: 'Import KRU, order 1000000001, already imported' })).toBeTruthy()
    expect(screen.queryByText(/like a transaction you already have/)).toBeNull()
    expect(importButton().disabled).toBe(true)
    expect(portfolio.transactions).toHaveLength(2)
  })

  it('with one trade already imported, imports and reports only the new one (#176)', async () => {
    localStorage.setItem(KEYS.TRANSACTIONS, JSON.stringify([savedKru()]))
    renderFlow()
    expect(await screen.findByText('1 of 2 trades to import')).toBeTruthy()
    expect(screen.getByText('1 already imported')).toBeTruthy()
    expect(tradeBox('PKN').checked).toBe(true)
    expect(importButton().textContent).toBe('Import 1 trade')

    await importAndFinish()
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(onComplete.mock.calls[0][0]).toBe('1 transaction imported.')
    expect(saved()).toEqual([
      ['buy', 'KRU', 0.25, -99.125, 'xtb-order:1000000001'],
      ['sell', 'PKN', 2, 119, 'xtb-order:1000000002'],
    ])
  })

  it('names the account when a trade was imported into another one (#176)', async () => {
    localStorage.setItem(KEYS.ACCOUNTS, JSON.stringify([
      makeAccount({ id: 'xtb', name: 'Example Broker' }),
      makeAccount({ id: 'other', name: 'Second Broker' }),
    ]))
    localStorage.setItem(KEYS.TRANSACTIONS, JSON.stringify([savedKru({ accountId: 'other' })]))
    renderFlow()
    expect(await screen.findByText('1 already imported into Second Broker')).toBeTruthy()
    expect(tradeBox('KRU').disabled).toBe(true)
  })

  it('an already imported trade needs no direction, and shows the amount it was saved with (#176)', async () => {
    // Its picture can't be read; it was set to Sell by hand the first time.
    pages = [confirmationPage([{ ...KRU_ROW, badge: null }])]
    localStorage.setItem(KEYS.TRANSACTIONS, JSON.stringify([savedKru({ type: 'sell', amountPLN: 99.125 })]))
    renderFlow()
    expect(await screen.findByText('1 already imported')).toBeTruthy()
    expect(screen.queryByText(/could not be read automatically/)).toBeNull()
    expect(within(tradeRow('KRU')).getByText('99 PLN')).toBeTruthy()
  })

  it('a new order just like one already imported is not taken for it (#176)', async () => {
    // The same stock, size and price bought twice that day, as two orders.
    pages = [confirmationPage([KRU_ROW, { ...KRU_ROW, orderNo: '1000000009' }])]
    localStorage.setItem(KEYS.TRANSACTIONS, JSON.stringify([savedKru()]))
    renderFlow()
    expect(await screen.findByText('1 of 2 trades to import')).toBeTruthy()
    expect(screen.queryByText(/like a transaction you already have/)).toBeNull()
    expect((screen.getByRole('checkbox', { name: 'Import KRU, order 1000000009' }) as HTMLInputElement).checked).toBe(true)
  })

  it('says so when the statements hold no orders, and lists why per file', async () => {
    pages = [{ lines: [{ cross: 0, cells: [{ text: 'Nothing here', pos: 0 }] }], images: [] }]
    renderFlow([confirmationFile('empty.pdf')])

    expect(await screen.findByText('No executed orders found in these statements.')).toBeTruthy()
    expect(screen.getByText('1 warning')).toBeTruthy()
    expect(screen.getByText('empty.pdf')).toBeTruthy()
    expect(screen.getByText('No executed orders found in this statement.')).toBeTruthy()
    expect(importButton().disabled).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(onBack).toHaveBeenCalledTimes(1)
  })

  it('shows the error and a way back when the files can’t be read at all', async () => {
    pages = null as unknown as LayoutPage[]
    renderFlow()

    expect(await screen.findByText(/^Failed to parse PDF: /)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Back/ }))
    expect(onBack).toHaveBeenCalledTimes(1)
  })
})

describe('XTB order confirmations: creating the missing holdings', () => {
  it('creates a holding for each ticked stock from the imported trades', async () => {
    pages = [confirmationPage([KRU_ROW])]
    renderFlow()
    await screen.findByText('1 of 1 trade to import')
    fireEvent.click(importButton())

    fireEvent.click(await screen.findByRole('button', { name: 'Create 1 holding' }))
    await screen.findByRole('button', { name: 'Done' })

    const holdings = () => portfolio.accounts[0].holdings.filter((h) => !h.isSynthetic)
    await waitFor(() => expect(holdings()).toHaveLength(1))
    expect(holdings()[0]).toMatchObject({
      ticker: 'KRU',
      name: 'KRUK SA',
      quantity: 0.25,
      purchasePrice: 396.5,
    })
  })
})
