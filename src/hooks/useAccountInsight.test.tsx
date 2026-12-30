// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Holding, type Transaction } from '@/types'
import type { AccountInsightInput } from '@/services/claude'
import type { ContributionStatus } from '@/domain/contributions'
import { INSIGHT_SETTLE_MS } from '@/hooks/insightNumbers'
import { useAccountInsight } from '@/hooks/useAccountInsight'
import { makeAccount, makeHolding, makeTransaction } from '@/test/builders'

const generateAccountInsight = vi.fn<(input: AccountInsightInput) => Promise<string>>()
vi.mock('@/services/claude', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/claude')>()),
  generateAccountInsight: (input: AccountInsightInput) => generateAccountInsight(input),
}))

const settings = { ...DEFAULT_SETTINGS, anthropicEnabled: true, claudeApiKey: 'test-key' }

type Page = {
  total: number
  cost?: number
  id?: string
  contribution?: ContributionStatus
  holdings?: Holding[]
  transactions?: Transaction[]
}

/** The account page at a made-up total, with 10 000 PLN paid in unless `cost` says otherwise. */
function open(initial: Page) {
  return renderHook(
    ({ total, cost = 10_000, id = 'a1', contribution, holdings = [], transactions = [] }: Page) =>
      useAccountInsight({
        account: makeAccount({ id, holdings }),
        transactions,
        costBasisPLN: cost,
        totalReturnPLN: total - cost,
        totalReturnPercent: ((total - cost) / cost) * 100,
        currentValuePLN: total,
        contribution,
        settings,
      }),
    { initialProps: initial },
  )
}

/** Let the settle wait and any resolved promises run. */
async function settle() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(INSIGHT_SETTLE_MS)
  })
}

/** Holds the next answer back until the returned function is called. */
function holdNextAnswer() {
  let finish: (text: string) => void = () => {}
  generateAccountInsight.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
  return (text: string) => act(async () => finish(text))
}

/** The total each request was asked about. */
const askedTotals = () => generateAccountInsight.mock.calls.map(([sent]) => sent.totalValuePLN)

beforeEach(() => {
  localStorage.clear()
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 8, 9, 0)) // a Tuesday
  generateAccountInsight.mockReset()
  generateAccountInsight.mockImplementation(async (sent) => `Insight for ${sent.totalValuePLN} PLN.`)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('useAccountInsight — the insight matches the page (#222)', () => {
  it('asks again when prices move while Claude writes, and never shows the first answer', async () => {
    const finish = holdNextAnswer()
    const { result, rerender } = open({ total: 10_000 })
    await settle()
    rerender({ total: 11_000 })
    await settle()
    expect(askedTotals()).toEqual([10_000])

    await finish('Insight for 10000 PLN.')
    expect(result.current.summary).toBeNull()
    expect(result.current.isLoading).toBe(true)
    await settle()

    expect(askedTotals()).toEqual([10_000, 11_000])
    expect(result.current.summary).toBe('Insight for 11000 PLN.')
    expect(result.current.isLoading).toBe(false)
  })

  it('shows the answer when the total moved less than 1% while Claude wrote', async () => {
    const finish = holdNextAnswer()
    const { result, rerender } = open({ total: 10_000 })
    await settle()
    rerender({ total: 10_050 })
    await finish('Insight for 10000 PLN.')
    await settle()

    expect(askedTotals()).toEqual([10_000])
    expect(result.current.summary).toBe('Insight for 10000 PLN.')
    expect(result.current.isLoading).toBe(false)
  })

  it('keeps the older insight on the card, loading, until the new one arrives', async () => {
    const { result, rerender } = open({ total: 10_000 })
    await settle()
    const finish = holdNextAnswer()
    rerender({ total: 11_000 })
    await settle()
    expect(result.current).toMatchObject({ summary: 'Insight for 10000 PLN.', isLoading: true })

    await finish('Insight for 11000 PLN.')
    expect(result.current).toMatchObject({ summary: 'Insight for 11000 PLN.', isLoading: false })
  })

  it("doesn't show one account's insight on another", async () => {
    const { result, rerender } = open({ total: 10_000, id: 'a1' })
    await settle()
    const finish = holdNextAnswer()
    rerender({ total: 10_000, id: 'a2' })
    expect(result.current).toMatchObject({ summary: null, isLoading: true })
    await settle()
    await finish('About a2.')
    expect(result.current.summary).toBe('About a2.')
  })

  it('stops loading when the account is emptied while Claude writes', async () => {
    const finish = holdNextAnswer()
    const { result, rerender } = open({ total: 10_000 })
    await settle()
    rerender({ total: 0 })
    await finish('Insight for 10000 PLN.')
    await settle()

    expect(askedTotals()).toEqual([10_000])
    expect(result.current).toMatchObject({ isEmpty: true, summary: null, isLoading: false })
  })
})

describe('useAccountInsight — when it asks again (#222)', () => {
  it('a move under 1% of the total asks nothing, nor does moving back; a bigger one asks', async () => {
    const { rerender } = open({ total: 10_000 })
    await settle()
    for (const total of [10_001, 10_090, 10_000]) {
      rerender({ total })
      await settle()
    }
    expect(askedTotals()).toEqual([10_000])

    rerender({ total: 10_200 })
    await settle()
    expect(askedTotals()).toEqual([10_000, 10_200])
  })

  it('asks again when the return changed but the total did not', async () => {
    const { rerender } = open({ total: 10_000 })
    await settle()
    rerender({ total: 10_000, cost: 9_000 })
    await settle()
    expect(generateAccountInsight.mock.calls.map(([sent]) => sent.totalReturnPLN)).toEqual([0, 1_000])
  })

  it('opening the account again asks nothing until the next week', async () => {
    open({ total: 10_000 }).unmount()
    const first = open({ total: 10_000 })
    await settle()
    first.unmount()

    vi.setSystemTime(new Date(2026, 11, 13, 20, 0)) // Sunday
    const sunday = open({ total: 10_000 })
    await settle()
    expect(askedTotals()).toEqual([10_000])
    expect(sunday.result.current).toMatchObject({ summary: 'Insight for 10000 PLN.', isLoading: false })
    sunday.unmount()

    vi.setSystemTime(new Date(2026, 11, 14, 9, 0)) // Monday
    open({ total: 10_000 })
    await settle()
    expect(askedTotals()).toEqual([10_000, 10_000])
  })

  it('a new IKE/IKZE limit or amount used asks again, once, after typing stops', async () => {
    const { rerender } = open({ total: 10_000, contribution: { limitPLN: 20_000, contributedPLN: 5_000 } })
    await settle()
    for (const limitPLN of [2, 25, 25_000]) {
      rerender({ total: 10_000, contribution: { limitPLN, contributedPLN: 5_000 } })
    }
    await settle()
    rerender({ total: 10_000, contribution: { limitPLN: 25_000, contributedPLN: 6_000 } })
    await settle()

    expect(generateAccountInsight.mock.calls.map(([sent]) => sent.contribution)).toEqual([
      { limitPLN: 20_000, contributedPLN: 5_000 },
      { limitPLN: 25_000, contributedPLN: 5_000 },
      { limitPLN: 25_000, contributedPLN: 6_000 },
    ])
  })

  it("a failed request isn't repeated on its own; Refresh asks again", async () => {
    generateAccountInsight.mockRejectedValueOnce(new Error('no connection'))
    const { result, rerender } = open({ total: 10_000 })
    await settle()
    expect(result.current.error).not.toBeNull()
    expect(result.current.isLoading).toBe(false)

    rerender({ total: 10_001 })
    await settle()
    expect(askedTotals()).toEqual([10_000])

    act(() => result.current.regenerate())
    await settle()
    expect(askedTotals()).toEqual([10_000, 10_001])
    expect(result.current).toMatchObject({ summary: 'Insight for 10001 PLN.', error: null, isLoading: false })
  })

  it('Refresh asks again over a saved answer, once', async () => {
    const { result } = open({ total: 10_000 })
    await settle()
    act(() => result.current.regenerate())
    expect(result.current.isLoading).toBe(true)
    await settle()
    await settle()
    expect(askedTotals()).toEqual([10_000, 10_000])
    expect(result.current.isLoading).toBe(false)
  })

  it('ignores an insight saved in the shape before #222', async () => {
    localStorage.setItem('ft_account_insight_a1', JSON.stringify({
      summary: 'Old.', cachedAt: new Date().toISOString(), inputHash: 'a1:2026-W50:10000',
    }))
    const { result } = open({ total: 10_000 })
    await settle()
    expect(askedTotals()).toEqual([10_000])
    expect(result.current.summary).toBe('Insight for 10000 PLN.')
  })
})

describe('useAccountInsight — what is sent', () => {
  it('counts dividends in each holding’s return, as the page does', async () => {
    open({
      total: 1_000,
      holdings: [makeHolding({ id: 'h1', quantity: 10, purchasePrice: 100, currentPrice: 90 })],
      transactions: [makeTransaction({ type: 'dividend', relatedHoldingId: 'h1', amountPLN: 300 })],
    })
    await settle()
    expect(generateAccountInsight.mock.calls[0][0].holdings).toMatchObject([{ returnPLN: 200, returnPercent: 20 }])
  })
})
