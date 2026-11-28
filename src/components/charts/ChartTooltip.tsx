import { formatDate, formatPLN, formatTooltipDate } from '@/utils/formatters'
import type { ChartPoint } from './chartData'

// recharts v3's TooltipProps no longer exposes payload/label generically;
// type the runtime-injected props explicitly instead.
type ChartTooltipProps = {
  active?: boolean
  payload?: ReadonlyArray<{
    dataKey?: string | number
    value?: number | string
    payload?: Partial<ChartPoint>
  }>
  label?: unknown
}

/** The line's series: one line, or the priced and estimated lines (see splitEstimated). */
const VALUE_KEYS = ['totalValue', 'pricedValue', 'estimatedValue']

export function ChartTooltip({ active, payload, label }: ChartTooltipProps) {
  if (!active || !payload || payload.length === 0) return null

  const point = payload[0]?.payload
  const portfolioEntry = payload.find((p) => VALUE_KEYS.includes(String(p.dataKey)) && p.value != null)
  const value = point?.totalValue ?? (portfolioEntry?.value as number | undefined)

  // recharts v3 doesn't reliably pass `label` to a custom tooltip `content`
  // component, so prefer the date carried on the original data point and fall
  // back to `label` only when present. Snapshot dates are "yyyy-MM-dd".
  const rawDate = point?.date ?? (typeof label === 'string' ? label : undefined)
  const formattedLabel = rawDate
    ? (rawDate.length === 10 ? formatTooltipDate(rawDate) : rawDate)
    : ''

  // An estimated day says so in words, not only by the line's colour.
  const estimated = point?.estimated === true && value !== undefined

  return (
    <div className="bg-surface border border-border shadow-sm rounded-md px-3 py-2 flex flex-col gap-1">
      <div className="flex items-baseline gap-2">
        {formattedLabel && (
          <span className="font-mono text-xs font-medium text-foregroundMuted">{formattedLabel}</span>
        )}
        {formattedLabel && value !== undefined && (
          <span className="font-mono text-xs text-foregroundMuted">·</span>
        )}
        {value !== undefined && (
          <span className="font-mono text-xs font-medium text-foreground">
            {estimated ? '≈ ' : ''}{formatPLN(value)}
          </span>
        )}
      </div>
      {estimated && (
        <span className="text-xs text-foregroundMuted">
          {point?.pricedFrom
            ? `Estimated: no price data before ${formatDate(point.pricedFrom)}`
            : 'Estimated: no price data for this day'}
        </span>
      )}
    </div>
  )
}
