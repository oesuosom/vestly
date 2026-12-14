import { afterEach, describe, expect, it, vi } from 'vitest'
import '@/test/pdfs/pdfjsWorker'
import { GREEN, RED, STATEMENT_LABELS, STATEMENT_VALUES, TABLE_HEADERS } from '@/importers/xtbConfirmation.fixture'
import { TEST_PDF_NAMES, xtbConfirmationPdf, xtbConfirmationPdfFile } from '@/test/pdfs/xtbConfirmationPdf'
import uprightPdf from '@/test/pdfs/xtb-confirmation-upright.pdf?inline'
import sidewaysPdf from '@/test/pdfs/xtb-confirmation-sideways.pdf?inline'
import { extractPDFLayout, meanInkColour, type LayoutPage } from './pdfText'

/** RGBA pixels: `ink` pixels of one colour, the rest white. */
function rgba(total: number, ink: number, [r, g, b]: [number, number, number]) {
  const data = new Uint8ClampedArray(total * 4).fill(255)
  for (let i = 0; i < ink; i++) data.set([r, g, b, 255], i * 4)
  return data
}

/**
 * Node has no OffscreenCanvas, so stand one in that "draws" the bitmap by
 * handing back the pixels the fake bitmap carries.
 */
function stubOffscreenCanvas() {
  class FakeOffscreenCanvas {
    private drawn: { pixels: Uint8ClampedArray } | null = null
    getContext() {
      return {
        drawImage: (bitmap: { pixels: Uint8ClampedArray }) => {
          this.drawn = bitmap
        },
        getImageData: () => ({ data: this.drawn?.pixels }),
      }
    }
  }
  vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas)
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('meanInkColour', () => {
  it('reads raw pixels, as pdf.js returns them in Node', () => {
    const img = { width: 4, height: 1, data: rgba(4, 2, [40, 160, 80]), bitmap: null }
    expect(meanInkColour(img)).toEqual([40, 160, 80])
  })

  it('reads a browser ImageBitmap when there are no raw pixels', () => {
    stubOffscreenCanvas()
    const bitmap = { width: 4, height: 1, pixels: rgba(4, 3, [200, 40, 40]) }
    const img = { width: 4, height: 1, data: null, bitmap }
    expect(meanInkColour(img)).toEqual([200, 40, 40])
  })

  it('returns null for a bitmap when there is no OffscreenCanvas to read it with', () => {
    vi.stubGlobal('OffscreenCanvas', undefined)
    const bitmap = { width: 4, height: 1, pixels: rgba(4, 3, [200, 40, 40]) }
    expect(meanInkColour({ width: 4, height: 1, data: null, bitmap })).toBeNull()
  })

  it('returns null instead of throwing when the bitmap cannot be drawn', () => {
    class ThrowingCanvas {
      getContext() {
        return {
          drawImage: () => {
            throw new Error('closed')
          },
        }
      }
    }
    vi.stubGlobal('OffscreenCanvas', ThrowingCanvas)
    const bitmap = { width: 4, height: 1 }
    expect(meanInkColour({ width: 4, height: 1, data: null, bitmap })).toBeNull()
  })
})

// ─── On a real PDF ─────────────────────────────────────────────────────────────
// The made-up XTB confirmations in src/test/pdfs, read by pdf.js itself. In
// Node: pdf.js hands pictures over differently in a browser (#156), so a change
// here still needs a check in the app (docs/technical-architecture.md, Testing).

/** Each line's cells, as text. */
const texts = (page: LayoutPage) => page.lines.map((line) => line.cells.map((cell) => cell.text))

/** Each page's lines, as text. */
const EXPECTED_PAGES = [[
  STATEMENT_LABELS,
  STATEMENT_VALUES,
  TABLE_HEADERS,
  ['1', '1000000001', 'KRU.PL', 'KRUK SA', 'XTB', '0,2500', '08.09.2026', 'rynkowe', '396,50000', '99,12500', 'Prawa ułamkowe', 'PLN', '1.0000', '0,00', '0,00', '0,00'],
  ['09:02:54', 'dot. akcji'],
  ['2', '1000000002', 'PKN.PL', 'ORLEN SA', 'XTB', '2', '09.09.2026', 'rynkowe', '60,00000', '120,00000', 'Akcje', 'PLN', '1.0000', '1,00', '0,00', '1,00'],
  ['10:15:00'],
], [
  // Page two carries the table on under its own header, without the statement header.
  TABLE_HEADERS,
  ['3', '1000000003', 'AAPL.US', 'APPLE INC', 'XTB', '0,5000', '10.09.2026', 'rynkowe', '230,00000', '115,00000', 'Akcje', 'USD', '3.7500', '0,75', '0,00', '0,75'],
  ['15:45:12'],
]]

describe('extractPDFLayout, on a real PDF', () => {
  it('reads upright pages’ cells in reading order, page by page, Polish letters included', async () => {
    const pages = await extractPDFLayout(xtbConfirmationPdfFile('upright'))
    expect(pages.map(texts)).toEqual(EXPECTED_PAGES)
  })

  it('turns sideways pages upright: the same lines and cells, at the same spacing', async () => {
    const upright = await extractPDFLayout(xtbConfirmationPdfFile('upright'))
    const sideways = await extractPDFLayout(xtbConfirmationPdfFile('sideways'))
    expect(sideways.map(texts)).toEqual(EXPECTED_PAGES)

    // Positions differ only by where the table starts on the page.
    const relative = (page: LayoutPage) => {
      const first = page.lines[0]
      return page.lines.map((line) => [
        Math.round(line.cross - first.cross),
        line.cells.map((cell) => Math.round(cell.pos - first.cells[0].pos)),
      ])
    }
    expect(sideways.map(relative)).toEqual(upright.map(relative))
  })

  it.each(['upright', 'sideways'] as const)('finds the Kupno/Sprzedaż pictures on %s pages, on their rows, green and red', async (orientation) => {
    const pages = await extractPDFLayout(xtbConfirmationPdfFile(orientation))

    expect(pages.map((page) => {
      const typ = page.lines.find((line) => line.cells[0]?.text === 'Nr')!.cells.find((cell) => cell.text === 'Typ')!
      return page.images.map((image) => ({
        pos: Math.round(image.pos - typ.pos),
        row: page.lines.findIndex((line) => line.cross === image.cross),
        ink: image.inkRGB,
      }))
    })).toEqual([
      [{ pos: 0, row: 3, ink: GREEN }, { pos: 0, row: 5, ink: RED }],
      // Each page has its own pictures, found on that page only.
      [{ pos: 0, row: 1, ink: GREEN }],
    ])
  })

  it('reads a file once, however often it is asked for', async () => {
    const file = xtbConfirmationPdfFile('upright')
    const read = vi.spyOn(file, 'arrayBuffer')

    const first = extractPDFLayout(file)
    expect(extractPDFLayout(file)).toBe(first)
    await first
    await extractPDFLayout(file)
    expect(read).toHaveBeenCalledTimes(1)

    // Another upload of the same bytes is read again.
    expect(extractPDFLayout(xtbConfirmationPdfFile('upright'))).not.toBe(first)
  })

  it('fails for a file that isn’t a PDF', async () => {
    await expect(extractPDFLayout(new File(['not a pdf'], 'notes.pdf'))).rejects.toThrow()
  })
})

describe('the test PDFs', () => {
  /** The bytes of a `?inline` import (a base64 data URL). */
  const bytesOf = (dataUrl: string) => Uint8Array.from(atob(dataUrl.split(',')[1]), (c) => c.charCodeAt(0))

  it('are what xtbConfirmationPdf.ts makes; run `npm run test-pdfs` after changing it', () => {
    expect(TEST_PDF_NAMES).toEqual({ upright: 'xtb-confirmation-upright.pdf', sideways: 'xtb-confirmation-sideways.pdf' })
    expect(bytesOf(uprightPdf)).toEqual(xtbConfirmationPdf('upright'))
    expect(bytesOf(sidewaysPdf)).toEqual(xtbConfirmationPdf('sideways'))
  })
})
