import type { ProviderSettings } from '@/services/providers'

// ─────────────────────────────────────────
// Provider interface types
// ─────────────────────────────────────────

export type NormalizedTicker = {
  holdingId: string
  ticker: string
  exchange: string  // 'US', 'PL', etc.
  /** The holding's own price currency, when known (ISO code, or 'GBX' for pence). */
  currency?: string
}

export type PriceResult = {
  holdingId: string
  price: number       // always PLN
  currency: string    // original currency before conversion ('GBX' for pence)
  fetchedAt: string
  error?: string
  /**
   * With `error`: the provider answered, and has no price for this one. Asking
   * again soon won't help, unlike a refused or failed request (#184).
   */
  noPrice?: boolean
}

export type PriceProviderSupport = {
  polishStocks: boolean
  exchangeRates: boolean
  crypto: boolean         // whether the provider supports exchange === 'CC' tickers
}

export interface PriceProvider {
  id: string
  name: string
  supported: PriceProviderSupport
  /** Throws ProviderOffError when the provider is switched off. */
  fetchPrices(tickers: NormalizedTicker[], settings: ProviderSettings): Promise<PriceResult[]>
  fetchExchangeRate?(from: string, to: string, settings: ProviderSettings): Promise<number>
}

// ─────────────────────────────────────────
// Price cache
// ─────────────────────────────────────────

export type PriceCacheEntry = {
  holdingId: string
  price: number
  currency: string
  fetchedAt: string
  /** What the price is for (`pricedAs`). Missing on prices saved before #184, which are fetched again. */
  pricedAs?: string
}

/** A holding whose price couldn't be fetched, and when to ask by itself again. */
export type PriceMiss = {
  holdingId: string
  pricedAs: string
  retryAt: string
}

/** Each holding has its own time, so a refresh of some says nothing about the rest (#184). */
export type PriceCache = {
  entries: PriceCacheEntry[]
  misses?: PriceMiss[]
}
