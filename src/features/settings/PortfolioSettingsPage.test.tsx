// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { PortfolioSettingsPage } from '@/features/settings/PortfolioSettingsPage'
import { SettingsProvider } from '@/context/SettingsContext'
import { KEYS } from '@/storage/portfolioStore'
import { DEFAULT_ALLOCATION_GROUPS, type AllocationGroup } from '@/types'

// Settings → Portfolio: each allocation group's target and the rebalancing
// alert threshold (#167). Made-up settings only.

/** Made-up targets adding up to 95%, so every group has some room left. */
const GROUPS: AllocationGroup[] = [
  { id: 'bonds',  name: 'Bonds',  categories: ['bond'],         target: 30 },
  { id: 'equity', name: 'Equity', categories: ['stock', 'etf'], target: 50 },
  { id: 'cash',   name: 'Cash',   categories: ['cash'],         target: 10 },
  { id: 'crypto', name: 'Crypto', categories: ['crypto'],       target: 5  },
]

function seed(groups: AllocationGroup[] = GROUPS, rebalancingThreshold = 10) {
  localStorage.setItem(KEYS.SETTINGS, JSON.stringify({ allocationGroups: groups, rebalancingThreshold }))
}

/** The settings as saved. */
const saved = () => JSON.parse(localStorage.getItem(KEYS.SETTINGS)!) as { allocationGroups: AllocationGroup[]; rebalancingThreshold: number }
const savedTargets = () => Object.fromEntries(saved().allocationGroups.map((g) => [g.name, g.target]))

const renderPage = () => render(<SettingsProvider><PortfolioSettingsPage /></SettingsProvider>)

/** A group's row, found by its place in the list. */
function row(name: string): HTMLElement {
  const rows = Array.from(screen.getByText('Allocation Groups').nextElementSibling!.children) as HTMLElement[]
  const found = rows.find((r) => r.textContent!.startsWith(name))
  if (!found) throw new Error(`No row for ${name}`)
  return found
}

/** The target shown in a group's row: the number you drag or click. */
const target = (name: string) => within(row(name)).getByText(/^\d+$/)
const shown = () => Object.fromEntries(GROUPS.map((g) => [g.name, Number(target(g.name).textContent)]))

/** Press on a target, move the mouse `dx` pixels in steps, and let go. */
function drag(name: string, dx: number) {
  const el = target(name)
  fireEvent.mouseDown(el, { clientX: 100 })
  for (const step of [Math.sign(dx) * 2, dx / 2, dx]) fireEvent.mouseMove(document, { clientX: 100 + step })
  fireEvent.mouseUp(document, { clientX: 100 + dx })
}

/** Click a target without moving, which switches it to a typing field. */
function clickToType(name: string): HTMLInputElement {
  const el = target(name)
  fireEvent.mouseDown(el, { clientX: 100 })
  fireEvent.mouseUp(document, { clientX: 100 })
  return within(row(name)).getByRole('spinbutton') as HTMLInputElement
}

beforeEach(() => localStorage.clear())
afterEach(cleanup)

describe('PortfolioSettingsPage — old numbers', () => {
  it('shows targets changed in another tab while the page is open', () => {
    seed()
    renderPage()
    expect(shown()).toEqual({ Bonds: 30, Equity: 50, Cash: 10, Crypto: 5 })

    const changed = GROUPS.map((g) => (g.id === 'bonds' ? { ...g, target: 20 } : g))
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', {
        key: KEYS.SETTINGS,
        newValue: JSON.stringify({ allocationGroups: changed, rebalancingThreshold: 10 }),
      }))
    })
    expect(shown()).toEqual({ Bonds: 20, Equity: 50, Cash: 10, Crypto: 5 })
  })
})

describe('PortfolioSettingsPage — allocation groups', () => {
  it('lists each group with its categories and target', () => {
    seed()
    renderPage()
    expect(shown()).toEqual({ Bonds: 30, Equity: 50, Cash: 10, Crypto: 5 })
    expect(within(row('Equity')).getByText('Stock')).toBeTruthy()
    expect(within(row('Equity')).getByText('ETF')).toBeTruthy()
  })

  it('changes a target by 1 for every 4 pixels dragged, and saves it on release', () => {
    seed()
    renderPage()

    const el = target('Bonds')
    fireEvent.mouseDown(el, { clientX: 100 })
    expect(document.body.style.cursor).toBe('ew-resize')
    fireEvent.mouseMove(document, { clientX: 112 })
    // Shown while dragging, saved only when let go.
    expect(shown().Bonds).toBe(33)
    expect(savedTargets().Bonds).toBe(30)

    fireEvent.mouseUp(document, { clientX: 112 })
    expect(savedTargets()).toEqual({ Bonds: 33, Equity: 50, Cash: 10, Crypto: 5 })
    expect(document.body.style.cursor).toBe('')
  })

  it('ignores a wobble of under 4 pixels, then counts the whole move', () => {
    seed()
    renderPage()
    const el = target('Bonds')
    fireEvent.mouseDown(el, { clientX: 100 })
    fireEvent.mouseMove(document, { clientX: 103 })
    expect(shown().Bonds).toBe(30)
    fireEvent.mouseMove(document, { clientX: 92 })
    fireEvent.mouseUp(document, { clientX: 92 })
    expect(savedTargets().Bonds).toBe(28)
  })

  it('stops a drag at the room the other groups leave, keeping the total at 100%', () => {
    seed()
    renderPage()
    // The others take 65%, so Bonds can go up to 35.
    drag('Bonds', 400)
    expect(savedTargets()).toEqual({ Bonds: 35, Equity: 50, Cash: 10, Crypto: 5 })

    // Bonds now takes that room, so Equity can't grow at all.
    drag('Equity', 400)
    expect(savedTargets().Equity).toBe(50)
  })

  it('gives a group more room when another one goes down', () => {
    seed()
    renderPage()
    drag('Cash', -40)
    expect(savedTargets().Cash).toBe(0)
    drag('Equity', 400)
    expect(savedTargets()).toEqual({ Bonds: 30, Equity: 65, Cash: 0, Crypto: 5 })
  })

  it('stops a drag at 0', () => {
    seed()
    renderPage()
    drag('Crypto', -400)
    expect(savedTargets().Crypto).toBe(0)
    expect(shown().Crypto).toBe(0)
  })
})

describe('PortfolioSettingsPage — typing a target', () => {
  it('switches to a named typing field on a plain click, without saving anything', () => {
    seed()
    renderPage()
    const before = localStorage.getItem(KEYS.SETTINGS)
    const input = clickToType('Bonds')

    expect(screen.getByRole('spinbutton', { name: 'Bonds target (%)' })).toBe(input)
    expect(input.value).toBe('30')
    expect(document.activeElement).toBe(input)
    expect(localStorage.getItem(KEYS.SETTINGS)).toBe(before)
  })

  it('saves a typed target when the field loses focus', () => {
    seed()
    renderPage()
    const input = clickToType('Bonds')
    fireEvent.change(input, { target: { value: '25' } })
    fireEvent.blur(input)

    expect(savedTargets().Bonds).toBe(25)
    expect(screen.queryByRole('spinbutton')).toBeNull()
    expect(shown().Bonds).toBe(25)
  })

  it('saves on Enter', () => {
    seed()
    renderPage()
    const input = clickToType('Cash')
    fireEvent.change(input, { target: { value: '12' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    expect(savedTargets().Cash).toBe(12)
    expect(screen.queryByRole('spinbutton')).toBeNull()
  })

  it('pulls a number above the limit back to it, and below 0 up to 0', () => {
    seed()
    renderPage()
    let input = clickToType('Bonds')
    fireEvent.change(input, { target: { value: '99' } })
    fireEvent.blur(input)
    expect(savedTargets().Bonds).toBe(35)

    input = clickToType('Crypto')
    fireEvent.change(input, { target: { value: '-3' } })
    fireEvent.blur(input)
    expect(savedTargets().Crypto).toBe(0)
  })

  it('saves an empty field as 0', () => {
    seed()
    renderPage()
    const input = clickToType('Equity')
    fireEvent.change(input, { target: { value: '' } })
    fireEvent.blur(input)
    expect(savedTargets().Equity).toBe(0)
    expect(shown().Equity).toBe(0)
  })
})

describe('PortfolioSettingsPage — rebalancing threshold', () => {
  const options = () => within(screen.getByRole('group', { name: 'Alert threshold (%)' })).getAllByRole('button')
  const pressed = () => options().filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.textContent)

  it('offers five thresholds and marks the saved one as chosen', () => {
    seed(GROUPS, 10)
    renderPage()
    expect(options().map((b) => b.textContent)).toEqual(['2,5', '5,0', '7,5', '10', '15'])
    expect(pressed()).toEqual(['10'])
  })

  it('saves the threshold picked and marks it as chosen', () => {
    seed(GROUPS, 10)
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: '2,5' }))
    expect(saved().rebalancingThreshold).toBe(2.5)
    expect(pressed()).toEqual(['2,5'])
  })
})

describe('PortfolioSettingsPage — Reset defaults', () => {
  it('puts back the default groups and the 5% threshold', () => {
    seed(GROUPS, 15)
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Reset defaults' }))

    expect(saved().allocationGroups).toEqual(DEFAULT_ALLOCATION_GROUPS)
    expect(saved().rebalancingThreshold).toBe(5)
    expect(shown()).toEqual({ Bonds: 50, Equity: 40, Cash: 5, Crypto: 5 })
    expect(screen.getByRole('button', { name: '5,0' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('shows the defaults when nothing has been saved yet', () => {
    renderPage()
    expect(shown()).toEqual({ Bonds: 50, Equity: 40, Cash: 5, Crypto: 5 })
    expect(screen.getByRole('button', { name: '5,0' }).getAttribute('aria-pressed')).toBe('true')
  })
})
