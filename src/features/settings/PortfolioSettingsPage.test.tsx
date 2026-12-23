// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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
  const rows = Array.from(screen.getByText('Allocation Groups').parentElement!.nextElementSibling!.children) as HTMLElement[]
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
  return typingField()!
}

/** The open typing field, if any. */
const typingField = () => document.querySelector<HTMLInputElement>('input[type="number"]')

/** A target as the keyboard and screen readers find it: the number, or its typing field. */
const spin = (name: string) => screen.getByRole('spinbutton', { name: `${name} target (%)` })

beforeEach(() => localStorage.clear())
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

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
    expect(typingField()).toBeNull()
    expect(shown().Bonds).toBe(25)
  })

  it('saves on Enter', () => {
    seed()
    renderPage()
    const input = clickToType('Cash')
    fireEvent.change(input, { target: { value: '12' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    expect(savedTargets().Cash).toBe(12)
    expect(typingField()).toBeNull()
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

describe('PortfolioSettingsPage — targets with the keyboard (#219)', () => {
  it('names each target and gives its value and limits', () => {
    seed()
    renderPage()
    const bonds = spin('Bonds')
    expect(bonds.tabIndex).toBe(0)
    // The others take 65%, so Bonds can go up to 35.
    expect(['now', 'min', 'max'].map((v) => bonds.getAttribute(`aria-value${v}`))).toEqual(['30', '0', '35'])
  })

  it('changes a target by 1 with the arrow keys and saves it, without scrolling the page', () => {
    seed()
    renderPage()
    // false: the default was prevented.
    expect(fireEvent.keyDown(spin('Bonds'), { key: 'ArrowUp' })).toBe(false)
    fireEvent.keyDown(spin('Bonds'), { key: 'ArrowUp' })
    expect(savedTargets().Bonds).toBe(32)
    expect(fireEvent.keyDown(spin('Cash'), { key: 'ArrowDown' })).toBe(false)
    expect(savedTargets()).toEqual({ Bonds: 32, Equity: 50, Cash: 9, Crypto: 5 })
    expect(shown()).toEqual({ Bonds: 32, Equity: 50, Cash: 9, Crypto: 5 })
  })

  it('stops at the room the other groups leave, and at 0', () => {
    seed()
    renderPage()
    for (let i = 0; i < 8; i++) fireEvent.keyDown(spin('Bonds'), { key: 'ArrowUp' })
    for (let i = 0; i < 8; i++) fireEvent.keyDown(spin('Crypto'), { key: 'ArrowDown' })
    expect(savedTargets()).toEqual({ Bonds: 35, Equity: 50, Cash: 10, Crypto: 0 })
  })

  it('Enter opens the typing field with the number selected; Enter saves and returns focus', () => {
    seed()
    renderPage()
    const select = vi.spyOn(HTMLInputElement.prototype, 'select')
    spin('Bonds').focus()
    fireEvent.keyDown(spin('Bonds'), { key: 'Enter' })

    const input = typingField()!
    expect(document.activeElement).toBe(input)
    expect(select).toHaveBeenCalled()
    fireEvent.change(input, { target: { value: '25' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    expect(savedTargets().Bonds).toBe(25)
    expect(typingField()).toBeNull()
    expect(document.activeElement).toBe(spin('Bonds'))
  })

  it("doesn't take focus back when the field is left another way", () => {
    seed()
    renderPage()
    spin('Bonds').focus()
    fireEvent.keyDown(spin('Bonds'), { key: 'Enter' })
    act(() => spin('Cash').focus())
    expect(typingField()).toBeNull()
    expect(document.activeElement).toBe(spin('Cash'))
  })

  it('leaves other keys alone', () => {
    seed()
    renderPage()
    expect(fireEvent.keyDown(spin('Bonds'), { key: 'Tab' })).toBe(true)
    expect(savedTargets().Bonds).toBe(30)
    expect(typingField()).toBeNull()
  })
})

describe('PortfolioSettingsPage — targets under 100% (#224)', () => {
  const note = () => screen.queryByText(/not assigned/)?.textContent ?? null

  it('says how much is left to assign, and nothing at 100%', () => {
    seed()
    renderPage()
    expect(note()).toBe('5% not assigned')
    fireEvent.click(screen.getByRole('button', { name: 'Reset defaults' }))
    expect(note()).toBeNull()
  })

  it('shows nothing when saved targets add up to more than 100%', () => {
    seed(GROUPS.map((g) => (g.id === 'bonds' ? { ...g, target: 60 } : g)))
    renderPage()
    expect(note()).toBeNull()
  })

  it('follows a drag before it is saved', () => {
    seed()
    renderPage()
    fireEvent.mouseDown(target('Bonds'), { clientX: 100 })
    fireEvent.mouseMove(document, { clientX: 88 })
    expect(note()).toBe('8% not assigned')
    expect(savedTargets().Bonds).toBe(30)
    fireEvent.mouseMove(document, { clientX: 120 })
    expect(note()).toBeNull()
    fireEvent.mouseUp(document, { clientX: 120 })
    expect(note()).toBeNull()
  })

  it('follows typing, counting an empty field as the 0 it would save', () => {
    seed()
    renderPage()
    const input = clickToType('Cash')
    fireEvent.change(input, { target: { value: '8' } })
    expect(note()).toBe('7% not assigned')
    fireEvent.change(input, { target: { value: '' } })
    expect(note()).toBe('15% not assigned')
    fireEvent.blur(input)
    expect(savedTargets().Cash).toBe(0)
    expect(note()).toBe('15% not assigned')
  })

  it('follows the arrow keys', () => {
    seed()
    renderPage()
    fireEvent.keyDown(spin('Crypto'), { key: 'ArrowDown' })
    expect(note()).toBe('6% not assigned')
  })

  it("is plain text, so it isn't read out on every step", () => {
    seed()
    renderPage()
    expect(screen.getByText(/not assigned/).closest('[aria-live], [role="status"], [role="alert"]')).toBeNull()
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
