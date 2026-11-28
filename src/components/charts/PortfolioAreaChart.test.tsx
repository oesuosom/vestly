// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
import { cloneElement, type ReactElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PortfolioAreaChart } from '@/components/charts/PortfolioAreaChart'
import type { ChartPoint } from '@/components/charts/chartData'

// jsdom has no layout: give the chart a fixed size instead of measuring its container.
vi.mock('recharts', async (importOriginal) => {
  const recharts = await importOriginal<typeof import('recharts')>()
  return {
    ...recharts,
    ResponsiveContainer: ({ children }: { children: ReactElement<{ width?: number; height?: number }> }) =>
      cloneElement(children, { width: 600, height: 300 }),
  }
})

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

// Synthetic points: estimated until 3 Jan, priced from then on.
const points: ChartPoint[] = [
  { date: '2026-01-01', totalValue: 1000, estimated: true, pricedFrom: '2026-01-03' },
  { date: '2026-01-02', totalValue: 1010, estimated: true, pricedFrom: '2026-01-03' },
  { date: '2026-01-03', totalValue: 1020 },
  { date: '2026-01-04', totalValue: 1030 },
]

function lines(variant: { minimal?: boolean; simplified?: boolean }, data: ChartPoint[]) {
  const { container } = render(
    <PortfolioAreaChart
      snapshots={[]} accounts={[]} transactions={[]} dateRange="1M" chartData={data} {...variant}
    />,
  )
  return [...container.querySelectorAll('path.recharts-area-curve')].map((p) => p.getAttribute('stroke'))
}

describe('PortfolioAreaChart — estimated stretches', () => {
  for (const [name, variant, stroke] of [
    ['main', {}, 'var(--color-accent)'],
    ['minimal', { minimal: true }, 'var(--color-positive)'],
    ['simplified', { simplified: true }, 'var(--color-foreground)'],
  ] as const) {
    it(`${name}: draws the estimated stretch in the border colour and the priced one in the line's colour`, () => {
      expect(lines(variant, points)).toEqual(['var(--color-border)', stroke])
    })

    it(`${name}: one line in the usual colour when nothing is estimated`, () => {
      const priced = points.map(({ date, totalValue }) => ({ date, totalValue }))
      expect(lines(variant, priced)).toEqual([stroke])
    })
  }
})
