// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Account, type HistoricalPricesCache, type Holding, type Settings, type Transaction } from '@/types'
import { loadSplitLookups, STOCK_SPLITS_UPDATED_EVENT } from '@/storage/splitStorage'
import { lookUpSplits, resetSplitLookupFailures, stocksToLookUp, type SplitStock } from './splitLookup'

// #124: splits of stocks no price history covers, looked up on their own.
// Made-up tickers and dates only.

const NOW = '2026-02-01T00:00:00.000Z'
const eodhdOn: Settings = {
  ...DEFAULT_SETTINGS,
  priceProvider: { id: 'eodhd', apiKey: 'fake-eodhd', enabled: true },
  exchangeRateProvider: { id: 'yahoo', enabled: true },
}
const yahooOnly: Settings = { ...eodhdOn, priceProvider: { ...eodhdOn.priceProvider, enabled: false } }

const holding = (id: string, ticker: string, extra: Partial<Holding> = {}): Holding => ({
  id, accountId: 'a', name: ticker, ticker, exchange: 'US', category: 'stock', quantity: 20,
  purchasePrice: 50, currentPrice: 50, purchaseDate: '2026-01-02', createdAt: NOW, updatedAt: NOW, ...extra,
})
const account = (holdings: Holding[], closedHoldings: Holding[] = []): Account => ({
  id: 'a', name: 'Test Broker', type: 'brokerage', createdAt: NOW, lastUpdated: NOW, holdings, closedHoldings,
})
let n = 0
const buy = (ticker: string, date: string, exchange = 'US'): Transaction => ({
  id: `t${++n}`, externalId: `t${n}`, accountId: 'a', type: 'buy', date, ticker, exchange, quantity: 1, amountPLN: -10,
  source: 'xtb_import', createdAt: NOW,
})
const history = (holdingId: string): HistoricalPricesCache => ({
  histories: [{ holdingId, prices: [], splits: [] }], fetchedAt: NOW, expiresAt: NOW,
})

describe('stocksToLookUp', () => {
  it('a closed holding, which never fetches a history, from its first row', () => {
    const closed = holding('c', 'GONE', { closedAt: '2026-01-20', purchaseDate: '2026-01-10' })
    expect(stocksToLookUp([account([], [closed])], [buy('GONE', '2026-01-05T10:00:00.000Z')], null, {}))
      .toEqual([{ key: 'GONE', ticker: 'GONE', exchange: 'US', from: '2026-01-05' }])
  })

  it('not a stock whose history covers its rows, nor one looked up from early enough', () => {
    const rows = [buy('HIST', '2026-01-02T10:00:00.000Z'), buy('SEEN', '2026-01-02T10:00:00.000Z')]
    const accounts = [account([holding('h', 'HIST'), holding('s', 'SEEN')])]
    const lookups = { SEEN: { splits: [], from: '2026-01-01', checkedAt: NOW } }
    expect(stocksToLookUp(accounts, rows, history('h'), lookups)).toEqual([])
  })

  it('a stock whose rows start before its history (an earlier round) or its lookup', () => {
    const accounts = [account([holding('h', 'HIST'), holding('s', 'SEEN')])]
    const rows = [buy('HIST', '2025-06-02T10:00:00.000Z'), buy('SEEN', '2025-06-02T10:00:00.000Z')]
    const lookups = { SEEN: { splits: [], from: '2026-01-01', checkedAt: NOW } }
    expect(stocksToLookUp(accounts, rows, history('h'), lookups).map((s) => [s.key, s.from])).toEqual([
      ['HIST', '2025-06-02'], ['SEEN', '2025-06-02'],
    ])
  })

  it('a stock an import is about to add, from its rows alone', () => {
    expect(stocksToLookUp([account([])], [buy('NEWS', '2026-01-02T10:00:00.000Z')], null, {}).map((s) => s.key)).toEqual(['NEWS'])
  })

  it('a stock given as extra, e.g. a holding an eMakler import is about to add, unless it was looked up from early enough (#128)', () => {
    const extra = [{ key: 'EXMP', ticker: 'EXMP', exchange: 'PL', from: '2026-01-02' }]
    expect(stocksToLookUp([account([])], [], null, {}, extra)).toEqual(extra)
    const lookups = { EXMP: { splits: [], from: '2026-01-01', checkedAt: '2026-11-01T00:00:00.000Z' } }
    expect(stocksToLookUp([account([])], [], null, lookups, extra)).toEqual([])
  })

  it('never crypto, bonds, or a row with no exchange', () => {
    const accounts = [account([
      holding('c', 'BTC', { exchange: 'CC', category: 'crypto' }),
      holding('b', 'EDO0136', { category: 'bond', exchange: undefined }),
    ])]
    const rows = [buy('BTC', '2026-01-02T10:00:00.000Z', 'CC'), { ...buy('NOEX', '2026-01-02T10:00:00.000Z'), exchange: undefined }]
    expect(stocksToLookUp(accounts, rows, null, {})).toEqual([])
  })
})

describe('lookUpSplits', () => {
  const STOCK: SplitStock = { key: 'EXMP', ticker: 'EXMP', exchange: 'US', from: '2026-01-02' }
  const SPLIT_TS = Date.parse('2026-01-06T00:00:00Z') / 1000
  let eodhdFails: boolean
  let yahooFails: boolean

  const fetchMock = vi.fn(async (input: unknown) => {
    const url = String(input)
    if (url.startsWith('/api/eodhd/splits/')) {
      return eodhdFails ? new Response('error', { status: 500 }) : Response.json([{ date: '2026-01-06', split: '2.000000/1.000000' }])
    }
    if (url.includes('/v8/finance/chart/')) {
      if (yahooFails) return new Response('Too Many Requests', { status: 429 })
      return Response.json({ chart: { result: [{
        events: { splits: { [SPLIT_TS]: { date: SPLIT_TS, numerator: 2, denominator: 1 } } },
      }] } })
    }
    return new Response('not found', { status: 404 })
  })
  const asked = () => fetchMock.mock.calls.map(([u]) => String(u))

  beforeEach(() => {
    localStorage.clear()
    resetSplitLookupFailures()
    eodhdFails = false
    yahooFails = false
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
    fetchMock.mockClear()
  })

  it('asks Yahoo first, and EODHD not at all when Yahoo answers; saves what it found', async () => {
    const saved = vi.fn()
    window.addEventListener(STOCK_SPLITS_UPDATED_EVENT, saved)
    const found = await lookUpSplits([STOCK], eodhdOn)
    window.removeEventListener(STOCK_SPLITS_UPDATED_EVENT, saved)
    expect(found.EXMP).toMatchObject({ splits: [{ date: '2026-01-06', ratio: 2 }], from: '2026-01-02' })
    expect(loadSplitLookups()).toEqual(found)
    expect(saved).toHaveBeenCalledOnce()
    expect(asked()).toEqual([expect.stringContaining('/v8/finance/chart/EXMP?interval=1mo&')])
    expect(asked()[0]).toContain(`period1=${Date.parse('2026-01-02T00:00:00Z') / 1000}&`)
  })

  it('falls back to EODHD, in one request, when Yahoo can’t answer', async () => {
    yahooFails = true
    const found = await lookUpSplits([STOCK], eodhdOn)
    expect(found.EXMP.splits).toEqual([{ date: '2026-01-06', ratio: 2 }])
    expect(asked()).toHaveLength(2)
    expect(asked()[1]).toContain('/api/eodhd/splits/EXMP.US?')
    expect(asked()[1]).toContain('from=2026-01-02')
  })

  it('asks only Yahoo when EODHD is off', async () => {
    expect((await lookUpSplits([STOCK], yahooOnly)).EXMP.splits).toHaveLength(1)
    expect(asked().filter((u) => u.includes('eodhd'))).toEqual([])
  })

  it('asks only EODHD when Yahoo is off', async () => {
    expect((await lookUpSplits([STOCK], { ...eodhdOn, exchangeRateProvider: { id: 'yahoo', enabled: false } })).EXMP.splits).toHaveLength(1)
    expect(asked().filter((u) => u.includes('/chart/'))).toEqual([])
  })

  it('saves nothing when neither answers, and doesn’t ask again for an hour', async () => {
    eodhdFails = true
    yahooFails = true
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-02-01T10:00:00Z'))
    expect(await lookUpSplits([STOCK], eodhdOn)).toEqual({})
    expect(loadSplitLookups()).toEqual({})
    expect(asked()).toHaveLength(2)

    vi.setSystemTime(new Date('2026-02-01T10:30:00Z'))
    await lookUpSplits([STOCK], eodhdOn)
    expect(asked()).toHaveLength(2)

    eodhdFails = false
    vi.setSystemTime(new Date('2026-02-01T11:01:00Z'))
    expect((await lookUpSplits([STOCK], eodhdOn)).EXMP.splits).toHaveLength(1)
  })
})
