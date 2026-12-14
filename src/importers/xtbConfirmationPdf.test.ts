import { describe, expect, it } from 'vitest'
import '@/test/pdfs/pdfjsWorker'
import type { Transaction } from '@/types'
import { TEST_PDF_NAMES, xtbConfirmationPdfFile } from '@/test/pdfs/xtbConfirmationPdf'
import { detectFileFormat } from './formatDetector'
import { parseXTBConfirmations, tradesToTransactions } from './xtbConfirmationParser'

// A made-up XTB order confirmation, from the PDF file to the transactions it
// imports: format detection, pdf.js, the layout reader and the parser, all real.

const summary = (transactions: Transaction[]) => transactions.map((t) => ({
  type: t.type, ticker: t.ticker, exchange: t.exchange, instrument: t.instrument,
  quantity: t.quantity, amountPLN: t.amountPLN, date: t.date, externalId: t.externalId,
}))

const EXPECTED = [
  {
    type: 'buy', ticker: 'KRU', exchange: 'PL', instrument: 'KRUK SA',
    quantity: 0.25, amountPLN: -99.125, date: '2026-09-08T09:02:54.000Z', externalId: 'xtb-order:1000000001',
  },
  {
    type: 'sell', ticker: 'PKN', exchange: 'PL', instrument: 'ORLEN SA',
    quantity: 2, amountPLN: 119, date: '2026-09-09T10:15:00.000Z', externalId: 'xtb-order:1000000002',
  },
  {
    type: 'buy', ticker: 'AAPL', exchange: 'US', instrument: 'APPLE INC',
    quantity: 0.5, amountPLN: -432, date: '2026-09-10T15:45:12.000Z', externalId: 'xtb-order:1000000003',
  },
]

describe.each(['upright', 'sideways'] as const)('an XTB order confirmation PDF, %s', (orientation) => {
  it('is recognised by its contents', async () => {
    expect(await detectFileFormat(xtbConfirmationPdfFile(orientation))).toEqual({ type: 'xtb_confirmation' })
  })

  it('imports every order on both pages, with amounts, dates and order numbers from the PDF', async () => {
    const { trades, warnings, statement } = await parseXTBConfirmations([xtbConfirmationPdfFile(orientation)])
    expect(warnings).toEqual([])
    expect(statement.freeCash).toBe(12.34)
    expect(summary(tradesToTransactions(trades, 'xtb', new Map()))).toEqual(EXPECTED)
  })

  it('converts the dollar trade on page two at its own rate, costs included', async () => {
    const { trades } = await parseXTBConfirmations([xtbConfirmationPdfFile(orientation)])
    const aapl = tradesToTransactions(trades, 'xtb', new Map()).find((t) => t.ticker === 'AAPL')!

    // 115 USD × 3,75 = 431,25 PLN, plus 0,75 PLN of conversion costs.
    expect(aapl).toMatchObject({
      amountPLN: -432,
      pricePerUnitPLN: 864,
      originalCurrency: 'USD',
      pricePerUnitOriginal: 230,
    })
  })
})

describe('both test PDFs dropped at once', () => {
  // Two files read side by side by the real pdf.js. They hold the same orders,
  // as when a statement is dropped twice, so each order is imported once.
  const both = () => [xtbConfirmationPdfFile('upright'), xtbConfirmationPdfFile('sideways')]

  it('are both recognised', async () => {
    expect(await Promise.all(both().map(detectFileFormat))).toEqual([{ type: 'xtb_confirmation' }, { type: 'xtb_confirmation' }])
  })

  it('import each order once, and say the second file added nothing', async () => {
    const { trades, warnings } = await parseXTBConfirmations(both())
    expect(summary(tradesToTransactions(trades, 'xtb', new Map()))).toEqual(EXPECTED)
    expect(warnings).toEqual([{ fileName: TEST_PDF_NAMES.sideways, message: 'No executed orders found in this statement.' }])
  })
})

describe('a PDF that isn’t an XTB confirmation', () => {
  it('is not recognised, and says so', async () => {
    expect(await detectFileFormat(new File(['not a pdf'], 'notes.pdf', { type: 'application/pdf' })))
      .toEqual({ type: 'unsupported', reason: 'Unrecognised PDF: notes.pdf' })
  })

  it('is listed as unreadable when imported anyway', async () => {
    const { trades, warnings } = await parseXTBConfirmations([new File(['not a pdf'], 'notes.pdf')])
    expect(trades).toEqual([])
    expect(warnings).toEqual([{ fileName: 'notes.pdf', message: expect.stringMatching(/^Failed to read PDF: /) }])
  })
})
