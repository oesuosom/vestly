// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseCSVRaw } from '@/importers/csvParser'
import { makeAccount, makeHolding } from '@/test/builders'
import { portfolio, renderInProviders, seedStore } from '@/test/portfolioHarness'
import { CSVImportFlow } from './CSVImportFlow'

// A CSV file in no known format: the person matches its columns by hand. Made-up data only.

afterEach(cleanup)

/** Picks a column for a field; the open list is portalled to the end of <body>. */
function choose(field: string, column: string) {
  const row = screen.getByText(field).closest('div.flex.border-b') as HTMLElement
  fireEvent.click(within(row).getByRole('button'))
  fireEvent.click(within(document.body.lastElementChild as HTMLElement).getByRole('button', { name: column }))
}

const previewButton = () => screen.getByRole('button', { name: 'Preview Import' }) as HTMLButtonElement

describe('matching the columns of an unknown CSV file by hand', () => {
  it('needs the four required fields, then reads each from the column picked for it', () => {
    seedStore({ accounts: [makeAccount({ id: 'mb' })] })
    const { headers, rows } = parseCSVRaw('Bought;Now;Paid;Units;Symbol\n2026-01-15;12,50;10,25;4;EXMP')
    renderInProviders(
      <CSVImportFlow
        accountId="mb" accountName="Example Broker" accountType="brokerage"
        headers={headers} rawRows={rows} detectedFormat={null} onComplete={vi.fn()} onBack={vi.fn()}
      />,
    )

    choose('Ticker', 'Symbol')
    choose('Quantity', 'Units')
    choose('Purchase Price', 'Paid')
    expect(previewButton().disabled).toBe(true)
    choose('Current Price', 'Now')
    expect(previewButton().disabled).toBe(false)
    choose('Purchase Date', 'Bought')
    fireEvent.click(previewButton())
    fireEvent.click(screen.getByRole('button', { name: 'Import 1 Selected' }))

    expect(portfolio.accounts[0].holdings.filter((h) => !h.isSynthetic)).toMatchObject([
      { ticker: 'EXMP', quantity: 4, purchasePrice: 10.25, currentPrice: 12.5, purchaseDate: '2026-01-15' },
    ])
  })
  it('no date column: a holding you already have is updated and keeps its purchase date', () => {
    seedStore({ accounts: [makeAccount({
      id: 'mb', holdings: [makeHolding({ id: 'h1', accountId: 'mb', ticker: 'EXMP', quantity: 1, purchasePrice: 10, purchaseDate: '2025-01-10' })],
    })] })
    const { headers, rows } = parseCSVRaw('Symbol;Units;Paid;Now\nEXMP;4;10,25;12,50')
    renderInProviders(
      <CSVImportFlow
        accountId="mb" accountName="Example Broker" accountType="brokerage"
        headers={headers} rawRows={rows} detectedFormat={null} onComplete={vi.fn()} onBack={vi.fn()}
      />,
    )
    choose('Ticker', 'Symbol')
    choose('Quantity', 'Units')
    choose('Purchase Price', 'Paid')
    choose('Current Price', 'Now')
    fireEvent.click(previewButton())
    expect(screen.queryByText(/had errors/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Import 1 Selected' }))

    expect(portfolio.accounts[0].holdings.filter((h) => !h.isSynthetic)).toMatchObject([
      { id: 'h1', quantity: 4, currentPrice: 12.5, purchaseDate: '2025-01-10' },
    ])
  })
})
