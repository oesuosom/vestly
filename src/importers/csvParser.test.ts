import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeHolding } from '@/test/builders'
import { applyMapping, detectFormat, matchHoldings, parseCSVRaw } from './csvParser'

afterEach(() => { vi.useRealTimers() })

describe('parseCSVRaw', () => {
  it('parses comma-separated rows', () => {
    const { headers, rows } = parseCSVRaw('a,b,c\n1,2,3')
    expect(headers).toEqual(['a', 'b', 'c'])
    expect(rows).toEqual([{ a: '1', b: '2', c: '3' }])
  })

  it('detects semicolon separator from the header line', () => {
    const { headers, rows } = parseCSVRaw('a;b\n1;2')
    expect(headers).toEqual(['a', 'b'])
    expect(rows).toEqual([{ a: '1', b: '2' }])
  })

  it('keeps separators inside quoted fields', () => {
    const { rows } = parseCSVRaw('name,qty\n"Obligacje, seria X",5')
    expect(rows).toEqual([{ name: 'Obligacje, seria X', qty: '5' }])
  })

  it('unescapes doubled quotes inside quoted fields', () => {
    const { rows } = parseCSVRaw('name,qty\n"say ""hi""",1')
    expect(rows).toEqual([{ name: 'say "hi"', qty: '1' }])
  })

  it('parses quoted headers', () => {
    const { headers } = parseCSVRaw('"a,x";"b"\n1;2')
    // header line contains a ';' so separator is ';'
    expect(headers).toEqual(['a,x', 'b'])
  })

  it('handles CRLF line endings', () => {
    const { rows } = parseCSVRaw('a,b\r\n1,2\r\n3,4')
    expect(rows).toEqual([
      { a: '1', b: '2' },
      { a: '3', b: '4' },
    ])
  })

  it('skips blank lines and fills missing trailing columns', () => {
    const { rows } = parseCSVRaw('a,b,c\n1,2\n\n4,5,6')
    expect(rows).toEqual([
      { a: '1', b: '2', c: '' },
      { a: '4', b: '5', c: '6' },
    ])
  })
})

/** Reads a CSV with the columns `t;q;paid;now` and, when it has one, `date`. */
function read(csv: string) {
  const { headers, rows } = parseCSVRaw(csv)
  const mapping = {
    ticker: 't', quantity: 'q', purchasePrice: 'paid', currentPrice: 'now',
    ...(headers.includes('date') && { purchaseDate: 'date' }),
  }
  return applyMapping(rows, mapping, undefined, 'stock', 'acc-1')
}

describe('a file with no purchase date column', () => {
  it('gives every row today’s date', () => {
    vi.useFakeTimers({ now: new Date(2026, 2, 14, 12), toFake: ['Date'] })
    const { holdings, errors } = read('t;q;paid;now\nACME;1;10;12\nBETA;2;20;22')
    expect(errors).toEqual([])
    expect(holdings.map((h) => [h.ticker, h.purchaseDate])).toEqual([['ACME', '2026-03-14'], ['BETA', '2026-03-14']])
  })

  it('a PKO file whose date column is set to None is read too', () => {
    vi.useFakeTimers({ now: new Date(2026, 2, 14, 12), toFake: ['Date'] })
    const { headers, rows } = parseCSVRaw(
      'EMISJA;DOSTĘPNA LICZBA OBLIGACJI;WARTOŚĆ NOMINALNA;WARTOŚĆ AKTUALNA;DATA WYKUPU\nEDO0235;10;1000;1100;2035-02-01',
    )
    const format = detectFormat(headers)!
    const { holdings, errors } = applyMapping(rows, { ...format.mapping, purchaseDate: '' }, format.transform, 'bond', 'acc-1')
    expect(errors).toEqual([])
    expect(holdings).toMatchObject([{ ticker: 'EDO0235', quantity: 10, purchaseDate: '2026-03-14' }])
  })

  it('an empty cell in a date column that was picked is still an error', () => {
    expect(read('t;q;paid;now;date\nACME;1;10;12;').errors).toEqual([{ row: 2, reason: 'Unrecognised date format: ""' }])
  })
})

describe('numbers with a thousands separator', () => {
  const numbers = (csv: string) => read(csv).holdings.map((h) => [h.quantity, h.purchasePrice, h.currentPrice])

  it('reads both ways of writing them', () => {
    expect(numbers('t;q;paid;now\nACME;2;1.234,56;1.300,00')).toEqual([[2, 1234.56, 1300]])
    expect(numbers('t;q;paid;now\nACME;2;1,234.56;1,300.00')).toEqual([[2, 1234.56, 1300]])
  })

  it('1.000 is a thousand when the file’s other numbers have a decimal comma', () => {
    expect(numbers('t;q;paid;now\nACME;1.000;12,50;13,00')).toEqual([[1000, 12.5, 13]])
  })

  it('1.000 is one when they have a decimal point', () => {
    expect(numbers('t;q;paid;now\nACME;1.000;12.50;13.00')).toEqual([[1, 12.5, 13]])
  })

  it('a unit after the number is fine; a number that can’t be read is an error', () => {
    expect(numbers('t;q;paid;now\nACME;5 szt.;12,50 zł;13,00 PLN')).toEqual([[5, 12.5, 13]])
    expect(read('t;q;paid;now\nACME;5;1.23.45;13').errors).toEqual([{ row: 2, reason: 'Invalid purchase price: "1.23.45"' }])
  })
})

describe('purchase dates', () => {
  const dates = (...cells: string[]) => {
    const { holdings, errors } = read(['t;q;paid;now;date', ...cells.map((d) => `ACME;1;10;12;${d}`)].join('\n'))
    return [...holdings.map((h) => h.purchaseDate), ...errors.map((e) => e.reason)]
  }

  it('reads day first, with dots, slashes or dashes, and year first', () => {
    expect(dates('5.01.2026', '05/01/2026', '05-01-2026', '2026-01-05', '2026/1/5', '2026-01-05 14:37:04'))
      .toEqual(Array(6).fill('2026-01-05'))
  })

  it('reads the month first when a date in the file can’t be anything else', () => {
    expect(dates('12/31/2025', '01/05/2026')).toEqual(['2025-12-31', '2026-01-05'])
  })

  it('stays day first when the file has a date that must be', () => {
    expect(dates('31/12/2025', '01/05/2026', '12/31/2025')).toEqual([
      '2025-12-31', '2026-05-01', 'Unrecognised date format: "12/31/2025"',
    ])
  })

  it('refuses a day that doesn’t exist', () => {
    expect(dates('2025-02-31', '31.02.2025', '2025-13-01', '29.02.2024')).toEqual([
      '2024-02-29',
      'Unrecognised date format: "2025-02-31"', 'Unrecognised date format: "31.02.2025"', 'Unrecognised date format: "2025-13-01"',
    ])
  })
})

describe('matchHoldings', () => {
  const held = makeHolding({ id: 'held', ticker: 'ACME', purchaseDate: '2025-01-10' })
  const parsed = makeHolding({ id: 'parsed', ticker: 'ACME', purchaseDate: '2026-03-14' })

  it('needs the same ticker and purchase date', () => {
    expect(matchHoldings([held], [parsed])).toEqual({ toUpdate: [], toAdd: [parsed], toRemove: [held] })
  })

  it('goes by the ticker alone when the file has no dates', () => {
    expect(matchHoldings([held], [parsed], false)).toEqual({ toUpdate: [{ existing: held, parsed }], toAdd: [], toRemove: [] })
  })
})
