import { describe, expect, it } from 'vitest'
import type { Account, Holding } from '@/types'
import { applyPriceUpdates, priceBasis, type PriceUpdate } from './priceUpdates'

const then = '2026-01-01T00:00:00.000Z'
const now = '2026-03-02T09:00:00.000Z'

const holding = (id: string, fields: Partial<Holding> = {}): Holding => ({
  id, accountId: 'acc', name: 'Example Corp', ticker: 'EXC', exchange: 'US', category: 'stock',
  quantity: 2, purchasePrice: 100, currentPrice: 110, purchaseDate: '2026-01-10',
  createdAt: then, updatedAt: then, ...fields,
})
const account = (holdings: Holding[], fields: Partial<Account> = {}): Account => ({
  id: 'acc', name: 'Sample Broker', type: 'brokerage', createdAt: then, lastUpdated: then, holdings, ...fields,
})

/** The price a refresh fetched for a holding as it was when the refresh started. */
const fetched = (h: Holding, price: number): PriceUpdate => ({ holdingId: h.id, price, basis: priceBasis(h) })

describe('applyPriceUpdates (#97)', () => {
  it('sets the price and time on a holding that didn’t change', () => {
    const h = holding('h1')
    const [acc] = applyPriceUpdates([account([h])], [fetched(h, 125)], now)
    expect(acc.holdings[0]).toMatchObject({ currentPrice: 125, updatedAt: now })
  })

  it('keeps changes made while the request ran: a rename, a new holding, a renamed account', () => {
    const h = holding('h1')
    const update = fetched(h, 125)
    const current = [account([{ ...h, name: 'Example Corp A', quantity: 5 }, holding('h2', { ticker: 'NEW' })], { name: 'Renamed Broker' })]

    const [acc] = applyPriceUpdates(current, [update], now)

    expect(acc.name).toBe('Renamed Broker')
    expect(acc.holdings.map((x) => x.id)).toEqual(['h1', 'h2'])
    expect(acc.holdings[0]).toMatchObject({ name: 'Example Corp A', quantity: 5, currentPrice: 125 })
    expect(acc.holdings[1].currentPrice).toBe(110)
  })

  it('doesn’t bring back a holding deleted while the request ran', () => {
    const h = holding('h1')
    const result = applyPriceUpdates([account([])], [fetched(h, 125)], now)
    expect(result[0].holdings).toEqual([])
  })

  it.each([
    ['ticker', { ticker: 'OTHER' }],
    ['exchange', { exchange: 'LSE' }],
    ['price currency', { chosenCurrency: 'GBX' }],
    ['current price typed in', { currentPrice: 99 }],
  ] as const)('skips a holding whose %s changed while the request ran', (_, change: Partial<Holding>) => {
    const h = holding('h1')
    const [acc] = applyPriceUpdates([account([{ ...h, ...change }])], [fetched(h, 125)], now)
    expect(acc.holdings[0]).toEqual({ ...h, ...change })
  })

  it('returns the same array when no price applies', () => {
    const accounts = [account([holding('h1')])]
    expect(applyPriceUpdates(accounts, [], now)).toBe(accounts)
    expect(applyPriceUpdates(accounts, [{ holdingId: 'gone', price: 1, basis: 'x' }], now)).toBe(accounts)
  })
})
