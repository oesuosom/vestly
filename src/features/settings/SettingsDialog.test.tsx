// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SettingsDialog } from '@/features/settings/SettingsDialog'
import { saveAccounts, saveContributions, saveTransactions } from '@/storage/portfolioStore'
import { makeAccount, makeDeposit, TEST_NOW } from '@/test/builders'

vi.mock('@/context/SettingsContext', () => ({
  useSettings: () => ({
    userName: '',
    userAvatar: null,
    updateUserName: vi.fn(),
    updateUserAvatar: vi.fn(),
  }),
}))

afterEach(cleanup)

// `hidden: true` so the query doesn't depend on how testing-library treats inert.
const generalTab = () => screen.getByRole('button', { name: /General/, hidden: true })

describe('SettingsDialog', () => {
  it('takes its controls out of the tab order while closed', () => {
    render(<SettingsDialog isOpen={false} onClose={() => {}} />)
    expect(generalTab().closest('[inert]')).not.toBeNull()
  })

  it('leaves its controls reachable while open', () => {
    render(<SettingsDialog isOpen onClose={() => {}} />)
    expect(generalTab().closest('[inert]')).toBeNull()
  })

  it('becomes inert again after closing', () => {
    const { rerender } = render(<SettingsDialog isOpen onClose={() => {}} />)
    rerender(<SettingsDialog isOpen={false} onClose={() => {}} />)
    expect(generalTab().closest('[inert]')).not.toBeNull()
  })

  it('ignores Escape while closed', () => {
    const onClose = vi.fn()
    render(<SettingsDialog isOpen={false} onClose={onClose} />)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).not.toHaveBeenCalled()
  })

  it('closes on Escape while open', () => {
    const onClose = vi.fn()
    render(<SettingsDialog isOpen onClose={onClose} />)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})

describe('SettingsDialog focus', () => {
  function App({ isOpen }: { isOpen: boolean }) {
    return (
      <>
        <button>Open settings</button>
        <SettingsDialog isOpen={isOpen} onClose={() => {}} />
      </>
    )
  }

  const opener = () => screen.getByRole('button', { name: 'Open settings' })
  const dialog = () => screen.getByRole('dialog', { name: 'Settings' })
  /** Fires Tab on the focused element; returns whether the trap took over the key. */
  const tab = (shiftKey = false) =>
    !fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Tab', shiftKey })
  const tabbables = () =>
    [...dialog().querySelectorAll<HTMLElement>('button, input, [tabindex]')].filter(
      (e) => e.tabIndex >= 0 && !e.matches(':disabled'),
    )

  /** Renders closed with the opener focused, then opens — like clicking the sidebar button. */
  function open() {
    const utils = render(<App isOpen={false} />)
    opener().focus()
    utils.rerender(<App isOpen />)
    return utils
  }

  it('moves focus into the dialog when it opens', () => {
    open()
    expect(document.activeElement).toBe(dialog())
  })

  it('keeps Tab and Shift+Tab inside the dialog', () => {
    open()
    const items = tabbables()
    const first = items[0]
    const last = items[items.length - 1]

    // From the just-opened dialog, Shift+Tab goes to its last control, not the page behind.
    expect(tab(true)).toBe(true)
    expect(document.activeElement).toBe(last)

    expect(tab()).toBe(true)
    expect(document.activeElement).toBe(first)

    expect(tab(true)).toBe(true)
    expect(document.activeElement).toBe(last)
  })

  it('returns focus to whatever opened it on close', () => {
    const { rerender } = open()
    tab()
    rerender(<App isOpen={false} />)
    expect(document.activeElement).toBe(opener())
  })

  it('leaves focus alone when a click on the backdrop closed it', () => {
    const { rerender } = open()
    fireEvent.pointerDown(dialog().parentElement!)
    ;(document.activeElement as HTMLElement | null)?.blur()
    rerender(<App isOpen={false} />)
    expect(document.activeElement).toBe(document.body)
  })
})

describe('SettingsDialog — Account page', () => {
  it('names the icon-only photo buttons', () => {
    render(<SettingsDialog isOpen onClose={() => {}} />)
    expect(screen.getByRole('button', { name: 'Change photo' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Remove photo' })).toBeTruthy()
  })
})

describe('SettingsDialog — Contributions page', () => {
  it('shows the current amounts and limits each time the dialog opens', () => {
    const thisYear = `${new Date().getFullYear()}`
    const deposit = (amountPLN: number) => makeDeposit({ date: `${thisYear}-01-01`, amountPLN })
    const limit = (limitPLN: number) => saveContributions({ ike: [{ year: Number(thisYear), limit: limitPLN }], ikze: [], updatedAt: TEST_NOW })
    const limitField = () => screen.getByLabelText<HTMLInputElement>('IKE limit (PLN)').value
    localStorage.clear()
    saveAccounts([makeAccount({ type: 'ike' })])
    saveTransactions([deposit(5000)])
    limit(20_000)

    const { rerender } = render(<SettingsDialog isOpen page="contributions" onClose={() => {}} />)
    expect(screen.getByText('5 000 /')).toBeTruthy()
    expect(limitField()).toBe('20 000')

    rerender(<SettingsDialog isOpen={false} onClose={() => {}} />)
    saveTransactions([deposit(5000), deposit(7000)])
    limit(25_000)
    // Reopened on the last page viewed.
    rerender(<SettingsDialog isOpen onClose={() => {}} />)
    expect(screen.getByText('12 000 /')).toBeTruthy()
    expect(limitField()).toBe('25 000')
  })
})
