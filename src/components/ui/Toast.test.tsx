// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Toast } from '@/components/ui/Toast'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('Toast', () => {
  it('has a named Dismiss button that closes it', () => {
    vi.useFakeTimers()
    const onClose = vi.fn()
    render(<Toast isOpen message="Transaction deleted" onClose={onClose} />)
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    // The toast slides out before telling its parent it closed.
    act(() => { vi.runAllTimers() })
    expect(onClose).toHaveBeenCalled()
  })

  it('says its message through a status region that stays on the page, so screen readers read it', () => {
    const { rerender } = render(<Toast isOpen={false} message="Transaction deleted" onClose={() => {}} />)
    const status = screen.getByRole('status')
    expect(status.textContent).toBe('')

    rerender(<Toast isOpen message="Transaction deleted" onClose={() => {}} />)
    expect(screen.getByRole('status')).toBe(status)
    expect(status.textContent).toBe('Transaction deleted')

    // Empty again once closed, so the same message is read again next time.
    rerender(<Toast isOpen={false} message="Transaction deleted" onClose={() => {}} />)
    expect(status.textContent).toBe('')
  })
})
