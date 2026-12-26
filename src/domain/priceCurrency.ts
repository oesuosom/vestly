import type { Account, CurrencySource, HoldingPriceHistory, Holding } from '@/types'
import { currencyForExchange } from '@/services/market-data/tickerUtils'

/**
 * The currency a holding's price is quoted in, and how a price in it becomes PLN.
 *
 * A market alone can't tell the currency: London lists in USD, GBP and pence,
 * and an XTB ".UK" ETF can be priced in USD. So each holding can carry its own
 * currency (an ISO code, or `GBX` for pence). The one that applies is, in order:
 *
 *   1. the currency the person chose in the holding form (`chosenCurrency`),
 *   2. the currency Vestly learned (`currency`, with `currencySource`), from
 *      the broker's statement or file (XTB's Open Positions: Value ÷ (Volume ×
 *      Current price); eMakler's "Waluta" column), else from the price data
 *      itself (Yahoo's chart response reports it),
 *   3. otherwise the market's default (`currencyForExchange`), as before.
 *
 * Statements and price data write only the learned currency, never the hand
 * choice, so a choice stays until the person resets it and the form can
 * offer the learned one back. A statement overwrites what price data found,
 * never the other way round (see {@link withReportedCurrency}).
 */

/** Pence sterling: prices quoted in pence are converted at the GBP rate ÷ 100. */
export const PENCE = 'GBX'

type CurrencyFields = Pick<Holding, 'currency' | 'chosenCurrency'>

/** The currency known for a holding, chosen or learned; undefined when the market default applies. */
export function knownPriceCurrency(holding: CurrencyFields): string | undefined {
  return holding.chosenCurrency ?? holding.currency
}

/** The currency a market quotes in by default: PLN for Warsaw, EUR for XETRA and Amsterdam, else USD. */
export function marketDefaultCurrency(exchange: string | undefined): string {
  return currencyForExchange(exchange || 'US')
}

/** The currency to convert a holding's price from: chosen, else learned, else the market's default. */
export function holdingPriceCurrency(holding: CurrencyFields & Pick<Holding, 'exchange'>): string {
  return knownPriceCurrency(holding) ?? marketDefaultCurrency(holding.exchange)
}

/**
 * Where a holding's price currency comes from: chosen by hand, learned from a
 * source, found automatically before sources were recorded ('auto'), or the
 * market's default.
 */
export type PriceCurrencyOrigin = 'chosen' | CurrencySource | 'auto' | 'default'

export function priceCurrencyOrigin(holding: CurrencyFields & Pick<Holding, 'currencySource'>): PriceCurrencyOrigin {
  if (holding.chosenCurrency) return 'chosen'
  if (holding.currency) return holding.currencySource ?? 'auto'
  return 'default'
}

/**
 * A holding with a currency learned from `source`. Only the learned currency
 * changes: a hand choice stays, and wins. Returns the same object when
 * nothing changes.
 */
export function withLearnedCurrency<H extends Pick<Holding, 'currency' | 'currencySource'>>(
  holding: H,
  currency: string,
  source: CurrencySource,
): H {
  if (holding.currency === currency && holding.currencySource === source) return holding
  return { ...holding, currency, currencySource: source }
}

/**
 * What a PLN price converted from `from` becomes when it was in `to` all
 * along, when that needs no exchange rate: both convert at the same rate
 * (GBX and GBP at the GBP rate), so 1 000 GBX at 50 PLN is 1 000 GBP at
 * 5 000 PLN. Undefined when the rates differ: the price has to be converted
 * again from the source.
 */
export function rescaleFactor(from: string, to: string): number | undefined {
  if (from === to) return 1
  if (rateCurrency(from) !== rateCurrency(to)) return undefined
  return unitsPerRateUnit(from) / unitsPerRateUnit(to)
}

/** The currency whose PLN rate converts a price in `currency`: GBX → GBP. */
export function rateCurrency(currency: string): string {
  return currency === PENCE ? 'GBP' : currency
}

/** Units of `currency` in one unit of its rate currency: 100 for pence, else 1. */
export function unitsPerRateUnit(currency: string): number {
  return currency === PENCE ? 100 : 1
}

/**
 * A price in `currency` in PLN, given the PLN rate of its rate currency
 * ({@link rateCurrency}). 1 000 GBX at a GBP rate of 5 is 50 PLN.
 */
export function priceToPLN(price: number, currency: string, rateToPLN: number): number {
  if (currency === 'PLN') return price
  return (price / unitsPerRateUnit(currency)) * rateToPLN
}

/**
 * A currency as a source writes it, as our code: "GBp" or "GBX" (pence) → GBX,
 * three-letter upper-case ISO codes as they are. Undefined for anything else
 * (Yahoo's other minor units, "ZAc" and "ILA", included), so nothing is guessed.
 */
export function currencyCode(raw: string | null | undefined): string | undefined {
  const value = raw?.trim()
  if (!value) return undefined
  if (value === 'GBp' || value === 'GBX') return PENCE
  return /^[A-Z]{3}$/.test(value) ? value : undefined
}

/** A rate within this share of a currency's rate is that currency. */
const RATE_TOLERANCE = 0.04

/**
 * The currency an instrument in a statement is priced in, from its PLN rate at
 * report time and NBP's table for that day: the table currency whose rate is
 * closest, within 4%. A rate of about 1 is PLN; about a hundredth of the
 * pound's is pence (GBX). Undefined when nothing is that close.
 */
export function currencyFromStatement(rateToPLN: number | undefined, table: ReadonlyMap<string, number>): string | undefined {
  if (rateToPLN === undefined || !(rateToPLN > 0)) return undefined
  const rates = new Map([['PLN', 1], ...table])
  const pound = table.get('GBP')
  if (pound !== undefined) rates.set(PENCE, pound / 100)
  let best: string | undefined
  let bestError = Infinity
  for (const [currency, rate] of rates) {
    const error = Math.abs(rateToPLN / rate - 1)
    if (error <= RATE_TOLERANCE && error < bestError) {
      best = currency
      bestError = error
    }
  }
  return best
}

/**
 * A holding with the currency its price data reported, when it has no learned
 * one yet. A currency already learned (from a statement, or earlier price
 * data) stays: the statement comes first, and price data never overrides it.
 * A hand choice doesn't stop it: the learned currency is kept for when the
 * choice is reset. Returns the same object when nothing changes.
 */
export function withReportedCurrency<H extends Pick<Holding, 'currency' | 'currencySource'>>(holding: H, reported: string | undefined): H {
  if (!reported || holding.currency) return holding
  return withLearnedCurrency(holding, reported, 'yahoo')
}

/**
 * The accounts with the currency each price series reported saved on open
 * holdings that have none yet ({@link withReportedCurrency}). Returns
 * `accounts` itself when nothing changes.
 */
export function withReportedCurrencies(accounts: Account[], histories: HoldingPriceHistory[]): Account[] {
  const reported = new Map<string, string>()
  for (const h of histories) if (h.reportedCurrency) reported.set(h.holdingId, h.reportedCurrency)
  if (reported.size === 0) return accounts
  let changed = false
  const next = accounts.map((a) => {
    let touched = false
    const holdings = a.holdings.map((h) => {
      const updated = withReportedCurrency(h, reported.get(h.id))
      if (updated !== h) touched = true
      return updated
    })
    if (!touched) return a
    changed = true
    return { ...a, holdings }
  })
  return changed ? next : accounts
}
