/**
 * Applying fetched prices to the accounts as they are when the prices arrive,
 * not as they were when the request started (#97).
 */
import type { Account, Holding } from '@/types'
import { knownPriceCurrency } from './priceCurrency'

/** A fetched price, and what its holding looked like when the price was asked for. */
export type PriceUpdate = {
  holdingId: string
  price: number
  /** See `priceBasis`. */
  basis: string
}

/**
 * What a holding's price is for: its ticker, exchange and price currency. A
 * saved price for another one says nothing about this holding any more (#184).
 * Crypto counts as on 'CC' whatever its exchange says: it's priced as a coin.
 */
export function pricedAs(holding: Holding): string {
  const exchange = holding.category === 'crypto' ? 'CC' : holding.exchange
  return [holding.ticker, exchange, knownPriceCurrency(holding) ?? ''].join('|')
}

/**
 * What a fetched price depends on. If any of it changed while the request ran —
 * the ticker, exchange or price currency was edited, or a price was typed in —
 * the fetched price is for something else, or older than what the user set.
 */
export function priceBasis(holding: Holding): string {
  return `${pricedAs(holding)}|${holding.currentPrice}`
}

/**
 * Write fetched prices onto the accounts as they are now. A price is skipped
 * when its holding is gone or changed since the price was asked for (see
 * `priceBasis`); everything else about the accounts is left as it is. Returns
 * the same array when no price applies.
 */
export function applyPriceUpdates(
  accounts: Account[],
  updates: PriceUpdate[],
  now = new Date().toISOString(),
): Account[] {
  const byHolding = new Map(updates.map((u) => [u.holdingId, u]))
  let changed = false
  const next = accounts.map((account) => {
    let accountChanged = false
    const holdings = account.holdings.map((holding) => {
      const update = byHolding.get(holding.id)
      if (!update || update.basis !== priceBasis(holding)) return holding
      accountChanged = true
      return { ...holding, currentPrice: update.price, updatedAt: now }
    })
    if (!accountChanged) return account
    changed = true
    return { ...account, holdings }
  })
  return changed ? next : accounts
}
