import { describe, expect, it } from 'vitest'
import type { Holding } from '@/types'
import type { HoldingFormValues } from './HoldingForm'
import { holdingPriceCurrency } from '@/domain/priceCurrency'
import { holdingEditFromForm, holdingFieldsFromForm } from './holdingFormSubmit'

// Made-up holding and prices.
const now = '2026-01-01T00:00:00.000Z'
const before: Holding = {
  id: 'h', accountId: 'a1', name: 'Example', ticker: 'EXMP', exchange: 'UK', category: 'stock',
  quantity: 2, purchasePrice: 40, currentPrice: 50, purchaseDate: '2026-01-02', createdAt: now, updatedAt: now,
  currency: 'GBX', currencySource: 'xtb',
}
const form = (over: Partial<HoldingFormValues> = {}): HoldingFormValues => ({
  name: 'Example', ticker: 'EXMP', exchange: 'UK', category: 'stock',
  quantity: 2, purchasePrice: 40, currentPrice: 50, purchaseDate: '2026-01-02', chosenCurrency: '', ...over,
})

describe('holdingFieldsFromForm', () => {
  it('a blank choice saves no hand choice, so the learned currency or default applies', () => {
    expect(holdingFieldsFromForm(form()).chosenCurrency).toBeUndefined()
    expect(holdingFieldsFromForm(form({ chosenCurrency: 'GBP' })).chosenCurrency).toBe('GBP')
  })
})

describe('holdingEditFromForm', () => {
  it('changes nothing about the price when the currency stays', () => {
    expect(holdingEditFromForm(before, form())).toEqual({
      patch: expect.objectContaining({ currentPrice: 50, chosenCurrency: undefined }),
      needsPriceRefresh: false,
    })
  })

  it('GBX → GBP rescales the current price by 100 at once', () => {
    const edit = holdingEditFromForm(before, form({ chosenCurrency: 'GBP' }))
    expect(edit).toMatchObject({ patch: { chosenCurrency: 'GBP', currentPrice: 5000 }, needsPriceRefresh: false })
  })

  it('Reset brings the learned currency back, rescaling the price back', () => {
    const chosen = { ...before, chosenCurrency: 'GBP', currentPrice: 5000 }
    const edit = holdingEditFromForm(chosen, form({ currentPrice: 5000 }))
    expect(edit).toMatchObject({ patch: { chosenCurrency: undefined, currentPrice: 50 } })
  })

  it('a change that needs another rate asks for the price again', () => {
    const edit = holdingEditFromForm(before, form({ chosenCurrency: 'USD' }))
    expect(edit).toMatchObject({ patch: { currentPrice: 50 }, needsPriceRefresh: true })
  })

  it('a price typed in the same edit is kept as typed', () => {
    const edit = holdingEditFromForm(before, form({ chosenCurrency: 'GBP', currentPrice: 4321 }))
    expect(edit).toMatchObject({ patch: { currentPrice: 4321 }, needsPriceRefresh: false })
  })

  it('a holding without ticker and exchange keeps its price: nothing converts it', () => {
    const manual = { ...before, ticker: undefined, exchange: undefined }
    const edit = holdingEditFromForm(manual, form({ ticker: '', exchange: '', chosenCurrency: 'GBP' }))
    expect(edit).toMatchObject({ patch: { currentPrice: 50 }, needsPriceRefresh: false })
  })

  it('asks for a price that is still 0', () => {
    expect(holdingEditFromForm({ ...before, currentPrice: 0 }, form({ currentPrice: 0 })).needsPriceRefresh).toBe(true)
  })

  it('a coin needs only a ticker', () => {
    const coin: Holding = { ...before, category: 'crypto', ticker: 'BTC', exchange: undefined, currency: undefined, currencySource: undefined }
    expect(holdingEditFromForm(coin, form({ category: 'crypto', ticker: 'ETH', exchange: '' })).needsPriceRefresh).toBe(true)
  })

  describe('when the ticker or exchange is corrected', () => {
    const learned = { ...before, exchange: 'US', currency: 'USD', currencySource: 'yahoo' as const }

    it('drops the currency price data learned for the old listing', () => {
      const edit = holdingEditFromForm(learned, form({ exchange: 'PL' }))
      expect(edit.needsPriceRefresh).toBe(true)
      expect(holdingPriceCurrency({ ...learned, ...edit.patch })).toBe('PLN')
      const { currency, currencySource } = { ...learned, ...holdingEditFromForm(learned, form({ exchange: 'US', ticker: 'OTHR' })).patch }
      expect([currency, currencySource]).toEqual([undefined, undefined])
    })

    it('asks for the new price, also when the currency stays', () => {
      expect(holdingEditFromForm(before, form({ ticker: 'OTHR' })).needsPriceRefresh).toBe(true)
    })

    it("asks for nothing when the new one can't be priced", () => {
      expect(holdingEditFromForm(before, form({ ticker: '' })).needsPriceRefresh).toBe(false)
    })

    it("keeps the broker's: it's for what the person holds", () => {
      const { currency } = { ...before, ...holdingEditFromForm(before, form({ exchange: 'XETRA' })).patch }
      expect(currency).toBe('GBX')
    })

    it('keeps it when neither changed', () => {
      const { currency } = { ...learned, ...holdingEditFromForm(learned, form({ exchange: 'US', quantity: 3 })).patch }
      expect(currency).toBe('USD')
    })
  })
})
