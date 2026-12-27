// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeAccount, makeHolding } from '@/test/builders'
import { portfolio, renderInProviders, seedStore } from '@/test/portfolioHarness'
import type { Holding } from '@/types'
import { EMaklerImportFlow } from './EMaklerImportFlow'

// The eMakler import from its files to the done screen. Made-up instruments,
// amounts and account only.

/** eMakler's files are windows-1250; these lines are plain ASCII, so each character is its byte. */
const csv = (name: string, lines: string[]) =>
  new File([Uint8Array.from([...lines.join('\r\n')].map((c) => c.charCodeAt(0)))], name, { type: 'text/csv' })

const HEADER_BLOCK = ['Imie i nazwisko;Jan Example', 'Numer rachunku;00000000000000000000000000', '']
/** `rows`: "FOO;WWA-GPW;10;55,00;PLN;550,00;PLN" — name, market, quantity, price, value. */
const portfolioFile = (...rows: string[]) => ({
  file: csv('portfolio.csv', [...HEADER_BLOCK, 'Papier;Gielda;Liczba dostepna (Blokady);Kurs;Waluta;Wartosc;Waluta', ...rows]),
  type: 'portfolio' as const,
})

type Files = Parameters<typeof EMaklerImportFlow>[0]['files']
const onComplete = vi.fn()

function renderFlow(files: Files, holdings: Holding[] = []) {
  seedStore({ accounts: [makeAccount({ id: 'mb', holdings })] })
  renderInProviders(<EMaklerImportFlow accountId="mb" accountName="Broker M" files={files} onComplete={onComplete} onBack={vi.fn()} />)
}

/** The preview's row for an instrument, once the files are read. */
const rowOf = async (name: string) => (await screen.findByText(name)).closest('tr')!
const held = () => portfolio.accounts[0].holdings.filter((h) => !h.isSynthetic)
const confirmButton = () => screen.getByRole('button', { name: 'Confirm Import' }) as HTMLButtonElement

afterEach(() => {
  cleanup()
  onComplete.mockClear()
})

describe('a new holding with no order for it', () => {
  it('reads a typed purchase price with a thousands separator', async () => {
    renderFlow([portfolioFile('FOO;WWA-GPW;10;1300,00;PLN;13000,00;PLN')])
    const row = await rowOf('FOO')
    fireEvent.change(within(row).getByPlaceholderText('Enter'), { target: { value: '1.234,56' } })
    fireEvent.click(confirmButton())
    await waitFor(() => expect(held()).toMatchObject([{ name: 'FOO', quantity: 10, purchasePrice: 1234.56 }]))
  })
})
