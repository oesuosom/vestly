// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '@/types'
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
vi.mock('@/context/SettingsContext', () => ({ useSettings: () => settings }))
vi.mock('@/context/PortfolioContext', () => ({ usePortfolio: () => ({ accounts: [], applyPrices: vi.fn() }) }))

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.clearAllMocks()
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
