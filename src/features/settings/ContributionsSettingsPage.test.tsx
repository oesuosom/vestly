// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ContributionsSettingsPage } from '@/features/settings/ContributionsSettingsPage'
import { KEYS } from '@/storage/portfolioStore'

// #118: the note under the card names the IKE/IKZE accounts that count what
// was bought because they have no deposits recorded. Made-up data only.

const now = '2026-01-01T00:00:00.000Z'
const year = 2026

const account = (id: string, name: string, type: string) => ({
  id, name, type, createdAt: now, lastUpdated: now,
  holdings: [{
    id: `h-${id}`, accountId: id, name: 'Example', category: 'stock', quantity: 1, purchasePrice: 1000,
    currentPrice: 1000, purchaseDate: `${year}-03-01`, createdAt: now, updatedAt: now,
  }],
})

const deposit = (accountId: string, amountPLN: number) => ({
  id: `d-${accountId}`, accountId, type: 'deposit', date: `${year}-02-01T09:00:00.000Z`, amountPLN,
  externalId: `d-${accountId}`, source: 'xtb_import', createdAt: now,
})

function seed(accounts: unknown[], transactions: unknown[]) {
  localStorage.setItem(KEYS.ACCOUNTS, JSON.stringify(accounts))
  localStorage.setItem(KEYS.TRANSACTIONS, JSON.stringify(transactions))
}

const NOTE = /no deposits recorded/

beforeEach(() => {
  localStorage.clear()
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-06-15T12:00:00Z') })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('ContributionsSettingsPage — where the amount comes from (#118)', () => {
  it('counts deposits and shows no note when every account has them', () => {
    seed([account('a', 'Test IKE', 'ike')], [deposit('a', 5000)])
    render(<ContributionsSettingsPage />)
    expect(screen.getByText('5 000 /')).toBeTruthy()
    expect(screen.queryByText(NOTE)).toBeNull()
  })

  it('names the one account that counts purchases', () => {
    seed([account('a', 'Test IKE', 'ike'), account('b', 'Hand IKE', 'ike')], [deposit('a', 5000)])
    render(<ContributionsSettingsPage />)
    expect(screen.getByText('6 000 /')).toBeTruthy()
    expect(screen.getByText(NOTE).textContent).toBe(
      "Hand IKE has no deposits recorded, so it counts what was bought this year. Import XTB's Cash Operations to count deposits instead.",
    )
  })

  it('names several accounts, IKZE too, and leaves out other account types', () => {
    seed([account('a', 'Hand IKE', 'ike'), account('b', 'Hand IKZE', 'ikze'), account('c', 'Broker', 'brokerage')], [])
    render(<ContributionsSettingsPage />)
    expect(screen.getByText(NOTE).textContent).toMatch(/^Hand IKE and Hand IKZE have no deposits recorded, so they count/)
  })
})

describe('ContributionsSettingsPage — official limits (#232)', () => {
  const field = (type: 'IKE' | 'IKZE') => screen.getByLabelText<HTMLInputElement>(`${type} limit (PLN)`)
  const stored = () => JSON.parse(localStorage.getItem(KEYS.CONTRIBUTIONS) ?? 'null')
  const store = (contributions: object) => localStorage.setItem(KEYS.CONTRIBUTIONS, JSON.stringify({ ike: [], ikze: [], updatedAt: now, ...contributions }))
  const type = (input: HTMLInputElement, value: string) => {
    fireEvent.change(input, { target: { value } })
    fireEvent.blur(input)
  }

  it('fills in the official limits when nothing is typed in', () => {
    render(<ContributionsSettingsPage />)
    expect([field('IKE').value, field('IKZE').value]).toEqual(['28 260', '11 304'])
    expect(screen.getAllByText('Official limit')).toHaveLength(2)
  })

  it('shows 2027 limits in 2027, and rounds what is left down', () => {
    vi.setSystemTime(new Date('2027-01-02T12:00:00Z'))
    render(<ContributionsSettingsPage />)
    expect([field('IKE').value, field('IKZE').value]).toEqual(['30 099', '12 039,60'])
    expect(screen.getByText('12 039 PLN remaining')).toBeTruthy()
  })

  it('keeps a limit typed in before, and goes back to the official one', () => {
    store({ ike: [{ year: 2025, limit: 26019 }, { year: 2026, limit: 20000 }] })
    render(<ContributionsSettingsPage />)
    expect(field('IKE').value).toBe('20 000')
    expect(screen.getByText(/^Your limit/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Use official IKE limit' }))
    expect(field('IKE').value).toBe('28 260')
    expect(document.activeElement).toBe(field('IKE'))
    fireEvent.blur(field('IKE'))
    expect(stored().ike).toEqual([{ year: 2025, limit: 26019 }])
  })

  it('saves a typed limit, with spaces and a comma, and ignores what is not an amount', () => {
    render(<ContributionsSettingsPage />)
    type(field('IKE'), '20 500,50')
    expect(stored().ike).toEqual([{ year: 2026, limit: 20500.5 }])
    expect(field('IKE').value).toBe('20 500,50')
    type(field('IKE'), 'abc')
    expect(field('IKE').value).toBe('20 500,50')
    type(field('IKE'), '')
    expect(field('IKE').value).toBe('28 260')
    expect(stored().ike).toEqual([])
  })

  it('keeps a limit typed in another tab when a different one changes here', () => {
    render(<ContributionsSettingsPage />)
    store({ ike: [{ year: 2026, limit: 20000 }] }) // the other tab
    type(field('IKZE'), '9000')
    expect(stored()).toMatchObject({ ike: [{ year: 2026, limit: 20000 }], ikze: [{ year: 2026, limit: 9000 }] })
    expect(field('IKE').value).toBe('20 000')
  })

  it('does not save the official amount as your own', () => {
    render(<ContributionsSettingsPage />)
    type(field('IKZE'), '11304')
    expect(screen.getAllByText('Official limit')).toHaveLength(2)
    expect(stored()).toBeNull()
  })

  it('raises only the IKZE limit when self-employed, also when the official amount was typed in before', () => {
    store({ ikze: [{ year: 2026, limit: 11304 }] })
    render(<ContributionsSettingsPage />)
    const toggle = screen.getByRole('switch', { name: 'Self-employed' })
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    expect(screen.getByText('Raises the official IKZE limit from 11 304 to 16 956 PLN')).toBeTruthy()
    fireEvent.click(toggle)
    expect([field('IKE').value, field('IKZE').value]).toEqual(['28 260', '16 956'])
    expect(screen.getAllByText('Official limit')).toHaveLength(2)
    expect(stored().selfEmployed).toBe(true)
  })

  it('says so when the limit cannot be looked up, and lets you type it in', async () => {
    vi.setSystemTime(new Date('2030-01-02T12:00:00Z'))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 503 })))
    render(<ContributionsSettingsPage />)
    expect(screen.getAllByText('Looking up the limit…')).toHaveLength(2)
    await act(async () => {})
    expect(await screen.findAllByText("Couldn't look up the limit, type it in")).toHaveLength(2)
    type(field('IKE'), '33000')
    expect(screen.getByText('Your limit')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Use official IKE limit' })).toBeNull()
  })
})
