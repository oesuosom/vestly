import { useRef, type ReactNode } from 'react'
import { CircleCross } from '@/generated/icons'

type FilterItemProps = {
  label: string
  values: string[]
  valueLabel: string
  stackItems?: ReactNode[]
  onRemove: () => void
  onEdit: (anchor: HTMLElement) => void
  className?: string
}

function formatValue(values: string[], valueLabel: string): string {
  if (values.length === 0) return ''
  if (values.length <= 2) return values.join(', ')
  return `${values.length} ${valueLabel}`
}

/**
 * An active filter. Clicking its left quarter removes the filter; anywhere
 * else opens it for editing. Both are real buttons (#57), so Tab reaches
 * them and screen readers name them: the edit button covers the whole chip,
 * and the remove button sits on top of its left quarter. A focused remove
 * button shows the same cross as hovering.
 */
export function FilterItem({
  label,
  values,
  valueLabel,
  stackItems,
  onRemove,
  onEdit,
  className = '',
}: FilterItemProps) {
  const chipRef = useRef<HTMLDivElement>(null)
  const formattedValue = formatValue(values, valueLabel)
  const visibleStack = stackItems?.slice(0, 3) ?? []

  return (
    <div
      ref={chipRef}
      className={`group relative flex h-9 rounded-full hover:bg-muted transition-colors ${className}`}
    >
      <button
        type="button"
        aria-label={formattedValue ? `${label}: ${formattedValue}, edit filter` : `${label}, edit filter`}
        onClick={() => onEdit(chipRef.current!)}
        className="flex items-center gap-1 h-full px-4 rounded-full cursor-pointer"
      >
        <span className="text-sm font-medium tracking-tight text-accent shrink-0 whitespace-nowrap">
          {label}
        </span>

        {visibleStack.length > 0 && (
          <span className="flex items-center">
            {visibleStack.map((item, i) => (
              <span
                key={i}
                className="relative rounded-full ring-1 ring-background group-hover:ring-muted shrink-0"
                style={{ marginRight: i < visibleStack.length - 1 ? -4 : 0, zIndex: visibleStack.length - i }}
              >
                {item}
              </span>
            ))}
          </span>
        )}

        {formattedValue && (
          <span className="text-sm font-medium tracking-tight text-foreground shrink-0 whitespace-nowrap">
            {formattedValue}
          </span>
        )}
      </button>

      <button
        type="button"
        aria-label={`Remove ${label} filter`}
        onClick={onRemove}
        className="peer absolute left-0 inset-y-0 z-10 w-1/4 rounded-l-full cursor-pointer"
      />

      {/* Left zone: the remove cross, on hover or when the remove button has keyboard focus */}
      <div className="absolute left-0 inset-y-0 z-20 w-[72px] rounded-l-full overflow-hidden pointer-events-none opacity-0 group-hover:opacity-100 peer-focus-visible:opacity-100 transition-opacity">
        <div className="relative h-full bg-[linear-gradient(to_right,var(--color-muted)_50%,transparent)]">
          <CircleCross
            size={20}
            className="absolute left-2 top-1/2 -translate-y-1/2 text-foregroundMuted"
          />
        </div>
      </div>
    </div>
  )
}
