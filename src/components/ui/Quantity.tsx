import { formatQuantity, formatQuantityShort } from '@/utils/formatters'
import { Tooltip } from '@/components/ui/Tooltip'

/**
 * A quantity in a table column: always on one line (see `formatQuantityShort`),
 * with the exact one in a tooltip when digits were left out.
 */
export function Quantity({ value }: { value: number }) {
  const short = formatQuantityShort(value)
  const exact = formatQuantity(value, 8)
  if (short === exact) return <span className="whitespace-nowrap">{short}</span>
  return (
    <Tooltip label={exact} className="whitespace-nowrap rounded-sm focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent">
      {short}
    </Tooltip>
  )
}
