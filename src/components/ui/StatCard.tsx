import { formatPLNNumber } from '@/utils/formatters'

type StatCardProps = {
  label: string
  value: number
  icon?: React.ReactNode
  /** A plain count: no "PLN" after it. */
  isCount?: boolean
}

export function StatCard({ label, value, icon, isCount = false }: StatCardProps) {
  return (
    <div className="flex flex-col gap-2 p-6 bg-surface">
      <div className="flex items-center gap-2">
        <p className="flex-1 text-sm leading-none text-accent tracking-[-0.35px]">{label}</p>
        {icon && <div className="shrink-0">{icon}</div>}
      </div>
      <div className="flex items-baseline gap-1.5">
        <p className="text-xl leading-none font-bold text-foreground tabular-nums [font-feature-settings:'lnum'_1,'tnum'_1]">
          {formatPLNNumber(value)}
        </p>
        {!isCount && <p className="text-sm leading-none text-accent tracking-[-0.35px]">PLN</p>}
      </div>
    </div>
  )
}
