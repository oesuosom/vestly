/**
 * A made-up XTB daily order confirmation, as `extractPDFLayout` reads it.
 *
 * The real statements can't be committed (they carry a name and account
 * number), so this rebuilds the layout of one: cell text and relative positions
 * taken from a real KRU fractional-rights confirmation, with the account holder,
 * account number, order numbers and balances replaced by made-up values.
 *
 * Tests replace the PDF reader with `vi.mock('@/importers/pdfText')` and return
 * these pages; everything after the reader is real.
 */
import type { LayoutPage } from './pdfText'

/** Columns are evenly spaced; only their order and relative position matter. */
export const COL = (i: number) => i * 100

export const TABLE_HEADERS = [
  'Nr', 'Numer zlecenia', 'Symbol, którego', 'Nazwa', 'System', 'Typ', 'Wolumen',
  'Data i czas', 'Zlecenie', 'Cena', 'Cena całkowita', 'Klasa aktywów', 'Waluta',
  'Kurs', 'Koszty', 'Prowizja', 'Łączne koszty',
]

export const STATEMENT_LABELS = [
  'Imię i nazwisko', 'Konto', 'Waluta rachunku', 'Saldo', 'Wartość konta',
  'Wartość OMI i Praw ułamkowych', 'Depozyt zabezpieczający', 'Wolne środki',
]
export const STATEMENT_VALUES = [
  'Anonymous', '00000000', 'PLN', '12,34', '1 234,56', '1 222,22', '0,00', '12,34',
]

export type RGB = [number, number, number]

/** Ink colours sampled from real badges: XTB draws Kupno green and Sprzedaż red. */
export const GREEN: RGB = [0, 168, 80]
export const RED: RGB = [220, 40, 40]

/** One executed order, as the statement prints it. */
export type ConfirmationRow = {
  orderNo: string
  symbol: string
  name: string
  volume: string
  /** DD.MM.YYYY, with the time wrapped onto the line below. */
  date: string
  time: string
  price: string
  total: string
  assetClass: string
  /** The rest of the asset class when it wraps, e.g. "dot. akcji". */
  assetClassMore?: string
  currency: string
  fxRate: string
  costs: string
  /** The Typ badge's ink; null when the statement has no readable badge. */
  badge: RGB | null
}

/** A fractional-rights purchase of 0,25 KRU at 396,50 PLN. */
export const KRU_ROW: ConfirmationRow = {
  orderNo: '1000000001',
  symbol: 'KRU.PL',
  name: 'KRUK SA',
  volume: '0,2500',
  date: '08.09.2026',
  time: '09:02:54',
  price: '396,50000',
  total: '99,12500',
  assetClass: 'Prawa ułamkowe',
  assetClassMore: 'dot. akcji',
  currency: 'PLN',
  fxRate: '1.0000',
  costs: '0,00',
  badge: GREEN,
}

/** A sale of 2 PKN at 60,00 PLN with 1,00 PLN of costs. */
export const PKN_SALE: ConfirmationRow = {
  orderNo: '1000000002',
  symbol: 'PKN.PL',
  name: 'ORLEN SA',
  volume: '2',
  date: '09.09.2026',
  time: '10:15:00',
  price: '60,00000',
  total: '120,00000',
  assetClass: 'Akcje',
  currency: 'PLN',
  fxRate: '1.0000',
  costs: '1,00',
  badge: RED,
}

/**
 * A purchase of 0,5 AAPL at 230,00 USD, converted at 3,75 PLN per dollar
 * (431,25 PLN) with 0,75 PLN of currency-conversion costs.
 */
export const AAPL_USD_BUY: ConfirmationRow = {
  orderNo: '1000000003',
  symbol: 'AAPL.US',
  name: 'APPLE INC',
  volume: '0,5000',
  date: '10.09.2026',
  time: '15:45:12',
  price: '230,00000',
  total: '115,00000',
  assetClass: 'Akcje',
  currency: 'USD',
  fxRate: '3.7500',
  costs: '0,75',
  badge: GREEN,
}

/** One data row's cells in column order; null where the Typ badge (a picture) sits. */
export const rowCells = (row: ConfirmationRow, index: number): (string | null)[] => [
  String(index + 1), row.orderNo, row.symbol, row.name, 'XTB', null, row.volume,
  row.date, 'rynkowe', row.price, row.total, row.assetClass,
  row.currency, row.fxRate, row.costs, '0,00', row.costs,
]

const cells = (texts: (string | null)[]) =>
  texts.flatMap((text, i) => (text == null ? [] : [{ text, pos: COL(i) }]))

/**
 * One statement page holding `rows`. Each row's Typ cell is absent from the
 * text, as in the real document: it is a raster badge, read from `images`.
 */
export function confirmationPage(rows: ConfirmationRow[] = [KRU_ROW]): LayoutPage {
  const lines: LayoutPage['lines'] = [
    { cross: 0, cells: cells(STATEMENT_LABELS) },
    { cross: 10, cells: cells(STATEMENT_VALUES) },
    { cross: 100, cells: cells(TABLE_HEADERS) },
  ]
  const images: LayoutPage['images'] = []

  rows.forEach((row, i) => {
    const cross = 200 + i * 20
    lines.push({
      cross,
      cells: cells(rowCells(row, i)),
    })
    // Continuation: the time wraps under the date, and a long class under itself.
    lines.push({
      cross: cross + 8,
      cells: [
        { text: row.time, pos: COL(7) },
        ...(row.assetClassMore ? [{ text: row.assetClassMore, pos: COL(11) }] : []),
      ],
    })
    if (row.badge) images.push({ pos: COL(5), cross, inkRGB: row.badge })
  })

  return { lines, images }
}

export const confirmationFile = (name = '00000000_20260908_DailyStatement.pdf') =>
  new File([''], name, { type: 'application/pdf' })
