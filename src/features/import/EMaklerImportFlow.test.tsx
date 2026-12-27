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

/** `rows`: "FOO;WWA-GPW;K;10;55,00;02.01.2026" — name, market, K (buy) or S (sell), quantity, price, day. */
const ordersFile = (...rows: string[]) => ({
  file: csv('orders.csv', [
    ...HEADER_BLOCK,
    'Stan;Papier;Gielda;K/S;Liczba zlecona;Liczba zrealizowana;Limit ceny;Walute;Limit aktywacji;Data zlecenia',
    ...rows.map((row) => {
      const [name, market, side, quantity, price, day] = row.split(';')
      return `Zrealizowane;${name};${market};${side};${quantity};${quantity};${price};PLN;;${day} 10:00:00`
    }),
  ]),
  type: 'order_history' as const,
})

type Files = Parameters<typeof EMaklerImportFlow>[0]['files']
const onComplete = vi.fn()

function renderFlow(files: Files, holdings: Holding[] = []) {
  seedStore({ accounts: [makeAccount({ id: 'mb', holdings })] })
  renderInProviders(<EMaklerImportFlow accountId="mb" accountName="Broker M" files={files} onComplete={onComplete} onBack={vi.fn()} />)
}

/** The preview's row for an instrument, once the files are read. */
const rowOf = async (name: string) => (await screen.findAllByText(name))[0].closest('tr')!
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

describe('a holding the file updates', () => {
  it('shows the purchase price and category it keeps, with nothing to fill in', async () => {
    const etf = makeHolding({ id: 'h1', accountId: 'mb', name: 'FOO', ticker: 'FOO', exchange: 'PL', category: 'etf', quantity: 8, purchasePrice: 50 })
    renderFlow([portfolioFile('FOO;WWA-GPW;10;55,00;PLN;550,00;PLN')], [etf])
    const row = await rowOf('FOO')
    expect(within(row).getByText('Update')).toBeTruthy()
    expect(within(row).getByText('50 PLN')).toBeTruthy()
    expect(within(row).getByText('ETF')).toBeTruthy()
    expect(within(row).queryByRole('textbox')).toBeNull()
    expect(within(row).queryByRole('button')).toBeNull()
    expect(screen.queryByText(/zero cost basis/)).toBeNull()
    expect(screen.queryByText(/missing cost basis/)).toBeNull()

    fireEvent.click(confirmButton())
    await waitFor(() => expect(held()).toMatchObject([{ id: 'h1', quantity: 10, currentPrice: 55, purchasePrice: 50, category: 'etf' }]))
  })
})

describe('orders that change no holding', () => {
  const FINISHED = ['FOO;WWA-GPW;K;10;50,00;02.01.2026', 'FOO;WWA-GPW;S;10;60,00;05.01.2026']
  const trades = () => portfolio.transactions.map((t) => [t.type, t.quantity, t.amountPLN])

  it('an order history of finished trades only can be imported', async () => {
    renderFlow([ordersFile(...FINISHED)])
    expect(await screen.findByText('2 orders to record as transactions. They don’t change your holdings.')).toBeTruthy()
    fireEvent.click(confirmButton())

    expect(await screen.findByText('2 transactions imported.')).toBeTruthy()
    expect(trades()).toEqual([['buy', 10, -500], ['sell', 10, 600]])
    expect(held()).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(onComplete).toHaveBeenCalledWith('2 transactions imported.')
  })

  it('importing it again has nothing to record', async () => {
    renderFlow([ordersFile(...FINISHED)])
    await screen.findByText(/2 orders to record/)
    fireEvent.click(confirmButton())
    await screen.findByRole('button', { name: 'Done' })
    cleanup()

    renderInProviders(<EMaklerImportFlow accountId="mb" accountName="Broker M" files={[ordersFile(...FINISHED)]} onComplete={onComplete} onBack={vi.fn()} />)
    expect(await screen.findByText('No changes detected — your holdings are already up to date.')).toBeTruthy()
    expect(confirmButton().disabled).toBe(true)
  })
})

describe('the done screen', () => {
  const foo = () => makeHolding({ id: 'h1', accountId: 'mb', name: 'FOO', ticker: 'FOO', exchange: 'PL', quantity: 8, purchasePrice: 50 })

  it('counts the orders recorded when the holding is left as it was', async () => {
    // 8 held with no history: one more buy can't explain them, so nothing is updated.
    renderFlow([ordersFile('FOO;WWA-GPW;K;2;55,00;02.02.2026')], [foo()])
    await rowOf('FOO')
    fireEvent.click(confirmButton())
    fireEvent.click(await screen.findByRole('button', { name: 'Continue' }))
    expect(await screen.findByText('1 transaction imported.')).toBeTruthy()
  })

  it('names the holdings changed after the orders recorded', async () => {
    renderFlow([portfolioFile('FOO;WWA-GPW;10;55,00;PLN;550,00;PLN'), ordersFile('FOO;WWA-GPW;K;2;55,00;02.02.2026')], [foo()])
    await rowOf('FOO')
    fireEvent.click(confirmButton())
    expect(await screen.findByText('1 transaction imported. Updated 1 holding in Broker M.')).toBeTruthy()
  })
})
