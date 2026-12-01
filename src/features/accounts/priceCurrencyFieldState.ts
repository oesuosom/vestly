import type { CurrencySource } from '@/types'
import { PENCE, marketDefaultCurrency, priceCurrencyOrigin, type PriceCurrencyOrigin } from '@/domain/priceCurrency'
import { exchangeCity } from '@/domain/exchanges'

/** The price currencies the holding form offers, in menu order. */
export const PRICE_CURRENCIES = ['USD', 'EUR', 'GBP', PENCE, 'PLN'] as const

/** How a currency reads in the form: pence spelled out, ISO codes as they are. */
export function currencyLabel(currency: string): string {
  return currency === PENCE ? 'GBX (pence)' : currency
}

/** The currency Vestly learned for a holding, and where from (absent: found before sources were recorded). */
export type LearnedCurrency = { currency: string; source?: CurrencySource }

export type PriceCurrencyFieldState = {
  /** The currency that applies: chosen, else learned, else the market's default. */
  effective: string
  origin: PriceCurrencyOrigin
  /** The badge in the field: where the currency comes from. */
  badge: string
  /** The menu's top group: a title and one line of detail. */
  title: string
  detail: string
  /** The menu item that drops the hand choice; only while there is one. */
  resetLabel?: string
}

const BADGES: Record<PriceCurrencyOrigin, string> = {
  chosen: 'You',
  xtb: 'XTB',
  emakler: 'eMakler',
  yahoo: 'Yahoo',
  auto: 'Auto',
  default: 'Default',
}

const LEARNED_TITLES: Record<CurrencySource | 'auto', string> = {
  xtb: 'From your XTB statement',
  emakler: 'From your eMakler file',
  yahoo: 'From price data',
  auto: 'Found automatically',
}

/** "XTB statement says GBX (pence)." — what the source said, for when a hand choice overrides it. */
function learnedDetail(learned: LearnedCurrency): string {
  const label = currencyLabel(learned.currency)
  switch (learned.source) {
    case 'xtb': return `XTB statement says ${label}.`
    case 'emakler': return `eMakler file says ${label}.`
    case 'yahoo': return `Price data says ${label}.`
    default: return `Found automatically: ${label}.`
  }
}

/** "Use GBX (pence) from XTB" — the reset back to the learned currency. */
function learnedReset(learned: LearnedCurrency): string {
  const label = currencyLabel(learned.currency)
  switch (learned.source) {
    case 'xtb': return `Use ${label} from XTB`
    case 'emakler': return `Use ${label} from eMakler`
    case 'yahoo': return `Use ${label} from price data`
    default: return `Use ${label}, found automatically`
  }
}

/**
 * What the price currency field shows for a holding: the currency that
 * applies, its badge, and the menu's title, detail and reset.
 *
 * `chosen` is the hand choice ('' for none); `exchange` the form's exchange,
 * whose city names the default ("Default for London").
 */
export function priceCurrencyFieldState(
  exchange: string,
  learned: LearnedCurrency | undefined,
  chosen: string,
): PriceCurrencyFieldState {
  const origin = priceCurrencyOrigin({
    chosenCurrency: chosen || undefined,
    currency: learned?.currency,
    currencySource: learned?.source,
  })
  const fallback = marketDefaultCurrency(exchange)
  const effective = chosen || learned?.currency || fallback
  const city = exchangeCity(exchange)
  const badge = BADGES[origin]

  if (origin === 'chosen') {
    if (learned) {
      return { effective, origin, badge, title: 'Chosen by you', detail: learnedDetail(learned), resetLabel: learnedReset(learned) }
    }
    const fallbackLabel = currencyLabel(fallback)
    return {
      effective,
      origin,
      badge,
      title: 'Chosen by you',
      detail: city ? `Default for ${city} is ${fallbackLabel}.` : `Default is ${fallbackLabel}.`,
      resetLabel: city ? `Use ${fallbackLabel}, the ${city} default` : `Use ${fallbackLabel}, the default`,
    }
  }
  if (origin === 'default') {
    return {
      effective,
      origin,
      badge,
      title: city ? `Default for ${city}` : `Default (${currencyLabel(fallback)})`,
      detail: 'Follows the exchange.',
    }
  }
  return { effective, origin, badge, title: LEARNED_TITLES[origin], detail: 'Pick another to override it.' }
}

/** The menu's currencies: the usual five, plus any other the holding already uses (e.g. CHF from a statement). */
export function priceCurrencyOptions(...inUse: (string | undefined)[]): { value: string; label: string }[] {
  const codes: string[] = [...PRICE_CURRENCIES]
  for (const c of inUse) if (c && !codes.includes(c)) codes.push(c)
  return codes.map((value) => ({ value, label: currencyLabel(value) }))
}
