import { describe, expect, it } from 'vitest'
import type { Holding } from '@/types'
import type { HoldingFormValues } from './HoldingForm'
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
      currencyChanged: false,
      needsPriceRefresh: false,
    })
  })

  it('GBX → GBP rescales the current price by 100 at once', () => {
    const edit = holdingEditFromForm(before, form({ chosenCurrency: 'GBP' }))
    expect(edit).toMatchObject({ patch: { chosenCurrency: 'GBP', currentPrice: 5000 }, currencyChanged: true, needsPriceRefresh: false })
  })

  it('Reset brings the learned currency back, rescaling the price back', () => {
    const chosen = { ...before, chosenCurrency: 'GBP', currentPrice: 5000 }
    const edit = holdingEditFromForm(chosen, form({ currentPrice: 5000 }))
    expect(edit).toMatchObject({ patch: { chosenCurrency: undefined, currentPrice: 50 }, currencyChanged: true })
  })

  it('a change that needs another rate asks for the price again', () => {
    const edit = holdingEditFromForm(before, form({ chosenCurrency: 'USD' }))
    expect(edit).toMatchObject({ patch: { currentPrice: 50 }, currencyChanged: true, needsPriceRefresh: true })
  })

  it('a price typed in the same edit is kept as typed', () => {
    const edit = holdingEditFromForm(before, form({ chosenCurrency: 'GBP', currentPrice: 4321 }))
    expect(edit).toMatchObject({ patch: { currentPrice: 4321 }, currencyChanged: true, needsPriceRefresh: false })
  })

  it('a holding without ticker and exchange keeps its price: nothing converts it', () => {
    const manual = { ...before, ticker: undefined, exchange: undefined }
    const edit = holdingEditFromForm(manual, form({ ticker: '', exchange: '', chosenCurrency: 'GBP' }))
    expect(edit).toMatchObject({ patch: { currentPrice: 50 }, needsPriceRefresh: false })
  })
})
