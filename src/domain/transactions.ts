import { v4 as uuidv4 } from 'uuid'
import type { Account, Holding, Transaction } from '@/types'
import { positionKey } from '@/domain/calculations'
import { closedCycles } from '@/domain/position'
import { transactionDay } from '@/domain/transactionDay'

/** Build a synthetic buy transaction that backs a bond holding on the Activity page. */
export function buildBondBuyTransaction(holding: Holding): Transaction {
  return {
    id: uuidv4(),
    accountId: holding.accountId,
    type: 'buy',
    date: `${holding.purchaseDate}T00:00:00.000Z`,
    amountPLN: -(holding.purchasePrice * holding.quantity),
    instrument: holding.name,
    ticker: holding.ticker,
    quantity: holding.quantity,
    pricePerUnitPLN: holding.purchasePrice,
    source: 'bond_holding',
    externalId: `bond-buy-${holding.id}`,
    relatedHoldingId: holding.id,
    createdAt: new Date().toISOString(),
  }
}

/**
 * Upsert a bond buy transaction for the given holding:
 * creates one if missing, updates fields if the holding changed.
 */
export function upsertBondBuyTransaction(
  transactions: Transaction[],
  holding: Holding
): Transaction[] {
  const externalId = `bond-buy-${holding.id}`
  const built = buildBondBuyTransaction(holding)
  if (!transactions.some((t) => t.externalId === externalId)) return [...transactions, built]
  return transactions.map((t) => (t.externalId === externalId ? { ...t, ...built, id: t.id, createdAt: t.createdAt } : t))
}

/**
 * Link dividend and interest transactions, and their taxes, to the holding
 * that earned them, by matching relatedTicker to the ticker field on holdings.
 *
 * Run after import and after a holding is manually created/edited — in case the
 * holding didn't exist yet when transactions were first imported.
 *
 * Already-linked transactions are re-evaluated so ticker corrections propagate.
 * Transactions with no relatedTicker, or whose ticker has no matching holding,
 * are returned as-is, keeping any link they have.
 *
 * With a stock sold and bought again, a payment belongs to the holding held
 * before that day (`earnedBy`): an old dividend is no return on the new shares.
 */
export function resolveDividendLinks(
  transactions: Transaction[],
  accounts: Account[]
): Transaction[] {
  // Keyed "accountId:ticker": the same ticker in two accounts is two holdings.
  const lots = new Map<string, Lots>()
  for (const account of accounts) {
    const add = (h: Holding, state: keyof Lots) => {
      if (!h.ticker) return
      const key = `${account.id}:${h.ticker.toUpperCase()}`
      if (!lots.has(key)) lots.set(key, { open: [], closed: [] })
      lots.get(key)![state].push(h)
    }
    for (const h of account.holdings) add(h, 'open')
    for (const h of account.closedHoldings ?? []) add(h, 'closed')
  }

  return transactions.map((t) => {
    if (!['dividend', 'withholding_tax', 'interest', 'interest_tax'].includes(t.type)) return t
    if (!t.relatedTicker) return t

    const own = lots.get(`${t.accountId}:${t.relatedTicker.toUpperCase()}`)
    return own ? { ...t, relatedHoldingId: earnedBy(t, own, transactions) } : t
  })
}

/** An account's holdings of one ticker. */
type Lots = { open: Holding[]; closed: Holding[] }

/**
 * The holding a payment came from: an open one bought before that day, or else
 * the last closed one bought before it (a dividend can be paid after the sale).
 *
 * With neither, the open one: its purchase date can be later than the real
 * one, as when a file had no dates. Unless the log shows an earlier round of
 * the stock that was sold before this one was bought: then it came from that
 * round, which no holding stands for.
 */
function earnedBy(t: Transaction, { open, closed }: Lots, transactions: Transaction[]): string | undefined {
  const day = transactionDay(t)
  const boughtBefore = (h: Holding) => h.purchaseDate < day
  const held = open.filter(boughtBefore).at(-1)
    ?? closed.filter(boughtBefore).sort((a, b) => a.purchaseDate.localeCompare(b.purchaseDate)).at(-1)
  if (held) return held.id

  const latest = open.at(-1)
  if (!latest) return t.relatedHoldingId
  const ticker = latest.ticker!.toUpperCase()
  const rows = transactions.filter((row) => row.accountId === t.accountId && positionKey(row) === ticker)
  const fromSoldRound = closedCycles(rows).some(
    ({ openedBy, closedBy }) => transactionDay(openedBy) < day && transactionDay(closedBy) <= latest.purchaseDate,
  )
  return fromSoldRound ? undefined : latest.id
}
