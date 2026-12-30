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

/** Overview's AI insight: its label and buttons, then the text, in one card. */
export function PortfolioInsightCard({ cachedAt, onRegenerate, onOpenSettings, ...insight }: PortfolioInsightCardProps) {
  const { isEmpty, summary, isLoading, error } = insight
  // No text to show, only the reason there is none.
  const failed = !isEmpty && !summary && !isLoading && error !== null
  const regenerateLabel = failed ? 'Try again' : 'Regenerate insight'

  return (
    <section className="bg-surface border border-borderLight rounded-xl p-6 flex flex-col gap-4">
      <div className="flex items-center justify-between min-h-5">
        <h2 className="text-sm leading-none text-accent tracking-[-0.35px]">Portfolio insight</h2>
        <div className="flex items-center gap-1">
          {cachedAt && summary && !isEmpty && !isLoading && (
            <span className="text-xs text-accent">Generated {formatTimestamp(cachedAt)}</span>
          )}
          {/* Negative margins: the icon lines up with the card's padding, and the buttons don't make the row taller. */}
          {failed && (
            <Button variant="secondary" onClick={onOpenSettings} className="-my-2">Open AI settings</Button>
          )}
          {!isEmpty && (
            <Button
              variant="ghost"
              icon={Synchronize}
              iconPosition="only"
              onClick={onRegenerate}
              disabled={isLoading}
              aria-label={regenerateLabel}
              title={regenerateLabel}
              className={`-my-2 -mr-2 ${isLoading ? '[&_svg]:animate-spin' : ''}`}
            />
          )}
        </div>
      </div>
      <InsightContent
        {...insight}
        emptyText="A short summary will appear here once your portfolio has holdings or cash."
        skeletonLines={SKELETON_LINES}
      />
    </section>
  )
}
