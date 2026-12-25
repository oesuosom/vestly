import type { ReactNode } from 'react'

type BadgeVariant =
  | 'purple'
  | 'positive'
  | 'negative'
  | 'warning'
  | 'neutral'
  | 'blue'
  | 'fuchsia'
  | 'teal'
  | 'lime'
  | 'orange'
  | 'ghost'

type BadgeProps = {
  variant?: BadgeVariant
  /**
   * 'md' (default) — 24px tall.
   * 'sm' — 20px tall, to sit inside a form field without making it taller.
   */
  size?: 'md' | 'sm'
  children: ReactNode
}

const variantClasses: Record<BadgeVariant, string> = {
  purple:   'bg-purpleForeground text-purple',
  positive: 'bg-positiveForeground text-positive',
  negative: 'bg-negativeForeground text-negative',
  warning:  'bg-warningForeground text-warning',
  neutral:  'bg-neutralForeground text-neutral',
  blue:     'bg-blueForeground text-blue',
  fuchsia:  'bg-fuchsiaForeground text-fuchsia',
  teal:     'bg-tealForeground text-teal',
  lime:     'bg-limeForeground text-lime',
  orange:   'bg-orangeForeground text-orange',
  ghost:    'bg-surface text-foreground',
}

export function Badge({ variant = 'neutral', size = 'md', children }: BadgeProps) {
  const sizeClasses = size === 'sm' ? 'px-1.5 py-1' : 'px-2 py-1.5'
  return (
    <span
      className={`inline-flex items-center gap-1.5 ${sizeClasses} rounded-full text-xs leading-none font-medium ${variantClasses[variant]}`}
    >
      {children}
    </span>
  )
}
