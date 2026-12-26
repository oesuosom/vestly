import type { Transaction } from '@/types'

/**
 * The fee charged on each trade, in PLN (positive), keyed by the trade's
 * transaction `id`. Trades without a separately recorded fee are absent.
 */
export type TradeFees = ReadonlyMap<string, number>

/**
 * How each Revolut trade's `externalId` maps to the `externalId` of its fee row.
 *
 * Revolut imports store a trade's fee as a separate `fee` transaction, so the
 * ids — built in `importers/revolutStatementImport.ts` from the Crypto Account
 * Statement — are what ties the two together:
 *
 * | Trade       | Trade id                                              | Fee id            |
 * |-------------|-------------------------------------------------------|-------------------|
 * | buy, sell   | `revolut-stmt-{coin}-{type}-{utcISO}-{qty}-{n}`       | trade id + `-fee` |
 *
 * `{n}` is which of the statement's identical rows it is, so each trade has
 * its own fee id. Rows from the retired per-transaction PDF import
 * (`revolut-btc-…`, `revolut-eth-…`) are no longer paired: their fees stay in
 * the log and in Cash, but are not added to the trade's cost.
 */
const TRADE_ID = /^revolut-stmt-[^-]+-(buy|sell)-./

/** The `externalId` the fee row of this trade would have, if it is a Revolut trade. */
function expectedFeeId(trade: Transaction): string | undefined {
  return trade.externalId.match(TRADE_ID)?.[1] === trade.type ? `${trade.externalId}-fee` : undefined
}

/**
 * Pair every separately stored trade fee with the trade it was charged on.
 *
 * Only Revolut crypto imports store fees this way (see {@link TRADE_ID});
 * every other source either has no trade fees or already includes them in the
 * trade's amount (XTB confirmations), so its trades get no entry here.
 *
 * Pairing never crosses accounts.
 *
 * A fee row with no matching trade (the trade was deleted, or the fee has
 * nothing to do with a trade) is left out.
 */
export function pairTradeFees(transactions: Transaction[]): TradeFees {
  const key = (accountId: string, feeId: string) => `${accountId}\n${feeId}`

  const amounts = new Map<string, number>()
  for (const t of transactions) {
    if (t.type !== 'fee') continue
    const k = key(t.accountId, t.externalId)
    amounts.set(k, (amounts.get(k) ?? 0) + Math.abs(t.amountPLN))
  }

  const fees = new Map<string, number>()
  for (const t of transactions) {
    const feeId = expectedFeeId(t)
    const amount = feeId === undefined ? undefined : amounts.get(key(t.accountId, feeId))
    if (amount !== undefined) fees.set(t.id, amount)
  }
  return fees
}
