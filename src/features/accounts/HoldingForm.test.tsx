// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HoldingForm, type HoldingFormValues } from './HoldingForm'
import type { LearnedCurrency } from './priceCurrencyFieldState'

// Issue #69. Made-up holding only.

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const EDIT: Partial<HoldingFormValues> = {
  name: 'Example', ticker: 'EXMP', exchange: 'UK', category: 'stock',
  quantity: 2, purchasePrice: 40, currentPrice: 50, purchaseDate: '2026-01-02',
}

function renderForm(opts: { exchange?: string; chosen?: string; learned?: LearnedCurrency } = {}) {
  const onSubmit = vi.fn()
  render(
    <HoldingForm
      onSubmit={onSubmit}
      onCancel={() => {}}
      defaultValues={{ ...EDIT, exchange: opts.exchange ?? 'UK', chosenCurrency: opts.chosen ?? '' }}
      learnedCurrency={opts.learned}
    />,
  )
  return onSubmit
}

/** The field's trigger: the button under its "Price currency" label. */
const currencyTrigger = () => screen.getByText('Price currency').parentElement!.querySelector('button')!
/** The open menu, portalled to the end of <body>. */
const menu = () => document.body.lastElementChild as HTMLElement

function openMenu() {
  currencyTrigger().focus()
  fireEvent.click(currencyTrigger())
  return menu()
}

async function submit(onSubmit: ReturnType<typeof vi.fn>) {
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })) })
  await waitFor(() => expect(onSubmit).toHaveBeenCalled())
  return onSubmit.mock.calls[0][0] as HoldingFormValues
}

describe('layout', () => {
  it('pairs the fields in the approved order, with the date last', () => {
    renderForm()
    const labels = [...document.querySelectorAll('form label')].map((l) => l.textContent)
    expect(labels).toEqual([
      'Name', 'Ticker (optional)',
      'Category', 'Quantity',
      'Exchange (for price fetching)', 'Price currency',
      'Avg. Cost (PLN)', 'Current Price (PLN)',
      'First Purchase Date',
    ])
  })

  it('names each exchange as "Exchange (City)"', () => {
    renderForm({ exchange: '' })
    const exchange = screen.getByText('Exchange (for price fetching)').parentElement!.querySelector('button')!
    fireEvent.click(exchange)
    const names = within(menu()).getAllByRole('button').map((b) => b.textContent)
    expect(names).toEqual([
      'None', 'NYSE / NASDAQ (New York)', 'GPW (Warsaw)', 'LSE (London)', 'XETRA (Frankfurt)', 'Euronext (Amsterdam)', 'Other',
    ])
  })
})

describe('badge and menu, per case', () => {
  it('Default: follows the exchange', () => {
    renderForm()
    expect(currencyTrigger().textContent).toBe('USDDefault')
    const m = openMenu()
    expect(m.textContent).toContain('Default for London')
    expect(m.textContent).toContain('Follows the exchange.')
    expect(within(m).getAllByRole('button').map((b) => b.textContent)).toEqual(['USD', 'EUR', 'GBP', 'GBX (pence)', 'PLN'])
  })

  it('Default with no exchange: "Default (USD)"', () => {
    renderForm({ exchange: '' })
    expect(openMenu().textContent).toContain('Default (USD)')
  })

  it('Default follows an exchange picked in the form', () => {
    renderForm({ exchange: '' })
    const exchange = screen.getByText('Exchange (for price fetching)').parentElement!.querySelector('button')!
    fireEvent.click(exchange)
    fireEvent.click(within(menu()).getByRole('button', { name: 'XETRA (Frankfurt)' }))
    expect(currencyTrigger().textContent).toBe('EURDefault')
    expect(openMenu().textContent).toContain('Default for Frankfurt')
  })

  it.each([
    ['xtb', 'XTB', 'From your XTB statement'],
    ['emakler', 'eMakler', 'From your eMakler file'],
    ['yahoo', 'Yahoo', 'From price data'],
  ] as const)('%s: learned, and can be overridden', (source, badge, title) => {
    renderForm({ learned: { currency: 'GBX', source } })
    expect(currencyTrigger().textContent).toBe(`GBX (pence)${badge}`)
    const m = openMenu()
    expect(m.textContent).toContain(title)
    expect(m.textContent).toContain('Pick another to override it.')
    expect(within(m).queryByRole('button', { name: /^Use / })).toBeNull()
  })

  it('Auto: a currency saved before its source was recorded', () => {
    renderForm({ learned: { currency: 'GBP' } })
    expect(currencyTrigger().textContent).toBe('GBPAuto')
    const m = openMenu()
    expect(m.textContent).toContain('Found automatically')
    expect(m.textContent).toContain('Pick another to override it.')
  })

  it('You, over a learned currency: names it and offers it back', () => {
    renderForm({ chosen: 'GBP', learned: { currency: 'GBX', source: 'xtb' } })
    expect(currencyTrigger().textContent).toBe('GBPYou')
    const m = openMenu()
    expect(m.textContent).toContain('Chosen by you')
    expect(m.textContent).toContain('XTB statement says GBX (pence).')
    expect(within(m).getByRole('button', { name: 'Use GBX (pence) from XTB' })).toBeTruthy()
  })

  it('You, with nothing learned: names the market default and offers it back', () => {
    renderForm({ chosen: 'GBX' })
    expect(currencyTrigger().textContent).toBe('GBX (pence)You')
    const m = openMenu()
    expect(m.textContent).toContain('Default for London is USD.')
    expect(within(m).getByRole('button', { name: 'Use USD, the London default' })).toBeTruthy()
  })
})

describe('picking and resetting', () => {
  it('picking a currency makes it a hand choice, saved with the holding', async () => {
    const onSubmit = renderForm({ learned: { currency: 'GBX', source: 'yahoo' } })
    fireEvent.click(within(openMenu()).getByRole('button', { name: 'GBP' }))
    expect(currencyTrigger().textContent).toBe('GBPYou')
    expect((await submit(onSubmit)).chosenCurrency).toBe('GBP')
  })

  it('picking the currency that already applies keeps it learned', async () => {
    const onSubmit = renderForm({ learned: { currency: 'GBX', source: 'yahoo' } })
    fireEvent.click(within(openMenu()).getByRole('button', { name: 'GBX (pence)' }))
    expect(currencyTrigger().textContent).toBe('GBX (pence)Yahoo')
    expect((await submit(onSubmit)).chosenCurrency).toBe('')
  })

  it('Reset drops the hand choice and restores the learned currency', async () => {
    const onSubmit = renderForm({ chosen: 'GBP', learned: { currency: 'GBX', source: 'xtb' } })
    fireEvent.click(within(openMenu()).getByRole('button', { name: 'Use GBX (pence) from XTB' }))
    expect(currencyTrigger().textContent).toBe('GBX (pence)XTB')
    expect(screen.queryByText('Chosen by you')).toBeNull()
    expect((await submit(onSubmit)).chosenCurrency).toBe('')
  })
})

describe('keyboard', () => {
  it('Escape closes the menu and returns focus to the field', () => {
    renderForm({ chosen: 'GBP', learned: { currency: 'GBX', source: 'xtb' } })
    const m = openMenu()
    within(m).getByRole('button', { name: 'Use GBX (pence) from XTB' }).focus()
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    expect(screen.queryByText('Chosen by you')).toBeNull()
    expect(document.activeElement).toBe(currencyTrigger())
  })

  it('Tab wraps inside the open menu, from the last currency to the reset', () => {
    renderForm({ chosen: 'GBP', learned: { currency: 'GBX', source: 'xtb' } })
    const m = openMenu()
    const last = within(m).getByRole('button', { name: 'PLN' })
    last.focus()
    expect(fireEvent.keyDown(last, { key: 'Tab' })).toBe(false)
    expect(document.activeElement).toBe(within(m).getByRole('button', { name: 'Use GBX (pence) from XTB' }))
  })
})
