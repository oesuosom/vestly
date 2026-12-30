// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PortfolioInsightCard } from './PortfolioInsightCard'

afterEach(cleanup)

describe('PortfolioInsightCard', () => {
  it('has a named Regenerate insight button', () => {
    const onRegenerate = vi.fn()
    render(<PortfolioInsightCard isEmpty={false} onOpenSettings={() => {}} summary="A synthetic summary." isLoading={false} error={null} cachedAt={null} onRegenerate={onRegenerate} />)
    fireEvent.click(screen.getByRole('button', { name: 'Regenerate insight' }))
    expect(onRegenerate).toHaveBeenCalledTimes(1)
  })

  it('nothing in the portfolio: says when an insight will appear, with nothing to regenerate', () => {
    render(<PortfolioInsightCard isEmpty onOpenSettings={() => {}} summary="An older insight." isLoading={false} error={null} cachedAt="2026-12-10T09:00:00Z" onRegenerate={() => {}} />)
    expect(screen.getByText('A short summary will appear here once your portfolio has holdings or cash.')).toBeTruthy()
    expect(screen.queryByText('An older insight.')).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('error: the reason and one way to try again', () => {
    const onRegenerate = vi.fn()
    const onOpenSettings = vi.fn()
    render(<PortfolioInsightCard isEmpty={false} onOpenSettings={onOpenSettings} summary={null} isLoading={false} error="Anthropic answered: too many requests (429)." cachedAt={null} onRegenerate={onRegenerate} />)
    expect(screen.getByText('Anthropic answered: too many requests (429).')).toBeTruthy()
    expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual(['Open AI settings', 'Try again'])
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    fireEvent.click(screen.getByRole('button', { name: 'Open AI settings' }))
    expect(onRegenerate).toHaveBeenCalledOnce()
    expect(onOpenSettings).toHaveBeenCalledOnce()
  })

  it('generating: the same sweeping bars as the account page, three of them, instead of a spinner (#113)', () => {
    render(<PortfolioInsightCard isEmpty={false} onOpenSettings={() => {}} summary={null} isLoading error={null} cachedAt={null} onRegenerate={() => {}} />)
    const skeleton = screen.getByRole('status', { name: 'Generating insight' })
    expect(skeleton.querySelectorAll('.insight-bar')).toHaveLength(3)
    expect(skeleton.textContent).toBe('')
  })

  it('a new insight over an older one: a status line, and the old text faded (#113)', () => {
    render(<PortfolioInsightCard isEmpty={false} onOpenSettings={() => {}} summary="An older insight." isLoading error={null} cachedAt="2026-12-10T09:00:00Z" onRegenerate={() => {}} />)
    expect(screen.getByRole('status').textContent).toBe('Generating a new insight…')
    expect(screen.getByText('An older insight.').closest('.opacity-50')).not.toBeNull()
    expect(screen.queryByText(/^Generated /)).toBeNull()
  })

  it('nothing moves once the text arrives (#113)', () => {
    render(<PortfolioInsightCard isEmpty={false} onOpenSettings={() => {}} summary="A new insight." isLoading={false} error={null} cachedAt="2026-12-10T09:00:00Z" onRegenerate={() => {}} />)
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.getByText('A new insight.').closest('.opacity-50')).toBeNull()
  })
})
