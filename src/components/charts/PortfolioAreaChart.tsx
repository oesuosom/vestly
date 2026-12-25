import { useMemo, useState } from 'react'
import {
  Area,
  AreaChart,
  ResponsiveContainer,
  Tooltip,
  YAxis,
} from 'recharts'
import { ChartTooltip } from './ChartTooltip'
import { emptyChartMessage, splitEstimated, type ChartPoint } from './chartData'
import { colors } from '@/utils/tokens'
import { EmptyState } from '@/components/ui/EmptyState'

type PortfolioAreaChartProps = {
  /** Points built with buildChartData. */
  chartData: ChartPoint[]
  minimal?: boolean
}

/**
 * Custom Tooltip cursor: a vertical line that fades out at the top and bottom
 * instead of the default hard-edged full-height line. Recharts clones this
 * element with `points` ([top, bottom] of the cursor line). The gradient uses
 * userSpaceOnUse so the stops map to actual y pixels (a vertical line has a
 * zero-width bounding box, which breaks objectBoundingBox gradients).
 */
function GradientCursor({
  points,
  color = colors.foreground,
  gradientId,
}: {
  points?: { x: number; y: number }[]
  color?: string
  gradientId: string
}) {
  if (!points || points.length < 2) return null
  const [top, bottom] = points
  return (
    <g>
      <defs>
        <linearGradient
          id={gradientId}
          gradientUnits="userSpaceOnUse"
          x1={top.x}
          y1={top.y}
          x2={top.x}
          y2={bottom.y}
        >
          <stop offset="0%" stopColor={color} stopOpacity={0} />
          <stop offset="25%" stopColor={color} stopOpacity={1} />
          <stop offset="75%" stopColor={color} stopOpacity={1} />
          <stop offset="100%" stopColor={color} stopOpacity={0} />
        </linearGradient>
      </defs>
      <line
        x1={top.x}
        y1={top.y}
        x2={top.x}
        y2={bottom.y}
        stroke={`url(#${gradientId})`}
        strokeWidth={1}
        strokeDasharray="4 6"
      />
    </g>
  )
}

/**
 * The chart's line. With no estimated points it's one area, as it always was.
 * With some, it's two: estimated stretches in the border colour, priced ones
 * in the line's own colour, meeting on shared boundary points (splitEstimated).
 * Neither bridges a point without a value then, or the estimated line would
 * cross priced stretches. Returned as elements, not a component, so recharts
 * sees the areas as its direct children.
 */
function lineAreas({
  hasEstimates,
  stroke,
  fill,
  animate,
  onAnimationEnd,
}: {
  hasEstimates: boolean
  stroke: string
  fill: string
  animate: boolean
  onAnimationEnd: () => void
}) {
  const shared = {
    type: 'monotone' as const,
    strokeWidth: 1.5,
    fill,
    dot: false,
    isAnimationActive: animate,
    onAnimationEnd,
  }
  if (!hasEstimates) {
    return [
      <Area key="line" {...shared} dataKey="totalValue" stroke={stroke} activeDot={{ r: 3, fill: stroke }} connectNulls={true} />,
    ]
  }
  return [
    <Area
      key="estimated"
      {...shared}
      dataKey="estimatedValue"
      stroke={colors.border}
      activeDot={{ r: 3, fill: colors.border }}
      connectNulls={false}
    />,
    <Area
      key="priced"
      {...shared}
      dataKey="pricedValue"
      stroke={stroke}
      activeDot={{ r: 3, fill: stroke }}
      connectNulls={false}
    />,
  ]
}

export function PortfolioAreaChart({ chartData, minimal = false }: PortfolioAreaChartProps) {
  const hasEstimates = useMemo(() => chartData.some((p) => p.estimated && p.totalValue !== undefined), [chartData])
  const seriesData = useMemo(() => (hasEstimates ? splitEstimated(chartData) : chartData), [hasEstimates, chartData])

  // Play the left-to-right reveal once on mount, then disable so window
  // resizes (which re-render the chart at a new width) don't replay it.
  const [animateOnce, setAnimateOnce] = useState(true)

  const yDomain = useMemo((): [number, number] => {
    const vals = chartData.map((d) => d.totalValue).filter((v): v is number => v != null && !isNaN(v))
    if (vals.length === 0) return [0, 1]
    const minVal = Math.min(...vals)
    const maxVal = Math.max(...vals)
    const range = maxVal - minVal || maxVal * 0.01
    const pad = range * 0.15
    return [Math.max(0, minVal - pad), maxVal + pad]
  }, [chartData])

  // Nothing to draw, or a single point (a line needs two).
  const empty = emptyChartMessage(chartData)
  if (empty) return <EmptyState title={empty.title} description={empty.body} />

  if (minimal) {
    return (
      <ResponsiveContainer width="100%" height={180}>
        <AreaChart data={seriesData} margin={{ top: 4, right: 0, bottom: 4, left: 0 }} accessibilityLayer={false}>
          <YAxis domain={yDomain} hide />
          <Tooltip
            isAnimationActive={false}
            cursor={<GradientCursor color={colors.accent} gradientId="cursorFadeMinimal" />}
            content={<ChartTooltip />}
          />
          {lineAreas({
            hasEstimates, stroke: colors.positive, fill: 'transparent',
            animate: animateOnce, onAnimationEnd: () => setAnimateOnce(false),
          })}
        </AreaChart>
      </ResponsiveContainer>
    )
  }

  return (
    <ResponsiveContainer width="100%" height={384}>
      <AreaChart data={seriesData} margin={{ top: 0, right: 0, bottom: 0, left: 0 }} accessibilityLayer={false}>
        <YAxis domain={yDomain} hide />
        <Tooltip
          isAnimationActive={false}
          cursor={<GradientCursor color={colors.accent} gradientId="cursorFade" />}
          content={<ChartTooltip />}
        />
        {lineAreas({
          hasEstimates, stroke: colors.foreground, fill: 'transparent',
          animate: animateOnce, onAnimationEnd: () => setAnimateOnce(false),
        })}
      </AreaChart>
    </ResponsiveContainer>
  )
}
