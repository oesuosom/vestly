import { formatDate, formatPLN, formatTooltipDate } from '@/utils/formatters'
import type { ChartPoint } from './chartData'

// recharts v3's TooltipProps no longer exposes payload generically;
// type the runtime-injected props explicitly instead.
type ChartTooltipProps = {
  active?: boolean
  payload?: ReadonlyArray<{
    payload?: ChartPoint
  }>
}

export function ChartTooltip({ active, payload }: ChartTooltipProps) {
  const point = payload?.[0]?.payload
  if (!active || !point) return null

  const value = point.totalValue
  // An estimated day says so in words, not only by the line's colour.
  const estimated = point.estimated === true && value !== undefined

  return (
    <div className="bg-surface border border-border shadow-sm rounded-md px-3 py-2 flex flex-col gap-1">
      <div className="flex items-baseline gap-2">
        <span className="font-mono text-xs font-medium text-foregroundMuted">{formatTooltipDate(point.date)}</span>
        {value !== undefined && (
          <>
            <span className="font-mono text-xs text-foregroundMuted">·</span>
            <span className="font-mono text-xs font-medium text-foreground">
              {estimated ? '≈ ' : ''}{formatPLN(value)}
            </span>
          </>
        )}
      </div>
      {estimated && (
        <span className="text-xs text-foregroundMuted">
          {point.pricedFrom
            ? `Estimated: no price data before ${formatDate(point.pricedFrom)}`
            : 'Estimated: no price data for this day'}
        </span>
      )}
    </div>
  )
}
