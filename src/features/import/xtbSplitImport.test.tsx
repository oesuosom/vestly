// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { portfolio, renderInProviders, seedStore } from '@/test/portfolioHarness'
import { getRealizedPnL } from '@/domain/calculations'
import { loadSplitLookups } from '@/storage/splitStorage'
import { resetSplitLookupFailures } from '@/services/market-data/splitLookup'
import {
  cashOperationsSheet,
  closedPositionsSheet,
  openPositionsSheet,
  xtbStatementFile,
  type CashOpRow,
} from '@/importers/xtbStatement.fixture'
import { makeAccount } from '@/test/builders'
import { XTBTransactionFlow } from './XTBTransactionFlow'

// #124, from upload to the holdings check: 10 made-up shares bought for
// 1,000 PLN on 2 Jan, a 2-for-1 split on 6 Jan, and XTB holding 20 today.
// Made-up instrument, amounts and ids only.

const BUY: CashOpRow = ['Stock purchase', 'Example Corp', 'EXMP.US', 'STOCK', '2026-01-02 10:00:00', -1000, '91000001', 'OPEN BUY 10 @ 100.00', 'My Trades', '71000001']
const statement = () => xtbStatementFile('PLN_statement.xlsx', {
  sheets: [
    closedPositionsSheet(),
    cashOperationsSheet([BUY]),
    openPositionsSheet('PLN', [{
      instrument: 'Example Corp', ticker: 'EXMP.US', category: 'STOCK', currentPrice: 55, rate: 1,
      lots: [{ id: '71000001', volume: 20, openPrice: 50, openTime: '2026-01-02 10:00:00' }],
    }]),
  ],
})

let splitsAnswer: unknown
const fetchMock = vi.fn(async (input: unknown) => {
  const url = String(input)
  if (url.startsWith('/api/eodhd/splits/EXMP.US')) return Response.json(splitsAnswer)
  return new Response('not found', { status: 404 })
})

beforeEach(() => {
  seedStore({
    accounts: [makeAccount({ id: 'xtb' })],
    settings: { nbpEnabled: false, priceProvider: { id: 'eodhd', apiKey: 'fake-eodhd', enabled: true }, exchangeRateProvider: { id: 'yahoo', enabled: false } },
  })
  resetSplitLookupFailures()
  splitsAnswer = [{ date: '2026-01-06', split: '2.000000/1.000000' }]
  fetchMock.mockClear()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

async function importStatement({ toDone = true } = {}) {
  renderInProviders(<XTBTransactionFlow accountId="xtb" file={statement()} onComplete={vi.fn()} onBack={vi.fn()} />)
  fireEvent.click(await screen.findByRole('button', { name: /^Import 1 transaction/ }))
  fireEvent.click(await screen.findByRole('button', { name: /^Create 1 holding/ }))
  if (toDone) await waitFor(() => expect(screen.getByRole('button', { name: 'Done' })).toBeTruthy())
}

const exmp = () => portfolio.accounts[0].holdings.find((h) => h.ticker === 'EXMP')

describe('an XTB import of a stock that split since it was bought', () => {
  it('looks the split up on EODHD, creates 20 shares at 50 PLN, and the holdings check matches XTB', async () => {
    await importStatement()
    expect(fetchMock.mock.calls.map(([u]) => String(u))).toEqual([expect.stringContaining('/api/eodhd/splits/EXMP.US?')])
    expect(loadSplitLookups().EXMP.splits).toEqual([{ date: '2026-01-06', ratio: 2 }])
    expect(exmp()).toMatchObject({ quantity: 20, purchasePrice: 50 })
    expect(screen.queryByText(/XTB’s statement shows/)).toBeNull()
    expect(screen.getByText(/^Your 1 holding matches XTB’s statement/)).toBeTruthy()
    // The rows are kept as XTB recorded them.
    expect(portfolio.transactions.find((t) => t.type === 'buy')?.quantity).toBe(10)
  })

  it('selling all 20 for 1,100 PLN afterwards realizes 100 PLN', async () => {
    await importStatement()
    const sale = { ...portfolio.transactions.find((t) => t.type === 'buy')!, id: 's', externalId: 's', type: 'sell' as const, date: '2026-01-20T10:00:00.000Z', quantity: 20, amountPLN: 1100 }
    expect(getRealizedPnL([...portfolio.transactions, sale], portfolio.splits)).toBe(100)
  })

  it('closing the window while it looks the split up imports nothing', async () => {
    let answer: (() => void) | undefined
    fetchMock.mockImplementationOnce(() => new Promise<Response>((resolve) => { answer = () => resolve(Response.json(splitsAnswer)) }))
    const { rerender } = renderInProviders(<XTBTransactionFlow accountId="xtb" file={statement()} onComplete={vi.fn()} onBack={vi.fn()} />)
    fireEvent.click(await screen.findByRole('button', { name: /^Import 1 transaction/ }))
    expect(screen.getByRole('button', { name: 'Importing…' })).toBeTruthy()
    await waitFor(() => expect(answer).toBeDefined())

    rerender(<></>)
    answer!()
    await waitFor(() => expect(loadSplitLookups().EXMP).toBeDefined())
    await act(async () => {})
    expect(portfolio.transactions).toEqual([])
  })

  it('without the split known, the import still finishes, as before', async () => {
    splitsAnswer = []
    await importStatement({ toDone: false })
    expect(await screen.findByText(/XTB’s statement shows/)).toBeTruthy()
    expect(exmp()).toMatchObject({ quantity: 10, purchasePrice: 100 })
  })
})
