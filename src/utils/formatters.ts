import { format, parseISO, subMonths, subYears } from 'date-fns'
import type { DateRange } from '@/types'

/** Format a number with Polish thousand spacing, e.g. "127 450". */
export function formatPLNNumber(value: number): string {
  return Math.round(value).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
}

/** Format a number as PLN with Polish spacing, e.g. "127 450 PLN". */
export function formatPLN(value: number): string {
  return `${formatPLNNumber(value)} PLN`
}

/**
 * Format a number as PLN with 2 decimal places and Polish-style thousand
 * separators — intended for detail / drawer views where precision matters.
 * e.g. 1 234,56 PLN
 */
export function formatPLNDetail(value: number): string {
  return formatMoneyDetail(value, 'PLN')
}

/**
 * Format an amount in its own currency with 2 decimal places and Polish-style
 * thousand separators, e.g. "10,25 USD" or "1 234,56 PLN".
 */
export function formatMoneyDetail(value: number, currency: string): string {
  const [intPart, decPart] = value.toFixed(2).split('.')
  const intFormatted = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
  return `${intFormatted},${decPart} ${currency}`
}

/** Format a number as a percentage, e.g. "+7,3%" or "7,3%". */
export function formatPercent(value: number, showSign = false, decimals = 1): string {
  const sign = showSign && value > 0 ? '+' : ''
  return `${sign}${value.toFixed(decimals).replace('.', ',')}%`
}

/**
 * Format a quantity (shares, crypto units) with Polish separators.
 * Strips trailing decimal zeros; auto-expands to 8 places for tiny values (< 0.001).
 * e.g. 1 234,5 or 0,00012345
 */
export function formatQuantity(value: number, maxDecimals = 4): string {
  return formatDecimals(value, value < 0.001 ? 8 : maxDecimals)
}

/** Polish separators and up to `decimals` places, without trailing zeros. */
function formatDecimals(value: number, decimals: number): string {
  const [intPart, decPart = ''] = value.toFixed(decimals).split('.')
  const intFormatted = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
  const trimmedDec = decPart.replace(/0+$/, '')
  return trimmedDec ? `${intFormatted},${trimmedDec}` : intFormatted
}

/**
 * Format a quantity for a narrow table column: the bigger it is, the fewer
 * decimals, so it stays on one line. Whole numbers under a million are exact.
 * e.g. <0,00001 · 0,000123 · 123,4568 · 1 234,57 · 12 346 · 1,23M
 */
export function formatQuantityShort(value: number): string {
  const size = Math.abs(value)
  if (size > 0 && size < 0.00001) return '<0,00001'
  if (size < 0.001) return formatDecimals(value, 6)
  if (size < 1_000) return formatDecimals(value, 4)
  if (size < 10_000) return formatDecimals(value, 2)
  if (size < 999_999.5) return formatDecimals(value, 0) // from there on it rounds to a million
  return `${formatDecimals(value / 1_000_000, size < 1_000_000_000 ? 2 : 0)}M`
}

/**
 * Latin letters that are letters of their own rather than accented ones, so
 * `normalize('NFD')` leaves them whole and the slug would drop them.
 */
const LATIN_LETTERS: Record<string, string> = {
  ł: 'l', đ: 'd', ð: 'd', ø: 'o', ß: 'ss', æ: 'ae', œ: 'oe', þ: 'th', ı: 'i', ħ: 'h', ŀ: 'l', ŧ: 't',
}

/**
 * Convert a name to a URL-safe slug, e.g. "IKE PKO" → "ike-pko", "Złote" → "zlote".
 * Empty when the name has no Latin letters or digits.
 */
export function slugify(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[łđðøßæœþıħŀŧ]/g, (c) => LATIN_LETTERS[c])
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
}

/** Format an ISO date string to "14 Feb 2026". */
export function formatDate(isoDate: string): string {
  return format(parseISO(isoDate), 'd MMM yyyy')
}

/** Format an ISO date string for chart tooltips, e.g. "14/02/26". */
export function formatTooltipDate(isoDate: string): string {
  return format(parseISO(isoDate), 'dd/MM/yy')
}

/** Format a YYYY-MM string to "Feb 2026". */
export function formatMonth(yearMonth: string): string {
  return format(parseISO(`${yearMonth}-01`), 'MMM yyyy')
}

/** Return the human-readable date range label for the chart controls, e.g. "Apr 2025 to Apr 2026". */
export function getDateRangeLabel(dateRange: DateRange, earliestDate?: string): string {
  const now = new Date()
  const end = format(now, 'MMM yyyy')
  if (dateRange === 'ALL') {
    if (!earliestDate) return ''
    return `${format(parseISO(earliestDate), 'MMM yyyy')} to ${end}`
  }
  const startDate: Date =
    dateRange === '1M' ? subMonths(now, 1) :
    dateRange === '3M' ? subMonths(now, 3) :
    dateRange === '6M' ? subMonths(now, 6) :
    subYears(now, 1)
  return `${format(startDate, 'MMM yyyy')} to ${end}`
}

/** "1 transaction", "48 transactions". */
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
