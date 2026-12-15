import type { Holding } from '@/types'
import { holdingPriceCurrency, rescaleFactor } from '@/domain/priceCurrency'
import type { HoldingFormValues } from './HoldingForm'

/** The holding fields the form sets, as saved: blanks dropped, no hand-chosen currency as undefined. */
export type HoldingFormFields = Pick<
  Holding,
  'name' | 'ticker' | 'exchange' | 'category' | 'quantity' | 'purchasePrice' | 'currentPrice' | 'purchaseDate' | 'chosenCurrency'
>

export function holdingFieldsFromForm(data: HoldingFormValues): HoldingFormFields {
  return {
    name: data.name,
    ticker: data.ticker || undefined,
    exchange: data.exchange || undefined,
    category: data.category,
    quantity: data.quantity,
    purchasePrice: data.purchasePrice,
    currentPrice: data.currentPrice,
    purchaseDate: data.purchaseDate,
    // Explicitly undefined when reset, so an update drops a previous choice.
    chosenCurrency: data.chosenCurrency || undefined,
  }
}

export type HoldingEdit = {
  patch: HoldingFormFields
  /** The current price has to be fetched again to be in the new currency (no exact rescale). */
  needsPriceRefresh: boolean
}

/**
 * The update an Edit Holding submit makes. When the price currency that
 * applies changes on a priced holding (ticker and exchange) and the current
 * price wasn't edited too, the current price is put in the new currency: by
 * rescaling when no exchange rate is involved (GBX ↔ GBP is × or ÷ 100), else
 * by fetching it again (`needsPriceRefresh`).
 */
export function holdingEditFromForm(before: Holding, data: HoldingFormValues): HoldingEdit {
  const patch = holdingFieldsFromForm(data)
  const from = holdingPriceCurrency(before)
  const to = holdingPriceCurrency({ ...before, ...patch })
  const priced = !!(patch.ticker && patch.exchange)
  if (from === to || !priced || patch.currentPrice !== before.currentPrice) {
    return { patch, needsPriceRefresh: false }
  }
  const factor = rescaleFactor(from, to)
  if (factor === undefined) return { patch, needsPriceRefresh: true }
  return { patch: { ...patch, currentPrice: before.currentPrice * factor }, needsPriceRefresh: false }
}
