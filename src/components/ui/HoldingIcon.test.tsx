// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeHolding } from '@/test/builders'
import { HoldingIcon } from './HoldingIcon'

// web3icons is replaced by a stand-in that counts how often its module is loaded.
// Its module loads at most once per test file, so the test that expects it not to
// load has to run first.
const web3icons = vi.hoisted(() => ({ loads: 0 }))
vi.mock('@web3icons/react/dynamic', () => {
  web3icons.loads++
  return {
    TokenIcon: ({ symbol }: { symbol: string }) => <span data-testid="token-icon">{symbol}</span>,
  }
})

afterEach(cleanup)

const categoryCircle = (container: HTMLElement) => container.querySelector('[style*="background-color"]')

describe('HoldingIcon loads web3icons only for crypto (#205)', () => {
  it('draws stocks, ETFs, bonds and cash without loading web3icons', async () => {
    render(
      <>
        <HoldingIcon holding={makeHolding({ ticker: 'ZZZQ', category: 'stock' })} />
        <HoldingIcon holding={makeHolding({ ticker: 'ZZZE', category: 'etf' })} />
        <HoldingIcon holding={makeHolding({ category: 'bond' })} />
        <HoldingIcon holding={makeHolding({ category: 'cash' })} />
      </>,
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(web3icons.loads).toBe(0)
    expect(screen.queryByTestId('token-icon')).toBeNull()
  })

  it('shows the category circle while the coin icon loads, then the coin icon', async () => {
    const { container } = render(
      <HoldingIcon holding={makeHolding({ ticker: 'BTC', category: 'crypto' })} size={32} />,
    )
    expect(screen.queryByTestId('token-icon')).toBeNull()
    expect(categoryCircle(container)).not.toBeNull()

    expect((await screen.findByTestId('token-icon')).textContent).toBe('BTC')
    expect(categoryCircle(container)).toBeNull()
    expect(web3icons.loads).toBe(1)
  })

  it('draws a crypto holding without a ticker as the category circle', () => {
    const { container } = render(<HoldingIcon holding={makeHolding({ category: 'crypto' })} />)
    expect(screen.queryByTestId('token-icon')).toBeNull()
    expect(categoryCircle(container)).not.toBeNull()
  })
})
