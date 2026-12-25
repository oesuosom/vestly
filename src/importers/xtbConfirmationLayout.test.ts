/**
 * Layout-level regression tests for the XTB confirmation parser.
 *
 * They read the made-up statement in xtbConfirmation.fixture.ts, rebuilt from
 * the layout `extractPDFLayout` produces for a real one.
 */
import { describe, it, expect, vi } from 'vitest'
import type { LayoutPage } from './pdfText'
import { COL, GREEN, KRU_ROW, confirmationPage } from './xtbConfirmation.fixture'

vi.mock('./pdfText', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./pdfText')>()),
  extractPDFLayout: vi.fn(),
}))

const { extractPDFLayout } = await import('./pdfText')
const { parseXTBConfirmations } = await import('./xtbConfirmationParser')

const cells = (texts: string[]) => texts.map((text, i) => ({ text, pos: COL(i) }))

const statementPage = (badge: [number, number, number] | null): LayoutPage =>
  confirmationPage([{ ...KRU_ROW, badge }])

const file = (name = 'statement.pdf') => new File([''], name, { type: 'application/pdf' })

function mockPages(...pages: LayoutPage[][]) {
  const fn = vi.mocked(extractPDFLayout)
  fn.mockReset()
  for (const p of pages) fn.mockResolvedValueOnce(p)
}

describe('parseXTBConfirmations, layout level', () => {
  it('reads every column of a fractional-rights purchase', async () => {
    mockPages([statementPage(GREEN)])
    const { trades, warnings, statement } = await parseXTBConfirmations([file()])

    expect(warnings).toEqual([])
    expect(statement.freeCash).toBe(12.34)
    expect(trades).toHaveLength(1)
    expect(trades[0]).toMatchObject({
      direction: 'buy',
      orderNo: '1000000001',
      ticker: 'KRU',
      exchange: 'PL',
      instrument: 'KRUK SA',
      quantity: 0.25,
      unitPriceOriginal: 396.5,
      currency: 'PLN',
      fxRate: 1,
      totalCosts: 0,
      grossPLN: 99.125,
      // Merged from the continuation line.
      date: '2026-09-08T09:02:54.000Z',
    })
  })

  it('leaves direction unset when there is no readable badge', async () => {
    mockPages([statementPage(null)])
    const { trades } = await parseXTBConfirmations([file()])
    expect(trades[0].direction).toBeNull()
  })

  it('leaves direction unset when the badge is a colour it cannot read', async () => {
    mockPages([statementPage([128, 128, 128])])
    const { trades } = await parseXTBConfirmations([file()])
    expect(trades[0].direction).toBeNull()
  })

  it('warns instead of throwing when a file has no table', async () => {
    mockPages([{ lines: [{ cross: 0, cells: cells(['Nothing here']) }], images: [] }])
    const { trades, warnings } = await parseXTBConfirmations([file('empty.pdf')])

    expect(trades).toEqual([])
    expect(warnings).toHaveLength(1)
    expect(warnings[0].message).toMatch(/No executed orders/)
  })
})
