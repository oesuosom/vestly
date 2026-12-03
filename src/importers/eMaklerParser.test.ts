import { describe, expect, it } from 'vitest'
import { parseEMaklerOrderHistory, parseEMaklerPortfolio } from './eMaklerParser'

/**
 * A file as eMakler saves it, in Windows-1250. The text here is plain ASCII
 * plus the non-breaking space (byte 0xA0 in both encodings), so each
 * character maps straight to one byte.
 */
function cp1250File(lines: string[]): File {
  const text = lines.join('\n')
  return new File([Uint8Array.from(text, (c) => c.charCodeAt(0))], 'sample.csv', { type: 'text/csv' })
}

const NBSP = ' '

describe('eMakler files with a space between thousands (#101)', () => {
  it('reads the portfolio file’s quantities, prices and values in full', async () => {
    const rows = await parseEMaklerPortfolio(cp1250File([
      'Portfel',
      'Papier;Gielda;Liczba dostepna (Blokady);Kurs;Waluta;Wartosc;Waluta',
      `SAMPLE CORP;WWA-GPW;1${NBSP}200;1 234,50;PLN;1${NBSP}481${NBSP}400,00;PLN`,
      'Razem;;;;;1 481 400,00;PLN',
    ]))

    expect(rows).toEqual([
      expect.objectContaining({ name: 'SAMPLE CORP', quantity: 1200, currentPrice: 1234.5, totalValuePLN: 1481400 }),
    ])
  })

  it('reads the order history’s quantities and prices in full', async () => {
    const rows = await parseEMaklerOrderHistory(cp1250File([
      'Historia zlecen',
      'Stan;Papier;Gielda;K/S;Liczba zlecona;Liczba zrealizowana;Limit ceny;Walute;Data',
      `Zrealizowane;SAMPLE CORP;WWA-GPW;K;1${NBSP}500;1 500;1${NBSP}234,50;PLN;12.01.2026 10:00:00`,
    ]))

    expect(rows).toEqual([
      expect.objectContaining({ name: 'SAMPLE CORP', side: 'buy', quantityOrdered: 1500, quantityExecuted: 1500, price: 1234.5 }),
    ])
  })
})
