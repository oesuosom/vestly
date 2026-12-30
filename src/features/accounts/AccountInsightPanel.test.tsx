// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AccountInsightPanel, type AiAvailability } from './AccountInsightPanel'

afterEach(cleanup)

function renderPanel(props: Partial<Parameters<typeof AccountInsightPanel>[0]> & { availability: AiAvailability }) {
  const onOpenSettings = vi.fn()
  const onRetry = vi.fn()
  render(
    <AccountInsightPanel
      isEmpty={false}
      summary={null}
      isLoading={false}
      error={null}
      onOpenSettings={onOpenSettings}
      onRetry={onRetry}
      {...props}
    />,
  )
  return { onOpenSettings, onRetry }
}

describe('AccountInsightPanel', () => {
  it('AI off: says so, says nothing is sent, and links to AI settings', () => {
    const { onOpenSettings } = renderPanel({ availability: 'off', summary: 'An older insight.' })
    expect(screen.getByText('AI insights are off')).toBeTruthy()
    expect(screen.getByText(/While it’s off, nothing about your portfolio is sent to Anthropic\./)).toBeTruthy()
    // An insight from before AI was switched off isn't shown.
    expect(screen.queryByText('An older insight.')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Open AI settings' }))
    expect(onOpenSettings).toHaveBeenCalledOnce()
  })

  it('AI on without a key: asks for one', () => {
    const { onOpenSettings } = renderPanel({ availability: 'no-key' })
    expect(screen.getByText('Add an API key to get insights')).toBeTruthy()
    expect(screen.getByText(/The key stays in this browser and is only sent to Anthropic\./)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Add API key' }))
    expect(onOpenSettings).toHaveBeenCalledOnce()
  })

  it('nothing in the account: says when an insight will appear, instead of text about what was there', () => {
    renderPanel({ availability: 'on', isEmpty: true, summary: 'An older insight.' })
    expect(screen.getByText('No insights yet')).toBeTruthy()
    expect(screen.getByText('A short summary will appear here once this account has holdings or cash.')).toBeTruthy()
    expect(screen.queryByText('An older insight.')).toBeNull()
  })

  it('nothing in the account and AI off: AI off comes first', () => {
    renderPanel({ availability: 'off', isEmpty: true })
    expect(screen.getByText('AI insights are off')).toBeTruthy()
    expect(screen.queryByText('No insights yet')).toBeNull()
  })

  it('loading: four sweeping skeleton bars, no caption (#113)', () => {
    renderPanel({ availability: 'on', isLoading: true })
    const skeleton = screen.getByRole('status', { name: 'Generating insight' })
    expect(skeleton.children).toHaveLength(4)
    expect(skeleton.textContent).toBe('')
    const bars = skeleton.querySelectorAll('.insight-bar')
    expect(bars).toHaveLength(4)
    // Shown in both themes: muted is the card's own colour in dark mode.
    bars.forEach((bar) => expect(bar.className).toContain('bg-borderLight'))
    expect([...bars].map((bar) => bar.className.match(/\[--insight-bar-index:(\d)\]/)?.[1])).toEqual(['0', '1', '2', '3'])
  })

  it('error: the reason, then Open AI settings and an icon-only Try again', () => {
    const reason = 'Anthropic answered: invalid API key (401). Check the key in Settings → AI Providers, then try again.'
    const { onOpenSettings, onRetry } = renderPanel({ availability: 'on', error: reason })
    expect(screen.getByText('Couldn’t generate an insight')).toBeTruthy()
    expect(screen.getByText(reason)).toBeTruthy()
    const buttons = screen.getAllByRole('button')
    expect(buttons.map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual(['Open AI settings', 'Try again'])
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    fireEvent.click(screen.getByRole('button', { name: 'Open AI settings' }))
    expect(onRetry).toHaveBeenCalledOnce()
    expect(onOpenSettings).toHaveBeenCalledOnce()
  })

  it('ready: the insight text', () => {
    renderPanel({ availability: 'on', summary: 'Your account is up {+5%} led by [EXMP].' })
    expect(screen.getByText('5%').className).toContain('text-positive')
    expect(screen.getByText('EXMP')).toBeTruthy()
  })

  it('keeps an older insight when a refresh fails, with a could-not-refresh line', () => {
    renderPanel({ availability: 'on', summary: 'An older insight.', error: 'Anthropic answered: too many requests (429).' })
    expect(screen.getByText('An older insight.')).toBeTruthy()
    expect(screen.getByText(/Could not refresh — Anthropic answered: too many requests/)).toBeTruthy()
  })

  it('a new insight over an older one: a status line, and the old text faded (#113)', () => {
    renderPanel({ availability: 'on', summary: 'An older insight.', isLoading: true })
    expect(screen.getByRole('status').textContent).toBe('Generating a new insight…')
    expect(screen.getByText('An older insight.').closest('.opacity-50')).not.toBeNull()
    expect(screen.queryByRole('status', { name: 'Generating insight' })).toBeNull()
  })

  it('nothing moves once the text arrives (#113)', () => {
    renderPanel({ availability: 'on', summary: 'A new insight.' })
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.getByText('A new insight.').closest('.opacity-50')).toBeNull()
  })
})
