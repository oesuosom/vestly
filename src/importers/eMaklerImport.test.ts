import { describe, it, expect, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Transaction } from '@/types'
import { buildEMaklerImport, importedEMaklerOrderKeys, withSplits } from './eMaklerImport'
import { parseEMaklerNumber, type EMaklerOrderRow, type EMaklerPortfolioRow } from './eMaklerParser'

// Made-up USD/PLN rates by day. Days missing here have no rate at all.
const USD_RATES: Record<string, number> = { '2026-01-05': 4.0, '2026-01-20': 3.9, '2026-02-02': 3.8 }
vi.mock('@/services/nbp', () => ({
  getNBPRate: async (_currency: string, date: string) => {
    const rate = USD_RATES[date.slice(0, 10)]
    if (!rate) throw new Error('no rate')
    return rate
  },
  getNBPRateRange: async () => { throw new Error('no rate') },
}))

// PLN-only fixtures: resolveRate short-circuits to 1 without touching the NBP API,
// so these stay hermetic.
function order(o: Partial<EMaklerOrderRow> = {}): EMaklerOrderRow {
  const base = {
    name: 'KRUK',
    exchange: 'PL',
    side: 'buy' as const,
    quantityOrdered: 10,
    quantityExecuted: 10,
    price: 400,
    currency: 'PLN',
    date: '2026-03-02T10:00:00.000Z',
    ...o,
  }
  return {
    ...base,
    deduplicationKey: `${base.name}|${base.exchange}|${base.date}|${base.quantityExecuted}|${base.price}`,
  }
}

function portfolio(p: Partial<EMaklerPortfolioRow> = {}): EMaklerPortfolioRow {
  return {
    name: 'KRUK',
    exchange: 'PL',
    quantity: 6,
    currentPrice: 450,
    priceCurrency: 'PLN',
    totalValuePLN: 2700,
    ...p,
  }
}

describe('buildEMaklerImport — sell orders', () => {
  it('records sells in the transaction log instead of dropping them', async () => {
    const orders = [
      order({ side: 'buy', quantityExecuted: 10, price: 400 }),
      order({ side: 'sell', quantityExecuted: 4, price: 450, date: '2026-04-10T10:00:00.000Z' }),
    ]
    const { transactions } = await buildEMaklerImport([portfolio()], orders, new Set())

    expect(transactions).toHaveLength(2)
    const sell = transactions.find((t) => t.side === 'sell')!
    expect(sell).toBeDefined()
    expect(sell.quantity).toBe(4)
  })

  it('signs a sell as proceeds in and a buy as cash out', async () => {
    const orders = [
      order({ side: 'buy', quantityExecuted: 10, price: 400 }),
      order({ side: 'sell', quantityExecuted: 4, price: 450, date: '2026-04-10T10:00:00.000Z' }),
    ]
    const { transactions } = await buildEMaklerImport([portfolio()], orders, new Set())

    expect(transactions.find((t) => t.side === 'buy')!.amountPLN).toBe(-4000)
    expect(transactions.find((t) => t.side === 'sell')!.amountPLN).toBe(1800)
  })

  it('derives cost basis from buys only, ignoring the sell price', async () => {
    const orders = [
      order({ side: 'buy', quantityExecuted: 10, price: 400 }),
      order({ side: 'sell', quantityExecuted: 4, price: 999, date: '2026-04-10T10:00:00.000Z' }),
    ]
    const { holdings } = await buildEMaklerImport([portfolio()], orders, new Set())

    expect(holdings[0].purchasePrice).toBe(400)
  })

  it('trusts the portfolio snapshot for quantity rather than re-deriving it', async () => {
    const orders = [
      order({ side: 'buy', quantityExecuted: 10 }),
      order({ side: 'sell', quantityExecuted: 4, date: '2026-04-10T10:00:00.000Z' }),
    ]
    const { holdings } = await buildEMaklerImport([portfolio({ quantity: 6 })], orders, new Set())

    expect(holdings[0].quantity).toBe(6)
  })

  it('nets buys against sells when there is no portfolio snapshot', async () => {
    const orders = [
      order({ side: 'buy', quantityExecuted: 10 }),
      order({ side: 'sell', quantityExecuted: 4, date: '2026-04-10T10:00:00.000Z' }),
    ]
    const { holdings } = await buildEMaklerImport([], orders, new Set())

    expect(holdings).toHaveLength(1)
    expect(holdings[0].quantity).toBe(6)
  })

  it('omits a fully closed position when there is no portfolio snapshot', async () => {
    const orders = [
      order({ side: 'buy', quantityExecuted: 10 }),
      order({ side: 'sell', quantityExecuted: 10, date: '2026-04-10T10:00:00.000Z' }),
    ]
    const { holdings, transactions } = await buildEMaklerImport([], orders, new Set())

    expect(holdings).toHaveLength(0)
    // the round trip is still auditable even though nothing is held
    expect(transactions).toHaveLength(2)
  })
})

describe('buildEMaklerImport — re-import safety', () => {
  // An order's deduplicationKey becomes its Transaction's externalId, which is
  // how the next import knows it's there (importedEMaklerOrderKeys) and what
  // importTransactions() dedups on. Both need the same key every time.
  it('produces stable dedup keys across repeated runs', async () => {
    const orders = [
      order({ side: 'buy', quantityExecuted: 10, price: 400 }),
      order({ side: 'sell', quantityExecuted: 4, price: 450, date: '2026-04-10T10:00:00.000Z' }),
    ]
    const first = await buildEMaklerImport([portfolio()], orders, new Set())
    const second = await buildEMaklerImport([portfolio()], orders, new Set())

    expect(second.transactions.map((t) => t.deduplicationKey))
      .toEqual(first.transactions.map((t) => t.deduplicationKey))
  })

  it('skips the orders the transaction log already has', async () => {
    const orders = [order({ side: 'buy' })]
    const first = await buildEMaklerImport([portfolio()], orders, new Set())
    const log = first.transactions.map((t) => ({ externalId: t.deduplicationKey, source: 'emakler_import' as const }))
    const { transactions, duplicatesSkipped } = await buildEMaklerImport([portfolio()], orders, importedEMaklerOrderKeys(log as Transaction[]))

    expect(transactions).toHaveLength(0)
    expect(duplicatesSkipped).toBe(1)
  })

  it('imports every order again once their transactions are gone (#105)', async () => {
    // Imported into one account, which was then deleted with its transactions:
    // the log no longer has them, so the same file imports in full.
    const orders = [order({ side: 'buy' }), order({ side: 'sell', quantityExecuted: 4, date: '2026-04-10T10:00:00.000Z' })]
    const { transactions, duplicatesSkipped } = await buildEMaklerImport([], orders, importedEMaklerOrderKeys([]))

    expect(transactions).toHaveLength(2)
    expect(duplicatesSkipped).toBe(0)
  })
})

describe('importedEMaklerOrderKeys', () => {
  it('reads the keys of eMakler transactions only, from every account', () => {
    const log = [
      { accountId: 'a', externalId: 'A|PL|d|1|2', source: 'emakler_import' },
      { accountId: 'b', externalId: 'B|PL|d|1|2', source: 'emakler_import' },
      { accountId: 'a', externalId: 'xtb-1', source: 'xtb_import' },
    ] as Transaction[]

    expect([...importedEMaklerOrderKeys(log)]).toEqual(['A|PL|d|1|2', 'B|PL|d|1|2'])
  })
})

describe('buildEMaklerImport — cost is the average of the buys (#101)', () => {
  const usd = (o: Partial<EMaklerOrderRow>) => order({ name: 'SAMPLE CORP', exchange: 'US', currency: 'USD', ...o })
  const usdPortfolio = (quantity: number) =>
    portfolio({ name: 'SAMPLE CORP', exchange: 'US', quantity, currentPrice: 160, priceCurrency: 'USD', totalValuePLN: quantity * 600 })
  const twoBuys = [
    usd({ quantityExecuted: 10, price: 100, date: '2026-01-05T10:00:00.000Z' }),
    usd({ quantityExecuted: 10, price: 150, date: '2026-02-02T10:00:00.000Z' }),
  ]

  it('averages every buy, each converted at its own day’s rate, with a portfolio file', async () => {
    const { holdings, warnings } = await buildEMaklerImport([usdPortfolio(20)], twoBuys, new Set(), DEFAULT_SETTINGS)

    // (10 × 100 × 4.0 + 10 × 150 × 3.8) / 20 = 485 PLN; 125 USD in the file's currency
    expect(holdings[0]).toMatchObject({ quantity: 20, purchaseDate: '2026-01-05', buyCount: 2, status: 'complete' })
    expect(holdings[0].purchasePrice).toBeCloseTo(485)
    expect(holdings[0].originalPurchasePrice).toBeCloseTo(125)
    expect(warnings).toEqual([])
  })

  it('averages every buy with the order history alone', async () => {
    const { holdings } = await buildEMaklerImport([], twoBuys, new Set(), DEFAULT_SETTINGS)

    expect(holdings[0]).toMatchObject({ quantity: 20, purchaseDate: '2026-01-05', buyCount: 2, status: 'complete' })
    expect(holdings[0].purchasePrice).toBeCloseTo(485)
  })

  it('keeps the average through a sale', async () => {
    const orders = [...twoBuys, usd({ side: 'sell', quantityExecuted: 5, price: 999, date: '2026-02-03T10:00:00.000Z' })]
    const { holdings } = await buildEMaklerImport([], orders, new Set(), DEFAULT_SETTINGS)

    expect(holdings[0].quantity).toBe(15)
    expect(holdings[0].purchasePrice).toBeCloseTo(485)
  })

  it('starts again from the next buy after the position was sold out', async () => {
    const orders = [
      usd({ quantityExecuted: 10, price: 100, date: '2026-01-05T10:00:00.000Z' }),
      usd({ side: 'sell', quantityExecuted: 10, price: 120, date: '2026-01-20T10:00:00.000Z' }),
      usd({ quantityExecuted: 4, price: 150, date: '2026-02-02T10:00:00.000Z' }),
    ]
    const { holdings } = await buildEMaklerImport([usdPortfolio(4)], orders, new Set(), DEFAULT_SETTINGS)

    expect(holdings[0]).toMatchObject({ purchaseDate: '2026-02-02', buyCount: 1 })
    expect(holdings[0].purchasePrice).toBeCloseTo(150 * 3.8)
    expect(holdings[0].nbpRateUsed).toBeCloseTo(3.8)
  })

  it('gives the same cost when the same file is imported again', async () => {
    const keys = new Set(twoBuys.map((o) => o.deduplicationKey))
    const { holdings, transactions } = await buildEMaklerImport([usdPortfolio(20)], twoBuys, keys, DEFAULT_SETTINGS)

    expect(transactions).toHaveLength(0)
    expect(holdings[0].purchasePrice).toBeCloseTo(485)
  })

  it('leaves the cost to be entered when a buy’s rate is missing', async () => {
    const orders = [...twoBuys, usd({ quantityExecuted: 1, price: 150, date: '2026-03-09T10:00:00.000Z' })]
    const { holdings, warnings } = await buildEMaklerImport([usdPortfolio(21)], orders, new Set(), DEFAULT_SETTINGS)

    expect(holdings[0]).toMatchObject({ purchasePrice: 0, status: 'missing_cost_basis' })
    expect(warnings).toEqual([
      'Could not resolve USD/PLN rate for SAMPLE CORP on 2026-03-09. Enter purchase price manually.',
      expect.stringContaining("its 3 orders aren't imported"),
    ])
  })
})

describe('withSplits — the cost again with the stock’s splits (#128)', () => {
  const usd = (o: Partial<EMaklerOrderRow>) => order({ name: 'SAMPLE CORP', exchange: 'US', currency: 'USD', ...o })
  const usdPortfolio = (quantity: number) =>
    portfolio({ name: 'SAMPLE CORP', exchange: 'US', quantity, currentPrice: 160, priceCurrency: 'USD', totalValuePLN: quantity * 600 })
  const twoBuys = [
    usd({ quantityExecuted: 10, price: 100, date: '2026-01-05T10:00:00.000Z' }),
    usd({ quantityExecuted: 10, price: 150, date: '2026-02-02T10:00:00.000Z' }),
  ]
  // 2-for-1 between the buys: the first 10 are 20 today, so 30 are held.
  const split = [{ date: '2026-01-20', ratio: 2 }]

  it('with the order history alone: the quantity and the average are per share held today', async () => {
    const { holdings } = await buildEMaklerImport([], twoBuys, new Set(), DEFAULT_SETTINGS)
    const h = withSplits(holdings[0], split)

    // (10 × 100 × 4.0 + 10 × 150 × 3.8) / 30 PLN; 2,500 USD / 30
    expect(h).toMatchObject({ quantity: 30, purchaseDate: '2026-01-05', buyCount: 2, status: 'complete' })
    expect(h.purchasePrice).toBeCloseTo(9700 / 30)
    expect(h.originalPurchasePrice).toBeCloseTo(2500 / 30)
    expect(h.nbpRateUsed).toBeCloseTo(3.88)
  })

  it('with a portfolio file: the file’s quantity stays, the average is per share held today', async () => {
    const { holdings } = await buildEMaklerImport([usdPortfolio(30)], twoBuys, new Set(), DEFAULT_SETTINGS)
    const h = withSplits(holdings[0], split)

    expect(h.quantity).toBe(30)
    expect(h.purchasePrice).toBeCloseTo(9700 / 30)
  })

  it('a split before the first buy changes nothing', async () => {
    const { holdings } = await buildEMaklerImport([], twoBuys, new Set(), DEFAULT_SETTINGS)
    const h = withSplits(holdings[0], [{ date: '2025-12-01', ratio: 2 }])

    expect(h.quantity).toBe(20)
    expect(h.purchasePrice).toBeCloseTo(485)
  })

  it('returns the holding as it is without splits, or without orders behind it', async () => {
    const { holdings } = await buildEMaklerImport([usdPortfolio(20)], twoBuys, new Set(), DEFAULT_SETTINGS)
    expect(withSplits(holdings[0], [])).toBe(holdings[0])

    const { holdings: noOrders } = await buildEMaklerImport([usdPortfolio(20)], [], new Set(), DEFAULT_SETTINGS)
    expect(withSplits(noOrders[0], split)).toBe(noOrders[0])
  })

  it('still leaves the cost to be entered when a buy’s rate is missing', async () => {
    const orders = [...twoBuys, usd({ quantityExecuted: 1, price: 150, date: '2026-03-09T10:00:00.000Z' })]
    const { holdings } = await buildEMaklerImport([usdPortfolio(31)], orders, new Set(), DEFAULT_SETTINGS)

    expect(withSplits(holdings[0], split)).toMatchObject({ purchasePrice: 0, status: 'missing_cost_basis' })
  })
})

describe('parseEMaklerNumber (#101)', () => {
  it('reads thousands written with a space or a non-breaking space', () => {
    expect(parseEMaklerNumber('1 234,50')).toBe(1234.5)
    expect(parseEMaklerNumber('1\u00a0234,50')).toBe(1234.5)
    expect(parseEMaklerNumber('12\u202f345 678,9')).toBe(12345678.9)
  })

  it('reads plain numbers as before', () => {
    expect(parseEMaklerNumber('12,5')).toBe(12.5)
    expect(parseEMaklerNumber(' 400 ')).toBe(400)
    expect(parseEMaklerNumber('0,0001')).toBe(0.0001)
  })
})

describe('buildEMaklerImport — orders with no exchange rate', () => {
  // No rate for 9 March; one for 5 January.
  const usd = (o: Partial<EMaklerOrderRow>) => order({ name: 'SAMPLE CORP', exchange: 'US', currency: 'USD', price: 50, ...o })
  const buy = usd({ side: 'buy', date: '2026-01-05T15:00:00.000Z' })
  const sale = usd({ side: 'sell', date: '2026-03-09T15:00:00.000Z' })

  it("leaves out a sale it can't convert, and says so, instead of saving it at 0 PLN", async () => {
    const { transactions, warnings } = await buildEMaklerImport([portfolio()], [sale], new Set())
    expect(transactions).toEqual([])
    expect(warnings).toEqual([
      "No USD/PLN rate for SAMPLE CORP on 2026-03-09, so its 1 order isn't imported. Import the file again later to add it.",
    ])
  })

  it("leaves out all of the instrument's orders, so its units aren't half counted, and keeps the others", async () => {
    const { transactions, warnings } = await buildEMaklerImport([portfolio()], [buy, sale, order()], new Set())
    expect(transactions.map((t) => t.name)).toEqual(['KRUK'])
    expect(warnings).toEqual([expect.stringContaining("its 2 orders aren't imported. Import the file again later to add them.")])
  })

  it('imports them from the same file once there is a rate, without a reload', async () => {
    await buildEMaklerImport([portfolio()], [sale], new Set(), DEFAULT_SETTINGS)
    USD_RATES['2026-03-09'] = 4
    try {
      const { transactions, warnings } = await buildEMaklerImport([portfolio()], [sale], new Set(), DEFAULT_SETTINGS)
      expect(transactions.map((t) => t.amountPLN)).toEqual([2000])
      expect(warnings).toEqual([])
    } finally {
      delete USD_RATES['2026-03-09']
    }
  })
})
