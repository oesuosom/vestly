import type { Account, Holding, Transaction } from '@/types'
import { positionKey } from './calculations'
import { accountPositionLots } from './historicalQuantity'
import { closedCycles } from './position'
import { pairTradeFees } from './tradeFees'
import { transactionDay } from './transactionDay'

/**
 * The accounts with a closed holding added for every position the log shows
 * bought and sold out that no holding stands for: a stock sold before the
 * first XTB import, say, which the import doesn't make a holding of. Without
 * one the chart sees the cash leave for the stock and nothing in its place.
 *
 * For the chart only; nothing is saved. Each is valued like any closed holding
 * without cached prices: a straight line from what it cost to what it was
 * sold for. One bought and sold the same day is never held at the end of a
 * day, so it's left out.
 */
export function withSoldPositions(accounts: Account[], transactions: Transaction[]): Account[] {
  return accounts.map((account) => {
    const sold = soldPositions(account, transactions)
    return sold.length === 0 ? account : { ...account, closedHoldings: [...(account.closedHoldings ?? []), ...sold] }
  })
}

function soldPositions(account: Account, transactions: Transaction[]): Holding[] {
  const own = transactions.filter((t) => t.accountId === account.id)
  const byPosition = new Map<string, Transaction[]>()
  for (const t of own) {
    if (!t.quantity) continue
    const key = positionKey(t) ?? (t.instrument && `name:${t.instrument.trim().toLowerCase()}`)
    // `#id`: a bond lot, or a row linked to a holding of its own.
    if (!key || key.startsWith('#')) continue
    const rows = byPosition.get(key)
    if (rows) rows.push(t)
    else byPosition.set(key, [t])
  }
  if (byPosition.size === 0) return []

  const lotsOf = new Map<string, Holding[]>()
  for (const { holdings, rows } of accountPositionLots(account, own)) for (const t of rows) lotsOf.set(t.id, holdings)
  const fees = pairTradeFees(own)

  const sold: Holding[] = []
  for (const [key, rows] of byPosition) {
    for (const { quantity, costPLN, openedBy, closedBy } of closedCycles(rows, fees)) {
      const purchaseDate = transactionDay(openedBy)
      const closedAt = transactionDay(closedBy)
      if (purchaseDate === closedAt) continue
      const heldThen = (h: Holding) => h.purchaseDate < closedAt && !(h.closedAt && h.closedAt <= purchaseDate)
      if (lotsOf.get(openedBy.id)?.some(heldThen)) continue
      const purchasePrice = costPLN / quantity
      sold.push({
        id: `sold:${account.id}:${key}:${closedAt}`,
        accountId: account.id,
        name: openedBy.instrument ?? key,
        ...(!key.startsWith('name:') && { ticker: key }),
        exchange: closedBy.exchange ?? openedBy.exchange,
        category: account.type === 'crypto' ? 'crypto' : 'stock',
        quantity,
        purchasePrice,
        currentPrice: closedBy.type === 'sell' && closedBy.quantity ? closedBy.amountPLN / closedBy.quantity : purchasePrice,
        purchaseDate,
        closedAt,
        createdAt: openedBy.createdAt,
        updatedAt: closedBy.createdAt,
      })
    }
  }
  return sold
}
