import type { Holding } from '@/types'
import { hasListing } from '@/domain/exchanges'
import { holdingPriceCurrency, rescaleFactor } from '@/domain/priceCurrency'
import { priceProvidersFor } from '@/services/providers'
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
  patch: HoldingFormFields & Partial<Pick<Holding, 'currency' | 'currencySource'>>
  /** The current price has to be fetched again (see `holdingEditFromForm`). */
  needsPriceRefresh: boolean
}

/**
 * The update an Edit Holding submit makes, and whether the holding's price has
 * to be fetched again: when something can price it, and the price is unknown
 * (0), the ticker or exchange changed, or the currency did as below.
 *
 * When the price currency that applies changes on a priced holding (ticker and
 * exchange) and the current price wasn't edited too, the current price is put
 * in the new currency: by rescaling when no exchange rate is involved (GBX ↔
 * GBP is × or ÷ 100), else by fetching it again.
 *
 * A new ticker or exchange drops the currency price data reported for the old
 * listing: Warsaw's 70 PLN isn't 70 USD. The broker's stays, since it's for
 * what the person holds.
 */
export function holdingEditFromForm(before: Holding, data: HoldingFormValues): HoldingEdit {
  const patch: HoldingEdit['patch'] = holdingFieldsFromForm(data)
  const fromBroker = before.currencySource === 'xtb' || before.currencySource === 'emakler'
  const listingChanged = patch.ticker !== (before.ticker || undefined) || patch.exchange !== (before.exchange || undefined)
  if (!fromBroker && listingChanged) {
    patch.currency = undefined
    patch.currencySource = undefined
  }
  const from = holdingPriceCurrency(before)
  const to = holdingPriceCurrency({ ...before, ...patch })
  const needsPriceRefresh = priceProvidersFor(patch).length > 0 && (patch.currentPrice === 0 || listingChanged)
  if (from === to || !hasListing(patch) || patch.currentPrice !== before.currentPrice) return { patch, needsPriceRefresh }
  const factor = rescaleFactor(from, to)
  if (factor === undefined) return { patch, needsPriceRefresh: true }
  return { patch: { ...patch, currentPrice: before.currentPrice * factor }, needsPriceRefresh }
}

/** What the holding form starts from when editing `holding`. */
export function holdingFormDefaults(holding: Holding) {
  return {
    defaultValues: {
      name: holding.name,
      ticker: holding.ticker ?? '',
      exchange: holding.exchange ?? '',
      category: holding.category,
      quantity: holding.quantity,
      purchasePrice: holding.purchasePrice,
      currentPrice: holding.currentPrice,
      purchaseDate: holding.purchaseDate,
      chosenCurrency: holding.chosenCurrency ?? '',
    },
    learnedCurrency: holding.currency ? { currency: holding.currency, source: holding.currencySource } : undefined,
  }
}
