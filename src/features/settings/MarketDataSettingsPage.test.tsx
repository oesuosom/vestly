// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Account } from '@/types'
import { makeAccount, makeHolding } from '@/test/builders'
import { isHistoricalCacheFresh, loadHistoricalPricesCache, saveHistoricalPricesCache } from '@/storage/historicalPriceStorage'
import { MarketDataSettingsPage } from './MarketDataSettingsPage'

const settings = {
  ...DEFAULT_SETTINGS,
  coinGeckoEnabled: false,
  coinGeckoApiKey: '',
  updatePriceProvider: vi.fn(),
  updateExchangeRateProvider: vi.fn(),
  updateNbpEnabled: vi.fn(),
  updateCoinGeckoEnabled: vi.fn(),
  updateCoinGeckoApiKey: vi.fn(),
}
let accounts: Account[] = []
vi.mock('@/context/SettingsContext', () => ({ useSettings: () => settings }))
vi.mock('@/context/PortfolioContext', () => ({ usePortfolio: () => ({ accounts, applyPrices: vi.fn() }) }))

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  accounts = []
})

describe('MarketDataSettingsPage', () => {
  it('says what each provider is used for', () => {
    render(<MarketDataSettingsPage />)
    expect(screen.getByText('Backup for prices and price history, and dividends for AI insights.')).toBeTruthy()
    expect(screen.getByText('Prices, price history and news for AI insights.')).toBeTruthy()
    expect(screen.getByText('Exchange rates for history and imports.')).toBeTruthy()
    expect(screen.getByText('Crypto prices and their history.')).toBeTruthy()
  })

  it('keeps the description for a provider without a key, and no extra lines', () => {
    render(<MarketDataSettingsPage />)
    expect(screen.queryByText('Add an API key to enable this provider.')).toBeNull()
    // EODHD needs a key, so its switch stays disabled without one.
    expect((screen.getByRole('switch', { name: 'EODHD' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('lets CoinGecko be switched on without a key (free tier)', () => {
    render(<MarketDataSettingsPage />)
    const toggle = screen.getByRole('switch', { name: 'CoinGecko' }) as HTMLButtonElement
    expect(toggle.disabled).toBe(false)
    fireEvent.click(toggle)
    expect(settings.updateCoinGeckoEnabled).toHaveBeenCalledWith(true)
  })
})

describe('MarketDataSettingsPage — icon buttons', () => {
  it('names the settings and key buttons after their provider', () => {
    render(<MarketDataSettingsPage />)
    fireEvent.click(screen.getByRole('button', { name: 'Show EODHD settings' }))
    expect(screen.getByRole('button', { name: 'Hide EODHD settings' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Show EODHD API key' }))
    expect(screen.getByRole('button', { name: 'Hide EODHD API key' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Show CoinGecko settings' }))
    expect(screen.getByRole('button', { name: 'Show CoinGecko API key' })).toBeTruthy()
  })
})

describe('MarketDataSettingsPage — a new key (#184)', () => {
  it('lets prices that could not be fetched be asked for again at once, keeping the rest', () => {
    const saved = { holdingId: 'h1', price: 50, currency: 'PLN', fetchedAt: '2026-12-10T09:00:00.000Z', pricedAs: 'AAA|PL|' }
    const miss = { holdingId: 'h2', pricedAs: 'BBB|PL|', retryAt: '2026-12-10T10:00:00.000Z' }
    localStorage.setItem('ft_price_cache_v3', JSON.stringify({ entries: [saved], misses: [miss] }))

    render(<MarketDataSettingsPage />)
    fireEvent.click(screen.getByRole('button', { name: 'Show EODHD settings' }))
    const key = screen.getByPlaceholderText(/key/i)
    fireEvent.change(key, { target: { value: 'fake-new-key' } })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))

    expect(settings.updatePriceProvider).toHaveBeenCalledWith('eodhd', 'fake-new-key', expect.anything())
    expect(JSON.parse(localStorage.getItem('ft_price_cache_v3')!)).toEqual({ entries: [saved] })
  })
})

describe('MarketDataSettingsPage — saved price history', () => {
  const open = makeHolding({ id: 'open', ticker: 'BBB', exchange: 'PL' })
  const sold = makeHolding({ id: 'sold', ticker: 'AAA', exchange: 'PL', closedAt: '2026-02-01' })
  const prices = [{ date: '2026-01-05', pricePLN: 10 }]
  const pricesOf = (id: string) => loadHistoricalPricesCache()?.histories.find((h) => h.holdingId === id)?.prices
  const save = () => saveHistoricalPricesCache({
    histories: [open, sold].map((h) => ({ holdingId: h.id, prices, currency: 'PLN', source: 'yahoo' as const, splits: [] })),
    fetchedAt: '2026-02-02T09:00:00.000Z', expiresAt: '2099-01-01T00:00:00.000Z', providers: 'yahoo',
  })

  it('Rebuild keeps what it cannot fetch, and says so', async () => {
    accounts = [makeAccount({ holdings: [open], closedHoldings: [sold] })]
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    save()
    render(<MarketDataSettingsPage />)
    fireEvent.click(screen.getByRole('button', { name: /rebuild/i }))
    await waitFor(() => expect(screen.getAllByText(/couldn.t/i).length).toBeGreaterThan(0))
    expect(pricesOf('open')).toEqual(prices)
    expect(pricesOf('sold')).toEqual(prices)
  })

  it('a new CoinGecko key has everything fetched again without dropping it first', () => {
    save()
    render(<MarketDataSettingsPage />)
    fireEvent.click(screen.getByRole('button', { name: 'Show CoinGecko settings' }))
    fireEvent.change(screen.getByPlaceholderText(/key/i), { target: { value: 'fake-new-key' } })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))
    expect(pricesOf('sold')).toEqual(prices)
    expect(isHistoricalCacheFresh(loadHistoricalPricesCache())).toBe(false)
  })
})

describe('MarketDataSettingsPage — Update', () => {
  const provider = settings.exchangeRateProvider
  afterEach(() => { settings.exchangeRateProvider = provider })
  const update = () => fireEvent.click(screen.getByRole('button', { name: 'Update' }))

  it('says so when every price failed, with Retry', async () => {
    settings.exchangeRateProvider = { ...provider, id: 'yahoo', enabled: true }
    accounts = [makeAccount({ holdings: [makeHolding({ ticker: 'AAA', exchange: 'PL' })] })]
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    render(<MarketDataSettingsPage />)
    update()
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe("Couldn't update prices. Check your connection and API key."))
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy()
  })

  it('says why when nothing can be priced, without Retry', async () => {
    render(<MarketDataSettingsPage />)
    update()
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/^No holdings with ticker and exchange set/))
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
  })
})
