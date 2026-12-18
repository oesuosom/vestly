// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useOpenSettings } from '@/features/settings/openSettings'

// Issue #201: App kept the Settings dialog's open state, so opening or closing
// Settings redrew App and, with it, every page and everything reading the
// portfolio or settings. The pages and the dialog are stand-ins here; the
// providers, Layout and Sidebar are real.

const renders = vi.hoisted(() => ({ overview: 0 }))

vi.mock('@/pages/Overview', () => ({
  Overview: function Overview() {
    renders.overview++
    const openSettings = useOpenSettings()
    return <button type="button" onClick={() => openSettings('market-data')}>Open Market Data</button>
  },
}))
vi.mock('@/pages/Portfolio', () => ({ Portfolio: () => null }))
vi.mock('@/pages/Activity', () => ({ Activity: () => null }))
vi.mock('@/pages/AccountDetail', () => ({ AccountDetail: () => null }))
vi.mock('@/dev/DevShowcase', () => ({ DevShowcase: () => null }))
vi.mock('@/features/settings/SettingsDialog', () => ({
  SettingsDialog: ({ isOpen, page, onClose }: { isOpen: boolean; page?: string; onClose: () => void }) =>
    isOpen ? (
      <div role="dialog" aria-label="Settings">
        <p>Page: {page ?? 'default'}</p>
        <button type="button" onClick={onClose}>Close Settings</button>
      </div>
    ) : null,
}))
// Keeps the test off the network and off price-history work.
vi.mock('@/hooks/useSplitLookups', () => ({ useSplitLookups: () => {} }))

const { default: App } = await import('@/app/App')

beforeEach(() => {
  localStorage.clear()
  renders.overview = 0
  window.history.pushState({}, '', '/')
})
afterEach(cleanup)

async function renderApp() {
  render(<App />)
  await screen.findByRole('button', { name: 'Open Market Data' })
}

it('opens and closes Settings from the sidebar without redrawing the page', async () => {
  await renderApp()
  const before = renders.overview

  await act(async () => fireEvent.click(screen.getByRole('button', { name: /Settings/ })))
  expect(screen.getByRole('dialog', { name: 'Settings' })).toBeTruthy()
  expect(screen.getByText('Page: default')).toBeTruthy()

  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Close Settings' })))
  expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull()

  expect(renders.overview).toBe(before)
})

it('opens Settings on a page asked for by the page behind, without redrawing it', async () => {
  await renderApp()
  const before = renders.overview

  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Open Market Data' })))
  expect(screen.getByText('Page: market-data')).toBeTruthy()

  expect(renders.overview).toBe(before)
})
