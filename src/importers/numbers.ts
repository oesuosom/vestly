/**
 * Numbers as spreadsheet files write them. A comma or a dot can be the decimal
 * mark or stand between thousands: "1.234,56" and "1,234.56" are the same
 * number.
 */

export type DecimalMark = ',' | '.'

/** One mark with exactly three digits after it and one to three before: "1.234" could be 1234 or 1,234. */
const EITHER = /^[1-9]\d{0,2}[.,]\d{3}$/

/** The decimal mark `text` shows by itself, if any. `text` has no spaces or sign. */
function decimalMarkOf(text: string): DecimalMark | undefined {
  const comma = text.lastIndexOf(',')
  const dot = text.lastIndexOf('.')
  if (comma < 0 && dot < 0) return undefined
  if (comma >= 0 && dot >= 0) return comma > dot ? ',' : '.'
  const mark = comma >= 0 ? ',' : '.'
  // The same mark twice stands between thousands: "1.234.567".
  if (text.indexOf(mark) !== text.lastIndexOf(mark)) return mark === ',' ? '.' : ','
  return EITHER.test(text) ? undefined : mark
}

/** Without spaces (also non-breaking ones) and the sign, which may be U+2212. */
function parts(text: string): { sign: number; digits: string } {
  const v = text.replace(/\s/g, '')
  return { sign: /^[-\u2212]/.test(v) ? -1 : 1, digits: v.replace(/^[-+\u2212]/, '') }
}

/** The decimal mark these numbers from one file use, when they show one and agree. */
export function decimalMarkIn(texts: Iterable<string>): DecimalMark | undefined {
  const marks = new Set<DecimalMark>()
  for (const text of texts) {
    const mark = decimalMarkOf(numberPart(text))
    if (mark) marks.add(mark)
  }
  return marks.size === 1 ? [...marks][0] : undefined
}

/**
 * Read a number, or NaN when it isn't one. "1.234" and "1,234" don't say which
 * mark they use: `mark` does, and without it the one they have is the decimal mark.
 */
export function readNumber(text: string, mark?: DecimalMark): number {
  const { sign, digits } = parts(text)
  const decimal = decimalMarkOf(digits) ?? mark ?? (digits.includes(',') ? ',' : '.')
  const plain = decimal === ','
    ? /^(\d+|\d{1,3}(\.\d{3})+)?(,\d*)?$/
    : /^(\d+|\d{1,3}(,\d{3})+)?(\.\d*)?(e[-+]?\d+)?$/i
  if (!/\d/.test(digits) || !plain.test(digits)) return NaN
  const value = Number(decimal === ',' ? digits.replaceAll('.', '').replace(',', '.') : digits.replaceAll(',', ''))
  return sign * value
}

/** The number a text starts with, without what follows it: "12,50 zł" → "12,50". */
export function numberPart(text: string): string {
  const v = text.replace(/\s/g, '')
  return v.match(/^[-+\u2212]?[\d.,]*\d(e[-+]?\d+)?/i)?.[0] ?? v
}
