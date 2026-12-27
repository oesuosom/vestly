import { v4 as uuidv4 } from 'uuid'
import { format, parseISO, subMonths, subYears } from 'date-fns'
import type { AssetCategory, Holding } from '@/types'
import { todayISO } from '@/utils/today'
import { decimalMarkIn, numberPart, readNumber, type DecimalMark } from './numbers'

export type ColumnMapping = {
  ticker: string
  quantity: string
  purchasePrice: string
  currentPrice: string
  purchaseDate?: string
}

export type KnownFormat = {
  id: string
  name: string
  detectHeaders: string[]
  mapping: ColumnMapping
  transform?: Record<string, (val: string, row: Record<string, string>) => string | number>
}

/**
 * Duration (in years) for each Polish government bond type.
 * OTS is a special case: 3 months instead of years.
 * To add a new bond type, just add one line here.
 */
const POLISH_BOND_DURATIONS: Record<string, number> = {
  OTS: 3,  // 3 months (special case)
  ROR: 1,  // 1 year
  DOR: 2,  // 2 years
  TOS: 3,  // 3 years
  COI: 4,  // 4 years
  ROS: 6,  // 6 years
  EDO: 10, // 10 years
  ROD: 12, // 12 years
}

/**
 * Calculate the purchase date of a Polish government bond by subtracting
 * its duration from the maturity date (DATA WYKUPU).
 *
 * @param ticker  e.g. "EDO0235" — letters-only prefix is the bond type
 * @param maturityDate  YYYY-MM-DD maturity date from the CSV
 */
function calculateBondPurchaseDate(ticker: string, maturityDate: string): string {
  const prefix = ticker.replace(/[^A-Za-z]/g, '').toUpperCase()
  const duration = POLISH_BOND_DURATIONS[prefix]

  if (duration === undefined) {
    console.warn(`[CSV] Unrecognised Polish bond type "${prefix}" from ticker "${ticker}". Falling back to today's date. Add it to POLISH_BOND_DURATIONS.`)
    return todayISO()
  }

  const maturity = parseISO(maturityDate)

  if (prefix === 'OTS') {
    return format(subMonths(maturity, duration), 'yyyy-MM-dd')
  }

  return format(subYears(maturity, duration), 'yyyy-MM-dd')
}

/** PKO lists the value of all the bonds in a row; Vestly stores the price of one. */
const perBond = (val: string, row: Record<string, string>) =>
  parsePolishNumber(val) / parseInt(row['DOSTĘPNA LICZBA OBLIGACJI'].replace(/\s/g, ''), 10)

const KNOWN_FORMATS: KnownFormat[] = [
  {
    id: 'pko_ike',
    name: 'PKO IKE (Obligacje Skarbowe)',
    detectHeaders: ['EMISJA', 'DOSTĘPNA LICZBA OBLIGACJI', 'WARTOŚĆ AKTUALNA'],
    mapping: {
      ticker: 'EMISJA',
      quantity: 'DOSTĘPNA LICZBA OBLIGACJI',
      purchasePrice: 'WARTOŚĆ NOMINALNA',
      currentPrice: 'WARTOŚĆ AKTUALNA',
      purchaseDate: 'DATA WYKUPU',
    },
    transform: {
      // Strip spaces before parseInt — Polish formatting uses a space as the
      // thousands separator and parseInt("1 000") would stop at the space.
      purchasePrice: perBond,
      currentPrice: perBond,
      quantity: (val: string) => parseInt(val.replace(/\s/g, ''), 10),
      purchaseDate: (val: string, row: Record<string, string>) =>
        calculateBondPurchaseDate(row['EMISJA'], val),
    },
  },
  // There is no XTB holdings format: XTB's export has none of the columns it
  // expected. What XTB holds is read from the .xlsx statement's Open Positions
  // sheet instead (readOpenPositions in xtbStatement.ts).
]

/**
 * Split one CSV line on `separator`, honouring double quotes.
 * A quoted field may contain the separator; `""` inside quotes is an
 * escaped quote. Naive `split(separator)` would shift every column after
 * a value like `"Obligacje, seria X"`.
 */
export function splitCSVLine(line: string, separator: string): string[] {
  const values: string[] = []
  let current = ''
  let inQuotes = false

  for (let i = 0; i < line.length; i++) {
    const char = line[i]
    if (inQuotes) {
      if (char === '"') {
        if (line[i + 1] === '"') {
          current += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        current += char
      }
    } else if (char === '"' && current.trim() === '') {
      inQuotes = true
      current = ''
    } else if (char === separator) {
      values.push(current.trim())
      current = ''
    } else {
      current += char
    }
  }
  values.push(current.trim())
  return values
}

/**
 * Parse raw CSV text into headers and rows (array of key→value objects).
 * Handles both comma and semicolon separators, quoted fields, and CRLF.
 */
export function parseCSVRaw(text: string): { headers: string[]; rows: Record<string, string>[] } {
  const lines = text.trim().split(/\r?\n/)

  const separator = lines[0].includes(';') ? ';' : ','

  const headers = splitCSVLine(lines[0], separator)
  const rows: Record<string, string>[] = []

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim()
    if (!line) continue

    const values = splitCSVLine(line, separator)
    const row: Record<string, string> = {}
    for (let j = 0; j < headers.length; j++) {
      row[headers[j]] = values[j] ?? ''
    }
    rows.push(row)
  }

  return { headers, rows }
}

/**
 * Detect which known broker format matches the given CSV headers.
 * Returns the first matching KnownFormat, or null if unrecognised.
 */
export function detectFormat(headers: string[]): KnownFormat | null {
  const headerSet = new Set(headers)
  for (const fmt of KNOWN_FORMATS) {
    if (fmt.detectHeaders.every((h) => headerSet.has(h))) {
      return fmt
    }
  }
  return null
}

/** "05.01.2026", "5/1/2026" or "05-01-2026", whichever of day and month is first. */
const YEAR_LAST = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})(?!\d)/

/**
 * Whether a file's dates have the month first ("12/31/2025"): one of them can't
 * be read day first, and none can only be read that way.
 */
function hasMonthFirst(dates: string[]): boolean {
  const found = dates.flatMap((d) => { const m = d.match(YEAR_LAST); return m ? [[Number(m[1]), Number(m[2])]] : [] })
  return found.some(([, second]) => second > 12) && !found.some(([first]) => first > 12)
}

/**
 * Normalise a date to YYYY-MM-DD. Reads YYYY-MM-DD (also with slashes or dots)
 * and DD.MM.YYYY, DD/MM/YYYY and DD-MM-YYYY, or the month first when
 * `monthFirst`. Null when it isn't a date, or the day doesn't exist.
 */
function normalizeDate(dateStr: string, monthFirst: boolean): string | null {
  const iso = dateStr.match(/^(\d{4})[./-](\d{1,2})[./-](\d{1,2})(?!\d)/)
  const last = dateStr.match(YEAR_LAST)
  if (!iso && !last) return null
  const [year, month, day] = iso
    ? [iso[1], iso[2], iso[3]]
    : [last![3], ...(monthFirst ? [last![1], last![2]] : [last![2], last![1]])]
  const date = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`
  const parsed = new Date(`${date}T00:00:00Z`)
  // "2025-02-31" parses as 3 March.
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(date) ? date : null
}

/**
 * Apply a column mapping (and optional transforms) to raw CSV rows,
 * producing Holding objects ready for import. A file with no purchase date
 * column gets today's date on every row.
 */
export function applyMapping(
  rows: Record<string, string>[],
  mapping: ColumnMapping,
  transforms: Record<string, (val: string, row: Record<string, string>) => string | number> | undefined,
  category: AssetCategory,
  accountId: string
): { holdings: Holding[]; errors: { row: number; reason: string }[] } {
  const holdings: Holding[] = []
  const errors: { row: number; reason: string }[] = []
  const now = new Date().toISOString()
  const today = todayISO()
  // "1.000" is a thousand in a file that writes "12,50", and one in a file that writes "12.50".
  const mark = decimalMarkIn(rows.flatMap((row) =>
    [mapping.quantity, mapping.purchasePrice, mapping.currentPrice].map((column) => row[column] ?? '')))
  const monthFirst = hasMonthFirst(rows.map((row) => row[mapping.purchaseDate ?? ''] ?? ''))

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    const rowNum = i + 2 // +1 for header, +1 for 1-based

    try {
      const rawTicker = row[mapping.ticker] ?? ''
      const rawQuantity = row[mapping.quantity] ?? ''
      const rawPurchasePrice = row[mapping.purchasePrice] ?? ''
      const rawCurrentPrice = row[mapping.currentPrice] ?? ''
      const rawDate = mapping.purchaseDate ? (row[mapping.purchaseDate] ?? '') : ''

      if (!rawTicker) {
        errors.push({ row: rowNum, reason: 'Missing ticker/name' })
        continue
      }

      const quantity = transforms?.quantity
        ? Number(transforms.quantity(rawQuantity, row))
        : parsePolishNumber(rawQuantity, mark)

      const purchasePrice = transforms?.purchasePrice
        ? Number(transforms.purchasePrice(rawPurchasePrice, row))
        : parsePolishNumber(rawPurchasePrice, mark)

      const currentPrice = transforms?.currentPrice
        ? Number(transforms.currentPrice(rawCurrentPrice, row))
        : parsePolishNumber(rawCurrentPrice, mark)

      if (isNaN(quantity) || quantity <= 0) {
        errors.push({ row: rowNum, reason: `Invalid quantity: "${rawQuantity}"` })
        continue
      }
      if (!isFinite(purchasePrice) || purchasePrice < 0) {
        errors.push({ row: rowNum, reason: `Invalid purchase price: "${rawPurchasePrice}"` })
        continue
      }
      if (!isFinite(currentPrice) || currentPrice < 0) {
        errors.push({ row: rowNum, reason: `Invalid current price: "${rawCurrentPrice}"` })
        continue
      }

      const purchaseDate = !mapping.purchaseDate
        ? today
        : transforms?.purchaseDate
          ? String(transforms.purchaseDate(rawDate, row))
          : normalizeDate(rawDate, monthFirst)

      if (purchaseDate === null) {
        errors.push({ row: rowNum, reason: `Unrecognised date format: "${rawDate}"` })
        continue
      }

      holdings.push({
        id: uuidv4(),
        accountId,
        name: rawTicker,
        ticker: rawTicker,
        category,
        quantity,
        purchasePrice,
        currentPrice,
        purchaseDate,
        createdAt: now,
        updatedAt: now,
      })
    } catch {
      errors.push({ row: rowNum, reason: 'Failed to parse row' })
    }
  }

  return { holdings, errors }
}

/**
 * Read a number as Polish files write it: a comma for decimals and a space
 * (often a non-breaking one) or a dot between thousands, e.g. "1 234,50" →
 * 1234.5. A unit after it ("12,50 zł") is left out. Also reads "1,234.50".
 * `mark` is the decimal mark the rest of the file uses, for a "1.000" that
 * could be either.
 */
export function parsePolishNumber(val: string, mark?: DecimalMark): number {
  return readNumber(numberPart(val), mark)
}

export type MatchResult = {
  toUpdate: { existing: Holding; parsed: Holding }[]
  toAdd: Holding[]
  toRemove: Holding[]
}

/**
 * Match parsed CSV holdings against existing holdings in an account.
 * Match criteria: ticker === ticker AND purchaseDate === purchaseDate. A file
 * with no purchase dates (`hasDates` false) matches on the ticker alone.
 *
 * - toUpdate: existing holding has a match in parsed (paired together)
 * - toAdd: parsed holding with no match in existing
 * - toRemove: existing holding with no match in parsed
 */
export function matchHoldings(
  existingHoldings: Holding[],
  parsedHoldings: Holding[],
  hasDates = true,
): MatchResult {
  const toUpdate: { existing: Holding; parsed: Holding }[] = []
  const toAdd: Holding[] = []

  const unmatchedExisting = new Set(existingHoldings.map((h) => h.id))

  for (const parsed of parsedHoldings) {
    const match = existingHoldings.find(
      (ex) =>
        unmatchedExisting.has(ex.id) &&
        ex.ticker === parsed.ticker &&
        (!hasDates || ex.purchaseDate === parsed.purchaseDate)
    )

    if (match) {
      toUpdate.push({ existing: match, parsed })
      unmatchedExisting.delete(match.id)
    } else {
      toAdd.push(parsed)
    }
  }

  const toRemove = existingHoldings.filter((h) => unmatchedExisting.has(h.id))

  return { toUpdate, toAdd, toRemove }
}
