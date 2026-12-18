// @vitest-environment jsdom
import { useCallback, useRef, useState } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DatePickerInput, type DateRange } from '@/components/ui/DatePickerInput'
import { Dropdown, DropdownItem, DropdownMenu, DropdownPopover } from '@/components/ui/Dropdown'
import { Modal } from '@/components/ui/Modal'

afterEach(cleanup)

const OPTIONS = [
  { value: 'stock', label: 'Stock' },
  { value: 'etf', label: 'ETF' },
]

function HoldingModal({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState('')
  const [category, setCategory] = useState('stock')
  const [range, setRange] = useState<DateRange>()
  return (
    <Modal isOpen onClose={onClose} title="Add Holding">
      <input aria-label="Name" value={name} onChange={(e) => setName(e.target.value)} />
      <Dropdown options={OPTIONS} value={category} onChange={setCategory} />
      <DatePickerInput value={range} onChange={setRange} placeholder="Pick dates" />
    </Modal>
  )
}

/**
 * Modal's Escape handling turns on with its enter transition, two frames after
 * mount. `data-open` reaches the DOM at commit, but the Escape layer registers
 * in a passive effect React may run a tick later — and `waitFor` re-checks on
 * DOM mutation, so it can resolve in between. The empty `act` flushes it.
 */
async function waitForModalOpen(count = 1) {
  await waitFor(() => expect(document.querySelectorAll('[data-open="true"]')).toHaveLength(count))
  await act(async () => {})
}

function pressEscape() {
  fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
}

function openPopover(trigger: HTMLElement) {
  trigger.focus()
  fireEvent.click(trigger)
}

describe('Modal — Escape with nested overlays', () => {
  it('closes a single modal on Escape', async () => {
    const onClose = vi.fn()
    render(<Modal isOpen onClose={onClose} title="Solo"><p>Body</p></Modal>)
    await waitForModalOpen()
    pressEscape()
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('closes only the dropdown first, then the modal', async () => {
    const onClose = vi.fn()
    render(<HoldingModal onClose={onClose} />)
    await waitForModalOpen()

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Typed value' } })
    const trigger = screen.getByRole('button', { name: 'Stock' })
    openPopover(trigger)
    expect(screen.getByRole('button', { name: 'ETF' })).toBeTruthy()

    pressEscape()
    expect(screen.queryByRole('button', { name: 'ETF' })).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(trigger)
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Typed value')

    pressEscape()
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('closes only the date picker first, then the modal', async () => {
    const onClose = vi.fn()
    render(<HoldingModal onClose={onClose} />)
    await waitForModalOpen()

    const trigger = screen.getByRole('button', { name: /Pick dates/ })
    openPopover(trigger)
    expect(trigger.getAttribute('aria-expanded')).toBe('true')

    pressEscape()
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(onClose).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(trigger)

    pressEscape()
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('closes a modal stacked on another one without closing the one below', async () => {
    const closeOuter = vi.fn()
    const closeInner = vi.fn()
    const { rerender } = render(
      <Modal isOpen onClose={closeOuter} title="Outer"><p>Outer</p></Modal>,
    )
    await waitForModalOpen()
    rerender(
      <>
        <Modal isOpen onClose={closeOuter} title="Outer"><p>Outer</p></Modal>
        <Modal isOpen onClose={closeInner} title="Inner"><p>Inner</p></Modal>
      </>,
    )
    await waitForModalOpen(2)

    pressEscape()
    expect(closeInner).toHaveBeenCalledTimes(1)
    expect(closeOuter).not.toHaveBeenCalled()
  })
})

describe('Modal — close button', () => {
  it.each(['default', 'card'] as const)('is named Close and closes the %s modal', (variant) => {
    const onClose = vi.fn()
    render(<Modal isOpen onClose={onClose} title="Solo" variant={variant}><p>Body</p></Modal>)
    const close = screen.getByRole('button', { name: 'Close' })
    expect(close.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true')
    fireEvent.click(close)
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})

/** Fires Tab on the focused element; returns whether a focus trap took over the key. */
function tab(shift = false) {
  return !fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Tab', shiftKey: shift })
}

/** A page button that opens a modal, which can open a confirm dialog on top. */
function Page({ autoFocusField = false }: { autoFocusField?: boolean }) {
  const [open, setOpen] = useState(false)
  const [confirm, setConfirm] = useState(false)
  return (
    <>
      <button onClick={() => setOpen(true)}>Open</button>
      <button>Behind</button>
      <Modal isOpen={open} onClose={() => setOpen(false)} title="Edit Holding" variant="card">
        <input aria-label="Amount" autoFocus={autoFocusField} />
        <button onClick={() => setConfirm(true)}>Delete</button>
        <button onClick={() => setOpen(false)}>Save</button>
      </Modal>
      <Modal isOpen={confirm} onClose={() => setConfirm(false)} title="Delete holding?">
        <button onClick={() => setConfirm(false)}>Cancel</button>
        <button>Confirm</button>
      </Modal>
    </>
  )
}

function openWith(name: string) {
  const button = screen.getByRole('button', { name })
  button.focus()
  fireEvent.click(button)
  return button
}

describe('Modal — announced as a dialog, keeping keyboard focus (#207)', () => {
  it('is a modal dialog named by its title, in both variants', () => {
    render(
      <>
        <Modal isOpen onClose={() => {}} title="Plain"><p>Body</p></Modal>
        <Modal isOpen onClose={() => {}} title="Card" variant="card"><p>Body</p></Modal>
      </>,
    )
    for (const name of ['Plain', 'Card']) {
      expect(screen.getByRole('dialog', { name }).getAttribute('aria-modal')).toBe('true')
    }
  })

  it('is still named without a header', () => {
    render(<Modal isOpen onClose={() => {}} title="Import complete" variant="card" hideHeader><p>Done</p></Modal>)
    expect(screen.getAllByRole('dialog', { name: 'Import complete' })).toHaveLength(1)
  })

  it('moves focus into the dialog on open and keeps Tab inside it', () => {
    render(<Page />)
    openWith('Open')
    const dialog = screen.getByRole('dialog', { name: 'Edit Holding' })
    expect(document.activeElement).toBe(dialog)

    // From the dialog itself, Tab goes to its first control (the Close button)…
    expect(tab()).toBe(true)
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close' }))
    // …Shift+Tab from there wraps to its last, never to the page behind.
    expect(tab(true)).toBe(true)
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Save' }))
    expect(tab()).toBe(true)
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close' }))
  })

  it('gives focus back to what opened it on close', () => {
    render(<Page />)
    const opener = openWith('Open')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(document.activeElement).toBe(opener)
  })

  it('gives focus back after Escape and after a click on the backdrop too', async () => {
    render(<Page />)
    const opener = openWith('Open')
    await waitForModalOpen()
    pressEscape()
    expect(document.activeElement).toBe(opener)

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    openWith('Open')
    const backdrop = screen.getByRole('dialog').parentElement!
    fireEvent.pointerDown(backdrop)
    fireEvent.click(backdrop)
    expect(document.activeElement).toBe(opener)
  })

  it('leaves focus on a field that asked for it, and still gives it back on close', () => {
    render(<Page autoFocusField />)
    const opener = openWith('Open')
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Amount' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(document.activeElement).toBe(opener)
  })

  it('lets a dialog opened from another keep focus, then hands it back', () => {
    render(<Page />)
    openWith('Open')
    const del = openWith('Delete')
    expect(document.activeElement).toBe(screen.getByRole('dialog', { name: 'Delete holding?' }))

    // Tab stays in the confirm dialog: its Close, Cancel and Confirm.
    const confirm = screen.getByRole('button', { name: 'Confirm' })
    confirm.focus()
    expect(tab()).toBe(true)
    expect(screen.getByRole('dialog', { name: 'Delete holding?' }).contains(document.activeElement)).toBe(true)

    // Closing it puts focus back on Delete, and the first dialog traps again.
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(document.activeElement).toBe(del)
    const edit = within(screen.getByRole('dialog', { name: 'Edit Holding' }))
    edit.getByRole('button', { name: 'Save' }).focus()
    expect(tab()).toBe(true)
    expect(document.activeElement).toBe(edit.getByRole('button', { name: 'Close' }))
  })

  it('gives focus back to a menu’s button when it was opened from an item in that menu', () => {
    function ActionsMenu() {
      const [menu, setMenu] = useState(false)
      const [edit, setEdit] = useState(false)
      const buttonRef = useRef<HTMLButtonElement>(null)
      const close = useCallback(() => setMenu(false), [])
      return (
        <>
          <button ref={buttonRef} aria-label="Actions" onClick={() => setMenu((v) => !v)} />
          <DropdownPopover open={menu} onClose={close} anchorRef={buttonRef}>
            <DropdownMenu>
              <DropdownItem type="default" icon={<span />} label="Edit" onClick={() => { setMenu(false); setEdit(true) }} />
            </DropdownMenu>
          </DropdownPopover>
          <Modal isOpen={edit} onClose={() => setEdit(false)} title="Edit Holding">
            <button onClick={() => setEdit(false)}>Save</button>
          </Modal>
        </>
      )
    }
    render(<ActionsMenu />)
    const actions = openWith('Actions')
    // The item is gone once the menu closes, so focus can't go back to it.
    openWith('Edit')
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(document.activeElement).toBe(actions)
  })
})
