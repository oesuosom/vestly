// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { ChartTooltip } from '@/components/charts/ChartTooltip'
import type { ChartSeriesPoint } from '@/components/charts/chartData'

afterEach(cleanup)

const tooltip = (point: ChartSeriesPoint, dataKey = 'totalValue') =>
  render(<ChartTooltip active payload={[{ dataKey, value: point.totalValue, payload: point }]} />)

describe('ChartTooltip', () => {
  it('on an estimated day: "≈" before the value and a note saying where prices start', () => {
    tooltip({ date: '2024-06-14', totalValue: 8420, estimated: true, pricedFrom: '2025-04-25', estimatedValue: 8420 }, 'estimatedValue')
    expect(screen.getByText(/≈ 8\s420 PLN/)).toBeTruthy()
    expect(screen.getByText('14/06/24')).toBeTruthy()
    expect(screen.getByText('Estimated: no price data before 25 Apr 2025')).toBeTruthy()
  })

  it('on a priced day: unchanged, no "≈" and no note', () => {
    const { container } = tooltip({ date: '2025-06-14', totalValue: 8420, pricedValue: 8420 }, 'pricedValue')
    expect(container.textContent).not.toMatch(/≈|Estimated/)
    expect(screen.getByText(/^8\s420 PLN$/)).toBeTruthy()
  })

  it('on a boundary day (on both lines), follows the point, not the line', () => {
    const point = { date: '2025-04-25', totalValue: 9000, pricedValue: 9000, estimatedValue: 9000 }
    render(
      <ChartTooltip
        active
        payload={[
          { dataKey: 'estimatedValue', value: 9000, payload: point },
          { dataKey: 'pricedValue', value: 9000, payload: point },
        ]}
      />,
    )
    expect(document.body.textContent).not.toMatch(/≈|Estimated/)
  })
})
