// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { portfolio, renderInProviders, seedStore } from '@/test/portfolioHarness'
import type { LayoutPage } from '@/importers/pdfText'
import { STATEMENT_PAGES } from '@/importers/revolutStatement.fixture'
import { confirmationFile, confirmationPage, KRU_ROW } from '@/importers/xtbConfirmation.fixture'
import { cashOperationsCSV, xtbStatementXLSX, type CashOpRow } from '@/importers/xtbStatement.fixture'
import type { Account } from '@/types'
import { makeAccount } from '@/test/builders'
import { UnifiedImportModal } from './UnifiedImportModal'

// The import window as a person uses it: choose files, pick an account, hand
// over to the broker's own steps. Files are in each broker's real format with
// made-up contents; format detection and the flows are real. Only the PDF
// reader is replaced, by each statement's layout.

const pdfPages = new Map<string, LayoutPage[]>()
vi.mock('@/importers/pdfText', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/importers/pdfText')>()),
  extractPDFLayout: async (file: File) => pdfPages.get(file.name) ?? [],
}))

// ─── Files ─────────────────────────────────────────────────────────────────────

const XTB_ROWS: CashOpRow[] = [
  ['Stock purchase', 'Przyklad SA', 'PRZK.PL', 'STOCK', '2026-02-10 10:00:00', -105, '90000002', 'OPEN BUY 10 @ 10.50', 'My Trades', ''],
  ['Deposit', '', '', '', '2026-02-01 08:00:00', 500, '90000001', 'Deposit', 'My Trades', ''],
]
const xtbCSV = (name = 'cash_operations.csv') =>
  new File([cashOperationsCSV(XTB_ROWS)], name, { type: 'text/csv' })

/** Two daily confirmations, one order each. */
const MONDAY = '00000000_20260908_DailyStatement.pdf'
const TUESDAY = '00000000_20260909_DailyStatement.pdf'
pdfPages.set(MONDAY, [confirmationPage([KRU_ROW])])
pdfPages.set(TUESDAY, [confirmationPage([{ ...KRU_ROW, orderNo: '1000000002', date: '09.09.2026' }])])

/** Revolut's crypto statement: one PDF, named only by an id. */
const REVOLUT = 'statement-0001.pdf'
pdfPages.set(REVOLUT, STATEMENT_PAGES.map((lines) => ({
  images: [],
  lines: lines.map((text, i) => ({ cross: i, cells: [{ text, pos: 0 }] })),
})))

/** A file as eMakler saves it, in Windows-1250; these lines are plain ASCII. */
const cp1250 = (name: string, lines: string[]) =>
  new File([Uint8Array.from(lines.join('\n'), (c) => c.charCodeAt(0))], name, { type: 'text/csv' })
const eMaklerPortfolio = () => cp1250('portfel.csv', [
  'Portfel',
  'Papier;Gielda;Liczba dostepna (Blokady);Kurs;Waluta;Wartosc;Waluta',
  'SAMPLE CORP;WWA-GPW;10;12,50;PLN;125,00;PLN',
])
const eMaklerOrders = () => cp1250('zlecenia.csv', [
  'Historia zlecen',
  'Stan;Papier;Gielda;K/S;Liczba zlecona;Liczba zrealizowana;Limit ceny;Walute;Data',
  'Zrealizowane;SAMPLE CORP;WWA-GPW;K;10;10;12,50;PLN;12.01.2026 10:00:00',
])

const ownCSV = () => new File(['Ticker,Quantity,Price\nAAPL,1,100\n'], 'my_holdings.csv', { type: 'text/csv' })
const notes = () => new File(['hello'], 'notes.txt', { type: 'text/plain' })

// ─── Harness ───────────────────────────────────────────────────────────────────

const ACCOUNTS: Account[] = [
  makeAccount({ id: 'xtb', name: 'Example Broker', type: 'brokerage' }),
  makeAccount({ id: 'xtb2', name: 'Second Broker', type: 'brokerage' }),
  makeAccount({ id: 'ikze', name: 'Example IKZE', type: 'ikze' }),
  makeAccount({ id: 'rev', name: 'Example Crypto', type: 'crypto' }),
]

const onClose = vi.fn()
const onImportDone = vi.fn()

function renderWindow({ isOpen = true, preselectedAccountId }: { isOpen?: boolean; preselectedAccountId?: string } = {}) {
  const ui = (open: boolean) => (
    <UnifiedImportModal isOpen={open} onClose={onClose} preselectedAccountId={preselectedAccountId} onImportDone={onImportDone} />
  )
  const view = renderInProviders(ui(isOpen))
  return { ...view, setOpen: (open: boolean) => view.rerender(ui(open)) }
}

const seed = (accounts = ACCOUNTS, settings = { nbpEnabled: true }) => seedStore({ accounts, settings })

beforeEach(() => {
  seed()
  // No price or rate requests are expected; fail loudly if one is made.
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 500 })))
  onClose.mockClear()
  onImportDone.mockClear()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

// ─── Helpers ───────────────────────────────────────────────────────────────────

const fileInput = () => document.body.querySelector('input[type="file"]') as HTMLInputElement

/** Choose files with the Choose Files button's file picker. */
async function choose(...files: File[]) {
  const before = fileRows().length
  fireEvent.change(fileInput(), { target: { files } })
  await waitFor(() => expect(fileRows()).toHaveLength(before + files.length))
}

/** Drag files over the window and drop them. */
async function drop(...files: File[]) {
  const target = screen.getByText('Drag & drop your import file(s) here')
  fireEvent.dragOver(target)
  fireEvent.drop(target, { dataTransfer: { files } })
  await waitFor(() => expect(fileRows()).toHaveLength(files.length))
}

/** Each chosen file's row text: its name, then its badge. */
const fileRows = () =>
  screen.queryAllByRole('button', { name: /^Remove / }).map((remove) => remove.parentElement!.textContent!)

const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement
const continueButton = () => button('Continue')
/** The account dropdown's trigger, which shows the chosen account. */
const accountTrigger = () => button(/\((Brokerage|IKZE|IKE|Crypto|Savings)\)$/)
/** Opens the account dropdown, reads its choices and closes it again. */
function accountChoices() {
  fireEvent.click(accountTrigger())
  const choices = within(document.body.lastElementChild as HTMLElement).getAllByRole('button').map((b) => b.textContent)
  fireEvent.pointerDown(document.body)
  return choices
}
const option = (name: string) =>
  within(document.body.lastElementChild as HTMLElement).getByRole('button', { name })

// ─── Tests ─────────────────────────────────────────────────────────────────────

describe('import window: choosing files', () => {
  it('with no files, Continue is off', () => {
    renderWindow()
    expect(screen.getByText('Supports CSV, XLS, XLSX, and PDF')).toBeTruthy()
    expect(continueButton().disabled).toBe(true)
  })

  it('one supported file: tagged with its kind, no warnings, Continue on', async () => {
    renderWindow()
    await choose(xtbCSV())

    expect(fileRows()).toEqual(['cash_operations.csvCash Operations'])
    expect(screen.queryByText(/not supported/)).toBeNull()
    expect(continueButton().disabled).toBe(false)
  })

  it('several files of the same kind, dropped together', async () => {
    renderWindow()
    await drop(confirmationFile(MONDAY), confirmationFile(TUESDAY))

    expect(fileRows()).toEqual([`${MONDAY}Daily Statement`, `${TUESDAY}Daily Statement`])
    expect(continueButton().disabled).toBe(false)
  })

  it('a supported file and an unsupported one: says the other is ignored, and Continue stays on', async () => {
    renderWindow()
    await choose(xtbCSV(), notes())

    expect(fileRows()).toEqual(['cash_operations.csvCash Operations', 'notes.txtUnsupported'])
    expect(screen.getByText('Some files are not supported and will be ignored')).toBeTruthy()
    expect(continueButton().disabled).toBe(false)

    // Removing it clears the warning.
    fireEvent.click(button('Remove notes.txt'))
    expect(fileRows()).toEqual(['cash_operations.csvCash Operations'])
    expect(screen.queryByText(/not supported/)).toBeNull()
  })

  it('a damaged Excel file next to a good one: listed as unsupported, and the good one still imports', async () => {
    renderWindow()
    const whole = xtbStatementXLSX()
    await choose(new File([whole.slice(0, whole.byteLength / 2)], 'damaged.xlsx'), xtbCSV())

    expect(fileRows()).toEqual(['damaged.xlsxUnsupported', 'cash_operations.csvCash Operations'])
    expect(screen.getByText('Some files are not supported and will be ignored')).toBeTruthy()
    expect(continueButton().disabled).toBe(false)
  })

  it('only unsupported files: Continue stays off and the window says why', async () => {
    renderWindow()
    await choose(notes())

    expect(screen.getByText('None of the selected files are supported')).toBeTruthy()
    expect(continueButton().disabled).toBe(true)
  })

  it('files that can’t go in one import: names the ones left for later', async () => {
    renderWindow()
    await choose(xtbCSV('2025.csv'), xtbCSV('2026.csv'), confirmationFile(MONDAY))
    const note = () => screen.queryByText(/won’t be imported this time/)?.textContent
    expect(note()).toBe(`2026.csv and ${MONDAY} won’t be imported this time. Import them separately.`)
    expect(continueButton().disabled).toBe(false)

    fireEvent.click(button(`Remove ${MONDAY}`))
    expect(note()).toBe('2026.csv won’t be imported this time. Import it separately.')
    // The first one is what the import takes.
    fireEvent.click(button('Remove 2025.csv'))
    expect(note()).toBeUndefined()
  })

  it('files that go in one import: no such note', async () => {
    renderWindow()
    await choose(confirmationFile(MONDAY), confirmationFile(TUESDAY), notes())
    expect(screen.queryByText(/won’t be imported this time/)).toBeNull()
    cleanup()
    renderWindow()
    await choose(eMaklerOrders(), eMaklerPortfolio())
    expect(screen.queryByText(/won’t be imported this time/)).toBeNull()
  })

  it('eMakler files: a tip to add both, and a warning when no exchange-rate source is on', async () => {
    seed(ACCOUNTS, { nbpEnabled: false })
    renderWindow()
    await choose(eMaklerPortfolio(), eMaklerOrders())

    expect(fileRows()).toEqual(['portfel.csvPortfolio', 'zlecenia.csvOrder History'])
    expect(screen.getByText('Tip: add both the portfolio and order-history CSV files for the best result.')).toBeTruthy()
    expect(screen.getByText(/Narodowy Bank Polski and EODHD are both off/)).toBeTruthy()
  })
})

describe('import window: choosing the account', () => {
  it('lists the accounts that fit the file first, picks the first, and lets you choose any other', async () => {
    renderWindow()
    await choose(xtbCSV())
    fireEvent.click(continueButton())

    expect(screen.getByText('(Suggested: Brokerage account)')).toBeTruthy()
    expect(screen.getByText('XTB Cash Operations')).toBeTruthy()
    expect(screen.getByText('Transaction import')).toBeTruthy()
    expect(accountTrigger().textContent).toBe('Example Broker (Brokerage)')

    fireEvent.click(accountTrigger())
    const panel = document.body.lastElementChild as HTMLElement
    expect(within(panel).getAllByRole('button').map((b) => b.textContent))
      .toEqual(['Example Broker (Brokerage)', 'Second Broker (Brokerage)', 'Example IKZE (IKZE)', 'Example Crypto (Crypto)'])
    fireEvent.click(option('Second Broker (Brokerage)'))
    expect(accountTrigger().textContent).toBe('Second Broker (Brokerage)')
  })

  it('imports into an account whose type doesn’t fit the file when you choose it, and keeps it after Back', async () => {
    renderWindow()
    await choose(xtbCSV())
    fireEvent.click(continueButton())
    fireEvent.click(accountTrigger())
    fireEvent.click(option('Example IKZE (IKZE)'))

    fireEvent.click(button('Back'))
    fireEvent.click(continueButton())
    expect(accountTrigger().textContent).toBe('Example IKZE (IKZE)')

    fireEvent.click(continueButton())
    fireEvent.click(await screen.findByRole('button', { name: 'Import 2 transactions' }))
    await waitFor(() => expect(portfolio.transactions.map((t) => t.accountId)).toEqual(['ikze', 'ikze']))
  })

  it('picks the account that fits, wherever it is in your accounts', async () => {
    renderWindow()
    await choose(eMaklerPortfolio())
    fireEvent.click(continueButton())

    expect(screen.getByText('(Suggested: IKZE account)')).toBeTruthy()
    expect(screen.getByText('Holdings import')).toBeTruthy()
    expect(accountTrigger().textContent).toBe('Example IKZE (IKZE)')
  })

  it('offers every account when none fits the file', async () => {
    renderWindow()
    await choose(ownCSV())
    fireEvent.click(continueButton())

    expect(screen.queryByText(/Suggested/)).toBeNull()
    fireEvent.click(accountTrigger())
    expect(within(document.body.lastElementChild as HTMLElement).getAllByRole('button')).toHaveLength(4)
  })

  it('arriving with an account already chosen keeps it', async () => {
    renderWindow({ preselectedAccountId: 'xtb2' })
    await choose(xtbCSV())
    fireEvent.click(continueButton())

    expect(accountTrigger().textContent).toBe('Second Broker (Brokerage)')
  })

  it('opened from an account whose type doesn’t fit the file, shows it and imports into it (#173)', async () => {
    // XTB offers IKZE accounts too, so the page's account may be the right one.
    renderWindow({ preselectedAccountId: 'ikze' })
    await choose(xtbCSV())
    fireEvent.click(continueButton())

    expect(accountTrigger().textContent).toBe('Example IKZE (IKZE)')
    fireEvent.click(continueButton())
    fireEvent.click(await screen.findByRole('button', { name: 'Import 2 transactions' }))
    await waitFor(() => expect(portfolio.transactions.map((t) => t.accountId)).toEqual(['ikze', 'ikze']))
  })

  it('with no accounts, says to create one first and Continue is off', async () => {
    seed([])
    renderWindow()
    await choose(xtbCSV())
    fireEvent.click(continueButton())

    expect(screen.getByText('No accounts exist yet. Create an account first on the Accounts page.')).toBeTruthy()
    expect(continueButton().disabled).toBe(true)
  })
})

describe('import window: handing over to the broker’s steps', () => {
  it('imports into the chosen account, then reports and closes', async () => {
    renderWindow()
    await choose(xtbCSV())
    fireEvent.click(continueButton())
    fireEvent.click(accountTrigger())
    fireEvent.click(option('Second Broker (Brokerage)'))
    fireEvent.click(continueButton())

    fireEvent.click(await screen.findByRole('button', { name: 'Import 2 transactions' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Skip' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Done' }))

    expect(portfolio.transactions.map((t) => [t.accountId, t.type])).toEqual([['xtb2', 'buy'], ['xtb2', 'deposit']])
    expect(onImportDone).toHaveBeenCalledTimes(1)
    expect(onImportDone).toHaveBeenCalledWith('2 transactions imported.')
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('every confirmation dropped together goes into one import', async () => {
    renderWindow()
    await drop(confirmationFile(MONDAY), confirmationFile(TUESDAY))
    fireEvent.click(continueButton())
    fireEvent.click(continueButton())

    expect(await screen.findByText('2 of 2 trades to import')).toBeTruthy()
  })

  it('a Revolut statement goes to the Revolut import, into the crypto account', async () => {
    renderWindow()
    await choose(new File([''], REVOLUT, { type: 'application/pdf' }))
    expect(fileRows()).toEqual([`${REVOLUT}Revolut crypto statement`])
    fireEvent.click(continueButton())
    expect(accountTrigger().textContent).toBe('Example Crypto (Crypto)')
    fireEvent.click(continueButton())

    expect(await screen.findByText('10 transactions to import')).toBeTruthy()
  })

  it('your own CSV opens the column matching with its columns', async () => {
    renderWindow()
    await choose(ownCSV())
    fireEvent.click(continueButton())
    fireEvent.click(continueButton())

    expect(await screen.findByText('1 data row found in CSV')).toBeTruthy()
  })

  it('eMakler files go to the eMakler import', async () => {
    renderWindow({ preselectedAccountId: 'ikze' })
    await choose(eMaklerPortfolio(), eMaklerOrders())
    fireEvent.click(continueButton())
    fireEvent.click(continueButton())

    // Both files are read: the holding from the portfolio, its purchase from the order history.
    expect(await screen.findByText('SAMPLE CORP')).toBeTruthy()
    expect(button('Confirm Import')).toBeTruthy()
  })
})

describe('import window: Back and Close', () => {
  it('Back from the account keeps the files; Back from the broker’s steps keeps the account', async () => {
    renderWindow()
    await choose(xtbCSV())
    fireEvent.click(continueButton())
    fireEvent.click(accountTrigger())
    fireEvent.click(option('Second Broker (Brokerage)'))

    fireEvent.click(button('Back'))
    expect(fileRows()).toEqual(['cash_operations.csvCash Operations'])

    fireEvent.click(continueButton())
    expect(accountTrigger().textContent).toBe('Second Broker (Brokerage)')
    fireEvent.click(continueButton())
    await screen.findByRole('button', { name: 'Import 2 transactions' })

    fireEvent.click(button('Back'))
    expect(accountTrigger().textContent).toBe('Second Broker (Brokerage)')
  })

  it('Back and a different kind of file: shows the first account that fits it, and imports into that one (#173)', async () => {
    seed([...ACCOUNTS, makeAccount({ id: 'rev2', name: 'Second Crypto', type: 'crypto' })])
    renderWindow()
    await choose(xtbCSV())
    fireEvent.click(continueButton())
    fireEvent.click(accountTrigger())
    fireEvent.click(option('Second Broker (Brokerage)'))

    fireEvent.click(button('Back'))
    fireEvent.click(button('Remove cash_operations.csv'))
    await choose(new File([''], REVOLUT, { type: 'application/pdf' }))
    fireEvent.click(continueButton())

    expect(accountTrigger().textContent).toBe('Example Crypto (Crypto)')
    expect(accountChoices().slice(0, 2)).toEqual(['Example Crypto (Crypto)', 'Second Crypto (Crypto)'])

    fireEvent.click(continueButton())
    // The Revolut steps name the account they import into.
    await screen.findByText('10 transactions to import')
    expect(screen.getByText('Example Crypto')).toBeTruthy()
  })

  it('opened from an account, a different one picked in the list is kept after Back (#173)', async () => {
    renderWindow({ preselectedAccountId: 'xtb2' })
    await choose(xtbCSV())
    fireEvent.click(continueButton())
    fireEvent.click(accountTrigger())
    fireEvent.click(option('Example Broker (Brokerage)'))

    fireEvent.click(button('Back'))
    fireEvent.click(continueButton())
    expect(accountTrigger().textContent).toBe('Example Broker (Brokerage)')
  })

  it('Cancel forgets the files', async () => {
    const { setOpen } = renderWindow()
    await choose(xtbCSV())
    fireEvent.click(button('Cancel'))
    expect(onClose).toHaveBeenCalledTimes(1)

    setOpen(false)
    setOpen(true)
    expect(fileRows()).toEqual([])
    expect(continueButton().disabled).toBe(true)
  })

  it('Close forgets the files and the chosen account', async () => {
    const { setOpen } = renderWindow()
    await choose(xtbCSV())
    fireEvent.click(continueButton())
    fireEvent.click(accountTrigger())
    fireEvent.click(option('Second Broker (Brokerage)'))
    fireEvent.click(button('Close'))
    expect(onClose).toHaveBeenCalledTimes(1)

    setOpen(false)
    setOpen(true)
    expect(fileRows()).toEqual([])
    await choose(xtbCSV())
    fireEvent.click(continueButton())
    expect(accountTrigger().textContent).toBe('Example Broker (Brokerage)')
    expect(portfolio.transactions).toEqual([])
  })
})
