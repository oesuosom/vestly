import type { Account, Settings } from '@/types'
import type { PriceUpdate } from '@/domain/priceUpdates'
import { fetchAllPrices } from './priceFetcher'

/** What to tell the person when prices weren't all updated. */
export type PriceFailure = {
  message: string
  /** False when asking again can't help: the providers are off, or nothing has a ticker. */
  canRetry: boolean
}

const ALL_FAILED: PriceFailure = {
  message: "Couldn't update prices. Check your connection and API key.",
  canRetry: true,
}

/**
 * Asks for the accounts' prices now, for a refresh the person started. Never
 * throws: what went wrong comes back as `failure`, worded the same wherever the
 * refresh was started. `updates` are for the caller to apply.
 */
export async function refreshPrices(
  accounts: Account[],
  settings: Settings,
): Promise<{ updates?: PriceUpdate[]; failure?: PriceFailure }> {
  try {
    const { results, warnings, updates } = await fetchAllPrices(accounts, settings, { forceRefresh: true })
    // Nothing it could ask for: a warning says why.
    if (!updates) return warnings.length > 0 ? { failure: { message: warnings[0], canRetry: false } } : {}

    // Network and provider errors don't throw. They come back per holding as
    // `error`, with that holding's price left as it was.
    const total = results.length
    const failed = results.filter((r) => r.error).length
    if (failed === 0) return { updates }
    if (failed === total) return { updates, failure: ALL_FAILED }
    return {
      updates,
      failure: { message: `Updated ${total - failed} of ${total} prices. ${failed} couldn't be fetched.`, canRetry: true },
    }
  } catch {
    return { failure: ALL_FAILED }
  }
}
