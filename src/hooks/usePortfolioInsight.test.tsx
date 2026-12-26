// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '@/types'
import type { InsightInput } from '@/services/claude'
import type { UpcomingDividends } from '@/services/market-data/eodhdDividends'
import { INSIGHT_SETTLE_MS } from '@/hooks/insightNumbers'
import {
  fitsSameNumbers,
  usePortfolioInsight,
  type BaseInsightInput,
  type PortfolioInsightOptions,
} from '@/hooks/usePortfolioInsight'

const generateInsight = vi.fn<(input: InsightInput) => Promise<string>>()
vi.mock('@/services/claude', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/claude')>()),
  generateInsight: (input: InsightInput) => generateInsight(input),
}))
const fetchUpcomingDividends = vi.fn<() => Promise<UpcomingDividends>>()
vi.mock('@/services/market-data/eodhdDividends', () => ({ fetchUpcomingDividends: () => fetchUpcomingDividends() }))
vi.mock('@/services/news', () => ({ fetchNewsHeadlines: async () => [], insightHeadlines: () => [] }))

const settings = { ...DEFAULT_SETTINGS, anthropicEnabled: true, claudeApiKey: 'test-key' }

/** A made-up portfolio of 20 000 PLN; `delta` is the change over the range. */
function input(delta: number, totalValue = 20_000): BaseInsightInput {
  return {
    totalValue,
    delta,
    deltaPercent: (delta / totalValue) * 100,
    period: 'since 1 Feb 2026',
    currentAllocation: { bonds: 60, stocks: 40, cash: 0, crypto: 0 },
    unrealizedPnL: 900,
    realizedPnL: 0,
    topHoldings: [{ name: 'Przykład Energia SA', ticker: 'PRZ', category: 'stock', valuePercent: 40, pnlPercent: 12 }],
    allHoldings: [],
  }
}

type Props = { base: BaseInsightInput; options: PortfolioInsightOptions }

function renderInsight(initial: Props) {
  return renderHook(({ base, options }: Props) => usePortfolioInsight(base, settings, options), { initialProps: initial })
}

/** Let the settle wait and any resolved promises run. */
async function settle(ms = INSIGHT_SETTLE_MS) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

/** The change each request was asked about. */
const askedDeltas = () => generateInsight.mock.calls.map(([sent]) => sent.delta)

beforeEach(() => {
  localStorage.clear()
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 10, 9, 0))
  fetchUpcomingDividends.mockReset()
  fetchUpcomingDividends.mockResolvedValue({ dividends: [], incomplete: false })
  generateInsight.mockReset()
  generateInsight.mockImplementation(async (sent) => `Insight for ${sent.delta} PLN.`)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('usePortfolioInsight — asks once the numbers have settled (#136)', () => {
  it('waits while the chart is loading, then asks once with the final change', async () => {
    const { result, rerender } = renderInsight({ base: input(1210), options: { range: '1Y', ready: false } })
    await settle(5_000)
    expect(generateInsight).not.toHaveBeenCalled()
    expect(result.current.isLoading).toBe(true)

    // The chart leaves out a holding whose history failed, then finishes.
    rerender({ base: input(810), options: { range: '1Y', ready: false } })
    rerender({ base: input(810), options: { range: '1Y', ready: true } })
    await settle()

    expect(askedDeltas()).toEqual([810])
    expect(result.current.summary).toBe('Insight for 810 PLN.')
  })

  it('sends only the last numbers when they change right after load', async () => {
    const { rerender } = renderInsight({ base: input(1210), options: { range: '1Y', ready: true } })
    await settle(INSIGHT_SETTLE_MS / 2)
    rerender({ base: input(810), options: { range: '1Y', ready: true } })
    await settle()

    expect(askedDeltas()).toEqual([810])
  })

  it('asks again, without showing the first answer, when the change moves while Claude writes', async () => {
    let finishFirst: (text: string) => void = () => {}
    generateInsight.mockImplementationOnce(() => new Promise((resolve) => { finishFirst = resolve }))

    const { result, rerender } = renderInsight({ base: input(1210), options: { range: '1Y', ready: true } })
    await settle()
    expect(askedDeltas()).toEqual([1210])

    rerender({ base: input(810), options: { range: '1Y', ready: true } })
    await settle()
    expect(askedDeltas()).toEqual([1210])

    await act(async () => finishFirst('Insight for 1210 PLN.'))
    expect(result.current.summary).toBeNull()
    await settle()

    expect(askedDeltas()).toEqual([1210, 810])
    expect(result.current.summary).toBe('Insight for 810 PLN.')
  })

  it('shows the answer when the change moved less than 1% of the total while Claude wrote', async () => {
    let finishFirst: (text: string) => void = () => {}
    generateInsight.mockImplementationOnce(() => new Promise((resolve) => { finishFirst = resolve }))

    const { result, rerender } = renderInsight({ base: input(810), options: { range: '1Y', ready: true } })
    await settle()
    rerender({ base: input(900), options: { range: '1Y', ready: true } })
    await act(async () => finishFirst('Insight for 810 PLN.'))
    await settle()

    expect(askedDeltas()).toEqual([810])
    expect(result.current.summary).toBe('Insight for 810 PLN.')
  })
})

describe('usePortfolioInsight — saved answers (#136)', () => {
  it('opening Overview again the same day with the same numbers asks nothing', async () => {
    const first = renderInsight({ base: input(810), options: { range: '1Y', ready: true } })
    await settle()
    first.unmount()

    vi.setSystemTime(new Date(2026, 11, 10, 20, 0))
    const { result } = renderInsight({ base: input(810), options: { range: '1Y', ready: false } })
    await settle()

    expect(askedDeltas()).toEqual([810])
    expect(result.current.summary).toBe('Insight for 810 PLN.')
  })

  it('a move under 1% of the total asks nothing; a bigger one asks again', async () => {
    const { result, rerender } = renderInsight({ base: input(810), options: { range: '1Y', ready: true } })
    await settle()

    rerender({ base: input(950, 20_150), options: { range: '1Y', ready: true } })
    await settle()
    expect(askedDeltas()).toEqual([810])
    expect(result.current.summary).toBe('Insight for 810 PLN.')

    rerender({ base: input(1300, 20_500), options: { range: '1Y', ready: true } })
    await settle()
    expect(askedDeltas()).toEqual([810, 1300])
  })

  it('switching ranges and back asks only for the range not answered yet', async () => {
    const { result, rerender } = renderInsight({ base: input(810), options: { range: '1Y', ready: true } })
    await settle()
    rerender({ base: input(-150), options: { range: '1M', ready: true } })
    // The 1Y answer isn't left next to the 1M change while 1M is asked.
    expect(result.current.summary).toBeNull()
    await settle()
    rerender({ base: input(810), options: { range: '1Y', ready: true } })
    await settle()

    expect(askedDeltas()).toEqual([810, -150])
    expect(result.current.summary).toBe('Insight for 810 PLN.')
  })

  it('switching quickly through ranges asks only for the one it stops on', async () => {
    const { rerender } = renderInsight({ base: input(810), options: { range: '1Y', ready: true } })
    await settle()
    rerender({ base: input(-150), options: { range: '1M', ready: true } })
    rerender({ base: input(200), options: { range: '3M', ready: true } })
    await settle()

    expect(askedDeltas()).toEqual([810, 200])
  })

  it('asks again on the next day', async () => {
    const first = renderInsight({ base: input(810), options: { range: '1Y', ready: true } })
    await settle()
    first.unmount()

    vi.setSystemTime(new Date(2026, 11, 11, 9, 0))
    renderInsight({ base: input(810), options: { range: '1Y', ready: true } })
    await settle()

    expect(askedDeltas()).toEqual([810, 810])
  })

  it('ignores an insight saved in the shape before #136', async () => {
    localStorage.setItem('ft_insight_cache', JSON.stringify({ summary: 'Old', cachedAt: new Date().toISOString(), inputHash: '2026-12-10:20000:810:PRZ' }))
    const { result } = renderInsight({ base: input(810), options: { range: '1Y', ready: true } })
    await settle()

    expect(askedDeltas()).toEqual([810])
    expect(result.current.summary).toBe('Insight for 810 PLN.')
  })

  it('a failed request is not repeated for the same numbers when the chart reloads; Refresh asks again', async () => {
    generateInsight.mockRejectedValueOnce(new Error('Anthropic is overloaded'))
    const { result, rerender } = renderInsight({ base: input(810), options: { range: '1Y', ready: true } })
    await settle()
    expect(result.current.error).not.toBeNull()

    rerender({ base: input(810), options: { range: '1Y', ready: false } })
    rerender({ base: input(810), options: { range: '1Y', ready: true } })
    await settle()
    expect(askedDeltas()).toEqual([810])

    act(() => result.current.regenerate())
    await settle()
    expect(askedDeltas()).toEqual([810, 810])
    expect(result.current.summary).toBe('Insight for 810 PLN.')
  })
})

describe('usePortfolioInsight — while an answer for other numbers is being written', () => {
  /** Shows 1Y's answer, then leaves the request for 1M running. */
  async function askingFor1M() {
    const hook = renderInsight({ base: input(810), options: { range: '1Y', ready: true } })
    await settle()
    let finish: (text: string) => void = () => {}
    generateInsight.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
    hook.rerender({ base: input(-150), options: { range: '1M', ready: true } })
    await settle()
    return { ...hook, finish: (text: string) => act(async () => finish(text)) }
  }

  it("a third range shows as loading, not the first range's answer", async () => {
    const { result, rerender, finish } = await askingFor1M()
    rerender({ base: input(810), options: { range: '1Y', ready: true } })
    expect(result.current).toMatchObject({ summary: 'Insight for 810 PLN.', isLoading: false })

    rerender({ base: input(200), options: { range: '3M', ready: true } })
    expect(result.current).toMatchObject({ summary: null, cachedAt: null, isLoading: true })

    await finish('Insight for -150 PLN.')
    await settle()
    expect(askedDeltas()).toEqual([810, -150, 200])
    expect(result.current).toMatchObject({ summary: 'Insight for 200 PLN.', isLoading: false })
  })

  it('stops loading when the total becomes 0', async () => {
    const { result, rerender, finish } = await askingFor1M()
    rerender({ base: input(0, 0), options: { range: '1M', ready: true } })
    await finish('Insight for -150 PLN.')
    await settle()
    expect(askedDeltas()).toEqual([810, -150])
    expect(result.current.isLoading).toBe(false)
  })
})

describe('usePortfolioInsight — Refresh (#113)', () => {
  it('keeps the older answer and stays loading until the new one arrives', async () => {
    const { result } = renderInsight({ base: input(810), options: { range: '1Y', ready: true } })
    await settle()
    expect(result.current.summary).toBe('Insight for 810 PLN.')

    let finish: (text: string) => void = () => {}
    generateInsight.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
    act(() => result.current.regenerate())
    expect(result.current).toMatchObject({ summary: 'Insight for 810 PLN.', isLoading: true })
    await settle()

    expect(askedDeltas()).toEqual([810, 810])
    expect(result.current.isLoading).toBe(true)
    expect(result.current.summary).toBe('Insight for 810 PLN.')

    await act(async () => finish('A new insight for 810 PLN.'))
    expect(result.current.isLoading).toBe(false)
    expect(result.current.summary).toBe('A new insight for 810 PLN.')

    act(() => result.current.regenerate())
    await settle()
    expect(askedDeltas()).toEqual([810, 810, 810])
  })
})

describe('fitsSameNumbers', () => {
  const base = { range: '1Y', day: '2026-12-10', totalValue: 20_000, delta: 810, topHolding: 'PRZ' }

  it('matches within 1% of the total, and not across a day, range or largest holding', () => {
    expect(fitsSameNumbers(base, { ...base, totalValue: 20_190, delta: 1000 })).toBe(true)
    expect(fitsSameNumbers(base, { ...base, delta: 1100 })).toBe(false)
    expect(fitsSameNumbers(base, { ...base, totalValue: 20_300 })).toBe(false)
    expect(fitsSameNumbers(base, { ...base, day: '2026-12-11' })).toBe(false)
    expect(fitsSameNumbers(base, { ...base, range: '1M' })).toBe(false)
    expect(fitsSameNumbers(base, { ...base, topHolding: 'OTH' })).toBe(false)
  })
})

describe('usePortfolioInsight — upcoming dividends (#184)', () => {
  /** Opens Overview with `delta`, so each call with another one asks Claude again. */
  async function openWith(delta: number) {
    const { unmount } = renderInsight({ base: input(delta), options: { range: '1Y', ready: true } })
    await settle()
    unmount()
  }

  it('asks again an hour after a refused request, instead of saving "no dividends" for a day', async () => {
    const dividend = { ticker: 'PRZ', name: 'Przykład Energia SA', exDividendDate: '2026-12-20', daysUntil: 10, estimatedPLN: 12 }
    fetchUpcomingDividends.mockResolvedValueOnce({ dividends: [], incomplete: true })
    await openWith(810)

    vi.setSystemTime(new Date(2026, 11, 10, 9, 50))
    await openWith(2000)
    expect(fetchUpcomingDividends).toHaveBeenCalledTimes(1)

    fetchUpcomingDividends.mockResolvedValueOnce({ dividends: [dividend], incomplete: false })
    vi.setSystemTime(new Date(2026, 11, 10, 10, 5))
    await openWith(3000)
    expect(fetchUpcomingDividends).toHaveBeenCalledTimes(2)
    expect(generateInsight.mock.lastCall?.[0].upcomingDividends).toEqual([dividend])
  })

  it('keeps a full answer for a day, even when no dividend is coming up', async () => {
    await openWith(810)
    vi.setSystemTime(new Date(2026, 11, 10, 20, 0))
    await openWith(2000)
    expect(fetchUpcomingDividends).toHaveBeenCalledTimes(1)
  })
})
