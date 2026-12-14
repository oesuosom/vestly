/**
 * Builds small made-up PDFs laid out like an XTB daily order confirmation, so
 * the tests can run the real PDF reader (pdf.js) on a real file.
 *
 * The orders are the made-up ones in xtbConfirmation.fixture.ts: no name,
 * account number or real balances. Tickers and company names are real public
 * ones, as on a real confirmation.
 *
 * Two layouts, as XTB has sent both:
 *   - upright: a landscape page, text read left to right;
 *   - sideways: the same table on a portrait page, its text turned a quarter
 *     turn so it runs down the page. This is what XTB's PDFs mostly are.
 *
 * Each data row's Typ cell is a small coloured picture (green Kupno, red
 * Sprzedaż), not text, as on a real confirmation.
 *
 * Two pages: the statement header and the table on the first, the table
 * carrying on with its own header on the second, as a longer statement does.
 *
 * The PDFs next to this file are its output. After changing it, rebuild them
 * with `npm run test-pdfs`; a test fails while they differ.
 *
 * Written by hand rather than with a library: a PDF is a short text file with
 * a table of byte offsets, and this keeps the output byte-for-byte the same on
 * every run (no dates, no ids).
 */
import {
  AAPL_USD_BUY,
  KRU_ROW,
  PKN_SALE,
  STATEMENT_LABELS,
  STATEMENT_VALUES,
  TABLE_HEADERS,
  rowCells,
  type ConfirmationRow,
  type RGB,
} from '@/importers/xtbConfirmation.fixture'

export type Orientation = 'upright' | 'sideways'

/**
 * The orders on every test PDF, page by page: a green KRU buy and a red PKN
 * sale in PLN, then a green AAPL buy in USD.
 */
export const TEST_PDF_PAGES: ConfirmationRow[][] = [[KRU_ROW, PKN_SALE], [AAPL_USD_BUY]]

export const TEST_PDF_NAMES: Record<Orientation, string> = {
  upright: 'xtb-confirmation-upright.pdf',
  sideways: 'xtb-confirmation-sideways.pdf',
}

// ─────────────────────────────────────────
// Layout, in reading order
// ─────────────────────────────────────────

const FONT_SIZE = 5
/** Distance between table columns, along a line. */
const COLUMN = 46
/** Distance between the statement header's columns. */
const HEADER_COLUMN = 100
const MARGIN = 20

/** Across the page: header labels, their values, the table header, then rows. */
const LABELS_AT = 0
const VALUES_AT = 10
const TABLE_HEADER_AT = 40
const rowAt = (i: number) => 60 + i * 20
/** The time and a long asset class wrap onto a line just under their row. */
const WRAP = 7

const PICTURE = { width: 6, height: 3 }

type Placed = { text: string; pos: number; cross: number }

/** One page's text. Rows are numbered on from `firstNr`, across pages. */
function placeText(rows: ConfirmationRow[], firstPage: boolean, firstNr: number): Placed[] {
  const out: Placed[] = []
  const line = (texts: (string | null)[], cross: number, step = COLUMN) =>
    texts.forEach((text, i) => { if (text != null) out.push({ text, pos: i * step, cross }) })

  if (firstPage) {
    line(STATEMENT_LABELS, LABELS_AT, HEADER_COLUMN)
    line(STATEMENT_VALUES, VALUES_AT, HEADER_COLUMN)
  }
  line(TABLE_HEADERS, TABLE_HEADER_AT)
  rows.forEach((row, i) => {
    line(rowCells(row, firstNr + i), rowAt(i))
    out.push({ text: row.time, pos: 7 * COLUMN, cross: rowAt(i) + WRAP })
    if (row.assetClassMore) out.push({ text: row.assetClassMore, pos: 11 * COLUMN, cross: rowAt(i) + WRAP })
  })
  return out
}

// ─────────────────────────────────────────
// Page geometry
// ─────────────────────────────────────────

const PAGE: Record<Orientation, { width: number; height: number }> = {
  upright: { width: 842, height: 595 },
  sideways: { width: 595, height: 842 },
}

/**
 * Where a reading-order point lands on the page, and the matrix that draws
 * text (or a picture) there. Upright text runs left to right; sideways text
 * runs down the page, each next line further left.
 */
function onPage(orientation: Orientation, pos: number, cross: number) {
  const { width, height } = PAGE[orientation]
  return orientation === 'upright'
    ? { x: MARGIN + pos, y: height - MARGIN * 2 - cross, a: 1, b: 0, c: 0, d: 1 }
    : { x: width - MARGIN * 2 - cross, y: height - MARGIN - pos, a: 0, b: -1, c: 1, d: 0 }
}

// ─────────────────────────────────────────
// Text encoding
// ─────────────────────────────────────────

/**
 * Helvetica is one of the fonts every PDF reader has, so nothing is embedded.
 * Its usual encoding has no Polish letters; these codes are given them by name.
 */
const POLISH: Record<string, [number, string]> = {
  Ł: [0x80, 'Lslash'], ł: [0x81, 'lslash'], ą: [0x82, 'aogonek'], ę: [0x83, 'eogonek'],
  ś: [0x84, 'sacute'], ć: [0x85, 'cacute'], ż: [0x86, 'zdotaccent'], ź: [0x87, 'zacute'],
  ń: [0x88, 'nacute'], ó: [0x89, 'oacute'],
}

const DIFFERENCES = `[${0x80} ${Object.values(POLISH).sort((p, q) => p[0] - q[0]).map(([, name]) => `/${name}`).join(' ')}]`

/** A PDF string literal, one byte per character. */
function pdfString(text: string): number[] {
  const bytes = [0x28] // (
  for (const ch of text) {
    const polish = POLISH[ch]
    const code = polish ? polish[0] : ch.charCodeAt(0)
    if (!polish && code > 0x7e) throw new Error(`No code for “${ch}” in the test PDF font`)
    if (ch === '(' || ch === ')' || ch === '\\') bytes.push(0x5c)
    bytes.push(code)
  }
  bytes.push(0x29) // )
  return bytes
}

const ascii = (s: string) => Array.from(s, (c) => c.charCodeAt(0))
const num = (n: number) => String(Math.round(n * 100) / 100)

// ─────────────────────────────────────────
// PDF writer
// ─────────────────────────────────────────

function contentStream(orientation: Orientation, rows: ConfirmationRow[], firstPage: boolean, firstNr: number): number[] {
  const out: number[] = []
  for (const { text, pos, cross } of placeText(rows, firstPage, firstNr)) {
    const { x, y, a, b, c, d } = onPage(orientation, pos, cross)
    const m = [a, b, c, d].map((v) => v * FONT_SIZE)
    out.push(...ascii(`BT /F1 1 Tf ${m.map(num).join(' ')} ${num(x)} ${num(y)} Tm `), ...pdfString(text), ...ascii(' Tj ET\n'))
  }
  rows.forEach((row, i) => {
    if (!row.badge) return
    const { x, y, a, b, c, d } = onPage(orientation, 5 * COLUMN, rowAt(i))
    const m = [a * PICTURE.width, b * PICTURE.width, c * PICTURE.height, d * PICTURE.height]
    out.push(...ascii(`q ${m.map(num).join(' ')} ${num(x)} ${num(y)} cm /Im${i} Do Q\n`))
  })
  return out
}

/** A small picture filled with one colour, as raw RGB bytes. */
function picture([r, g, b]: RGB): number[] {
  return Array.from({ length: PICTURE.width * PICTURE.height }, () => [r, g, b]).flat()
}

/** A complete PDF file, one page per entry of `pages`. */
export function xtbConfirmationPdf(
  orientation: Orientation,
  pages: ConfirmationRow[][] = TEST_PDF_PAGES,
): Uint8Array<ArrayBuffer> {
  const { width, height } = PAGE[orientation]

  // Objects 1–3 are the catalog, the page list and the font; each page then
  // takes one object for itself, one for its contents and one per picture.
  const objects: number[][] = []
  const pageRefs: number[] = []
  let next = 4
  let nr = 0
  const pageObjects: number[][] = []
  pages.forEach((rows, p) => {
    const self = next
    const contents = self + 1
    const pictures = rows.flatMap((row, i) => (row.badge ? [{ name: `Im${i}`, rgb: row.badge }] : []))
    const firstPicture = contents + 1
    next = firstPicture + pictures.length
    pageRefs.push(self)

    pageObjects.push(
      ascii(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /Font << /F1 3 0 R >> ` +
        `/XObject << ${pictures.map((pic, i) => `/${pic.name} ${firstPicture + i} 0 R`).join(' ')} >> >> /Contents ${contents} 0 R >>`,
      ),
      stream('', contentStream(orientation, rows, p === 0, nr)),
      ...pictures.map((pic) => stream(
        `/Type /XObject /Subtype /Image /Width ${PICTURE.width} /Height ${PICTURE.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 `,
        picture(pic.rgb),
      )),
    )
    nr += rows.length
  })

  objects.push(
    ascii('<< /Type /Catalog /Pages 2 0 R >>'),
    ascii(`<< /Type /Pages /Kids [${pageRefs.map((ref) => `${ref} 0 R`).join(' ')}] /Count ${pages.length} >>`),
    ascii(`<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding << /Type /Encoding /BaseEncoding /WinAnsiEncoding /Differences ${DIFFERENCES} >> >>`),
    ...pageObjects,
  )

  const bytes: number[] = [...ascii('%PDF-1.4\n%'), 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]
  const offsets: number[] = []
  objects.forEach((body, i) => {
    offsets.push(bytes.length)
    bytes.push(...ascii(`${i + 1} 0 obj\n`), ...body, ...ascii('\nendobj\n'))
  })
  const xref = bytes.length
  bytes.push(...ascii(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`))
  for (const offset of offsets) bytes.push(...ascii(`${String(offset).padStart(10, '0')} 00000 n \n`))
  bytes.push(...ascii(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`))
  return Uint8Array.from(bytes)
}

function stream(dict: string, data: number[]): number[] {
  return [...ascii(`<< ${dict}/Length ${data.length} >>\nstream\n`), ...data, ...ascii('\nendstream')]
}

/** The test PDF as a File, as the import window receives it. */
export const xtbConfirmationPdfFile = (orientation: Orientation) =>
  new File([xtbConfirmationPdf(orientation)], TEST_PDF_NAMES[orientation], { type: 'application/pdf' })
