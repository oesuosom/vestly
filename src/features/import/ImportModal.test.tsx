// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { UnifiedImportModalProps } from './UnifiedImportModal'
import { ImportModal } from './ImportModal'

// The real window is replaced by a stand-in that counts how often its module is
// loaded and shows the props it was given.
const importWindow = vi.hoisted(() => ({ loads: 0 }))
vi.mock('@/features/import/UnifiedImportModal', () => {
  importWindow.loads++
  return {
    UnifiedImportModal: ({ isOpen, preselectedAccountId }: UnifiedImportModalProps) => (
      <div data-testid="import-window" data-open={String(isOpen)}>
        {preselectedAccountId}
      </div>
    ),
  }
})

afterEach(cleanup)

const noop = () => {}

describe('ImportModal loads the import window when it first opens (#205)', () => {
  it('loads nothing while closed, then the window on opening, and keeps it for closing', async () => {
    const { rerender } = render(<ImportModal isOpen={false} onClose={noop} />)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(importWindow.loads).toBe(0)
    expect(screen.queryByTestId('import-window')).toBeNull()

    rerender(<ImportModal isOpen onClose={noop} preselectedAccountId="acc-1" />)
    const win = await screen.findByTestId('import-window')
    expect(win.dataset.open).toBe('true')
    expect(win.textContent).toBe('acc-1')
    expect(importWindow.loads).toBe(1)

    // Stays mounted after closing, so the window can animate out.
    rerender(<ImportModal isOpen={false} onClose={noop} />)
    expect(screen.getByTestId('import-window').dataset.open).toBe('false')
  })

  it('shows the window straight away when it starts open', async () => {
    render(<ImportModal isOpen onClose={noop} />)
    expect((await screen.findByTestId('import-window')).dataset.open).toBe('true')
  })
})
