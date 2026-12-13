import { describe, expect, it } from 'vitest'
import '@/test/pdfs/pdfjsWorker'
import { xtbConfirmationPdfFile } from '@/test/pdfs/xtbConfirmationPdf'
import { detectFileFormat } from './formatDetector'
import { parseXTBConfirmations, tradesToTransactions } from './xtbConfirmationParser'

// A made-up XTB order confirmation, from the PDF file to the transactions it
// imports: format detection, pdf.js, the layout reader and the parser, all real.

describe.each(['upright', 'sideways'] as const)('an XTB order confirmation PDF, %s', (orientation) => {
  it('is recognised by its contents', async () => {
    expect(await detectFileFormat(xtbConfirmationPdfFile(orientation))).toEqual({ type: 'xtb_confirmation' })
  })

  it('imports as a buy and a sale, with amounts, dates and order numbers from the PDF', async () => {
    const { trades, warnings, statement } = await parseXTBConfirmations([xtbConfirmationPdfFile(orientation)])
    expect(warnings).toEqual([])
    expect(statement.freeCash).toBe(12.34)

    const transactions = tradesToTransactions(trades, 'xtb', new Map())
    expect(transactions.map((t) => ({
      type: t.type, ticker: t.ticker, exchange: t.exchange, instrument: t.instrument,
      quantity: t.quantity, amountPLN: t.amountPLN, date: t.date, externalId: t.externalId,
    }))).toEqual([
      {
        type: 'buy', ticker: 'KRU', exchange: 'PL', instrument: 'KRUK SA',
        quantity: 0.25, amountPLN: -99.125, date: '2026-09-08T09:02:54.000Z', externalId: 'xtb-order:1000000001',
      },
      {
        type: 'sell', ticker: 'PKN', exchange: 'PL', instrument: 'ORLEN SA',
        quantity: 2, amountPLN: 119, date: '2026-09-09T10:15:00.000Z', externalId: 'xtb-order:1000000002',
      },
    ])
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
