/**
 * The made-up portfolio that scripts/browser.mjs opens Vestly with, written by
 * the app's own storage code, so it's always in the form the app reads.
 * Dates count back from today, so charts always have a year of prices.
 */
import '@/test/memoryStorage'
import { format, subDays } from 'date-fns'
import { pricedAs } from '@/domain/priceUpdates'
import { PRICE_CACHE_KEY } from '@/services/market-data/priceFetcher'
import type { PriceCache } from '@/services/market-data/types'
import { historyProviderSignature } from '@/services/market-data/yahooHistorical'
import { saveHistoricalPricesCache } from '@/storage/historicalPriceStorage'
import { KEYS, SCHEMA_VERSION } from '@/storage/portfolioStore'
import * as builders from '@/test/builders'
import { dailyPricesUntil } from '@/test/priceHistory'
import { DEFAULT_SETTINGS, type Account, type Settings, type ThemeMode, type Transaction } from '@/types'
import { todayISO } from '@/utils/today'

export type SamplePortfolio = { accounts: Account[]; transactions: Transaction[]; settings: Settings }

const { makeAccount, makeBuy, makeDeposit, makeHolding, makeTransaction } = builders
const daysAgo = (days: number) => format(subDays(new Date(), days), 'yyyy-MM-dd')
const at = (days: number) => `${daysAgo(days)}T10:00:00.000Z`

function samplePortfolio(theme: ThemeMode): SamplePortfolio {
  const cdr = { ticker: 'CDR', exchange: 'PL', instrument: 'CD Projekt' }
  const lastUpdated = new Date().toISOString()
  return {
    // The app works out each account's Cash from its transactions and adds it by itself.
    accounts: [
      makeAccount({
        id: 'broker', name: 'Example Broker', lastUpdated, holdings: [
          makeHolding({ id: 'cdr', accountId: 'broker', name: 'CD Projekt', ticker: 'CDR', exchange: 'PL', currency: 'PLN', quantity: 20, purchasePrice: 200, currentPrice: 260, purchaseDate: daysAgo(360) }),
          makeHolding({ id: 'aapl', accountId: 'broker', name: 'Apple', ticker: 'AAPL', exchange: 'US', currency: 'USD', quantity: 5, purchasePrice: 900, currentPrice: 820, purchaseDate: daysAgo(200) }),
        ],
      }),
      makeAccount({
        id: 'ike', name: 'Example IKE', type: 'ike', lastUpdated, holdings: [
          makeHolding({ id: 'vwce', accountId: 'ike', name: 'Vanguard FTSE All-World', ticker: 'VWCE', exchange: 'XETRA', currency: 'EUR', category: 'etf', quantity: 12, purchasePrice: 500, currentPrice: 580, purchaseDate: daysAgo(300) }),
        ],
      }),
      makeAccount({
        id: 'crypto', name: 'Example Crypto', type: 'crypto', lastUpdated, holdings: [
          makeHolding({ id: 'btc', accountId: 'crypto', name: 'Bitcoin', ticker: 'BTC', exchange: 'CC', category: 'crypto', quantity: 0.01, purchasePrice: 300_000, currentPrice: 360_000, purchaseDate: daysAgo(150) }),
        ],
      }),
    ],
    transactions: [
      makeDeposit({ id: 'deposit', accountId: 'broker', date: at(365), amountPLN: 10_000 }),
      makeBuy({ id: 'buy-cdr', accountId: 'broker', date: at(360), quantity: 20, amountPLN: -4000, relatedHoldingId: 'cdr', ...cdr }),
      makeBuy({ id: 'buy-aapl', accountId: 'broker', date: at(200), quantity: 5, amountPLN: -4500, relatedHoldingId: 'aapl', ticker: 'AAPL', exchange: 'US', instrument: 'Apple' }),
      makeTransaction({ id: 'dividend', accountId: 'broker', type: 'dividend', date: at(90), amountPLN: 50, relatedInstrument: 'CD Projekt', relatedTicker: 'CDR', relatedHoldingId: 'cdr' }),
      makeDeposit({ id: 'deposit-ike', accountId: 'ike', date: at(301), amountPLN: 6000 }),
      makeBuy({ id: 'buy-vwce', accountId: 'ike', date: at(300), quantity: 12, amountPLN: -6000, relatedHoldingId: 'vwce', ticker: 'VWCE', exchange: 'XETRA', instrument: 'Vanguard FTSE All-World' }),
      makeBuy({ id: 'buy-btc', accountId: 'crypto', date: at(150), quantity: 0.01, amountPLN: -3000, relatedHoldingId: 'btc', ticker: 'BTC', exchange: 'CC', instrument: 'Bitcoin' }),
    ],
    settings: { ...DEFAULT_SETTINGS, userName: 'Test User', theme },
  }
}

/** Today's price and up to a year of daily ones for every holding, so nothing has to be downloaded. */
function savePrices({ accounts, settings }: SamplePortfolio): void {
  const now = new Date()
  const pricesTo = dailyPricesUntil(todayISO())
  const holdings = accounts.flatMap((a) => a.holdings).filter((h) => h.category !== 'cash')
  const today: PriceCache = {
    entries: holdings.map((h) => ({
      holdingId: h.id, price: h.currentPrice, currency: 'PLN', fetchedAt: now.toISOString(), pricedAs: pricedAs(h),
    })),
  }
  localStorage.setItem(PRICE_CACHE_KEY, JSON.stringify(today))
  saveHistoricalPricesCache({
    histories: holdings.map((h) => ({
      holdingId: h.id,
      prices: pricesTo(h.purchaseDate, h.purchasePrice, h.currentPrice)
        // A gentle wave, so charts aren't straight lines.
        .map((p, day) => ({ ...p, pricePLN: p.pricePLN * (1 + 0.04 * Math.sin(day / 9)) })),
      source: 'yahoo',
      splits: [],
      currency: h.currency,
      askedAt: now.toISOString(),
    })),
    fetchedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + 7 * 86_400_000).toISOString(),
    providers: historyProviderSignature(settings),
  })
}

/**
 * Everything to put in the browser's localStorage. `edit` changes the sample
 * first; it also gets the test builders, to add records with.
 */
export function sampleStorage(
  theme: ThemeMode,
  edit?: (portfolio: SamplePortfolio, make: typeof builders) => void,
): Record<string, string> {
  const portfolio = samplePortfolio(theme)
  edit?.(portfolio, builders)
  localStorage.clear()
  savePrices(portfolio)
  const save = (key: string, value: unknown) => localStorage.setItem(key, JSON.stringify(value))
  save(KEYS.VERSION, { version: SCHEMA_VERSION, createdAt: builders.TEST_NOW, updatedAt: builders.TEST_NOW })
  save(KEYS.ACCOUNTS, portfolio.accounts)
  save(KEYS.TRANSACTIONS, portfolio.transactions)
  save(KEYS.SNAPSHOTS, [])
  save(KEYS.SETTINGS, portfolio.settings)
  return Object.fromEntries(Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!)
    .map((key) => [key, localStorage.getItem(key)!]))
}
