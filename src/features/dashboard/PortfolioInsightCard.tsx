import { Button } from '@/components/ui/Button'
import { InsightRefreshing, InsightSkeleton } from '@/components/ui/InsightSkeleton'
import { Synchronize, Sparkles } from '@/generated/icons'

type PortfolioInsightCardProps = {
  /** The portfolio is worth nothing, so there is nothing to write about. */
  isEmpty: boolean
  summary: string | null
  isLoading: boolean
  error: string | null
  cachedAt: string | null
  onRegenerate: () => void
}

const CARD = 'bg-surface border border-border border-l-2 border-l-accent rounded-lg px-5 py-4'

function formatTimestamp(iso: string): string {
  const d = new Date(iso)
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) +
    ' · ' +
    d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
}

export function PortfolioInsightCard({
  isEmpty,
  summary,
  isLoading,
  error,
  cachedAt,
  onRegenerate,
}: PortfolioInsightCardProps) {
  const title = (
    <div className="flex items-center gap-2 text-foregroundMuted">
      <Sparkles size={14} className="shrink-0" />
      <span className="text-xs font-medium uppercase tracking-wide">Portfolio Insight</span>
    </div>
  )

  // Before the text: an insight about holdings that are gone doesn't stay.
  if (isEmpty) {
    return (
      <div className={CARD}>
        <div className="mb-3">{title}</div>
        <p className="text-sm text-foregroundMuted leading-relaxed">
          A short summary will appear here once your portfolio has holdings or cash.
        </p>
      </div>
    )
  }

  return (
    <div className={CARD}>
      <div className="flex items-center justify-between mb-3">
        {title}
        <Button
          variant="ghost"
          icon={Synchronize}
          iconPosition="only"
          onClick={onRegenerate}
          disabled={isLoading}
          aria-label="Regenerate insight"
          title="Regenerate insight"
          className={isLoading ? '[&_svg]:animate-spin' : ''}
        />
      </div>

      {/* Three bars sized like the summary's 14px lines, as on the account page (#113). */}
      {isLoading && !summary && (
        <InsightSkeleton
          lines={[{ width: 'w-full' }, { width: 'w-11/12' }, { width: 'w-3/5', fade: 'opacity-80' }]}
          rowClassName="h-[22px]"
          barClassName="h-3.5 rounded-md"
          gapClassName="gap-1"
        />
      )}

      {summary && isLoading && (
        <InsightRefreshing>
          <p className="text-sm text-foregroundMuted leading-relaxed">{summary}</p>
        </InsightRefreshing>
      )}

      {summary && !isLoading && (
        <p className="text-sm text-foregroundMuted leading-relaxed">{summary}</p>
      )}

      {!summary && !isLoading && error && (
        <p className="text-xs text-negative font-mono break-all">{error}</p>
      )}

      <div className="flex items-center justify-between mt-3 min-h-[1rem]">
        {cachedAt && !isLoading && (
          <span className="text-xs text-accent">Generated {formatTimestamp(cachedAt)}</span>
        )}
        {error && summary && (
          <span className="text-xs text-negative ml-auto">Could not refresh — {error}</span>
        )}
      </div>
    </div>
  )
}
