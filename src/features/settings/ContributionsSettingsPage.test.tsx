// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ContributionsSettingsPage } from '@/features/settings/ContributionsSettingsPage'
import { KEYS } from '@/storage/portfolioStore'

// #118: the note under the card names the IKE/IKZE accounts that count what
// was bought because they have no deposits recorded. Made-up data only.

const now = '2026-01-01T00:00:00.000Z'
const year = new Date().getFullYear()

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

beforeEach(() => localStorage.clear())
afterEach(cleanup)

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
