import { Button } from '@/components/ui/Button'
import { InsightContent } from '@/components/ui/InsightContent'
import type { InsightSkeletonLine } from '@/components/ui/InsightSkeleton'
import { Synchronize } from '@/generated/icons'

type PortfolioInsightCardProps = {
  /** The portfolio is worth nothing, so there is nothing to write about. */
  isEmpty: boolean
  summary: string | null
  isLoading: boolean
  error: string | null
  cachedAt: string | null
  onRegenerate: () => void
  onOpenSettings: () => void
}

const SKELETON_LINES: InsightSkeletonLine[] = [
  { width: 'w-full' },
  { width: 'w-11/12' },
  { width: 'w-3/5', fade: 'opacity-80' },
]

function formatTimestamp(iso: string): string {
  const d = new Date(iso)
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) +
    ' · ' +
    d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
}

/** Overview's AI insight: a heading like the one over the accounts, then the text in a card. */
export function PortfolioInsightCard({ cachedAt, onRegenerate, onOpenSettings, ...insight }: PortfolioInsightCardProps) {
  const { isEmpty, summary, isLoading, error } = insight
  // The error message has its own Try again.
  const canRegenerate = !isEmpty && (summary !== null || isLoading || error === null)

  return (
    <section>
      <div className="flex items-center justify-between min-h-9 mb-4">
        <h2 className="text-sm text-foregroundMuted tracking-[-0.14px]">Portfolio insight</h2>
        <div className="flex items-center gap-3">
          {cachedAt && summary && !isEmpty && !isLoading && (
            <span className="text-xs text-accent">Generated {formatTimestamp(cachedAt)}</span>
          )}
          {canRegenerate && (
            <Button
              variant="secondary"
              icon={Synchronize}
              iconPosition="only"
              onClick={onRegenerate}
              disabled={isLoading}
              aria-label="Regenerate insight"
              title="Regenerate insight"
              className={isLoading ? '[&_svg]:animate-spin' : ''}
            />
          )}
        </div>
      </div>
      <div className="bg-surface border border-borderLight rounded-xl p-6">
        <InsightContent
          {...insight}
          emptyText="A short summary will appear here once your portfolio has holdings or cash."
          skeletonLines={SKELETON_LINES}
          onOpenSettings={onOpenSettings}
          onRetry={onRegenerate}
        />
      </div>
    </section>
  )
}
