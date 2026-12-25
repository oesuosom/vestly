import { describe, it, expect } from 'vitest'
import { fileToCSVText } from './xlsReader'

/** Spreadsheets are read by SheetJS, loaded only when one is imported. */
describe('lazily-loaded import dependencies', () => {
  it('loads SheetJS on demand and converts a real XLSX to CSV', async () => {
    const XLSX = await import('xlsx')
    const sheet = XLSX.utils.aoa_to_sheet([
      ['Instrument', 'Quantity', 'Price'],
      ['KRUK', 10, 400],
    ])
    sheet.C2.z = '#,##0.00' // shown as 400.00 in the sheet; the import needs the plain number
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, sheet, 'Sheet1')
    const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer

    const csv = await fileToCSVText(new File([buf], 'holdings.xlsx'))

    expect(csv.trim()).toBe('Instrument,Quantity,Price\nKRUK,10,400')
  })

  it('returns CSV text as it is', async () => {
    const csv = await fileToCSVText(new File(['a,b\n1,2'], 'x.csv'))
    expect(csv).toBe('a,b\n1,2')
  })
})
