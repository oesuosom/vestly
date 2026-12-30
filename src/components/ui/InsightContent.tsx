import type { ReactNode } from 'react'
import { ChartMessage } from '@/components/charts/HistoryNotices'
import { Button } from '@/components/ui/Button'
import { InsightRefreshing, InsightSkeleton, type InsightSkeletonLine } from '@/components/ui/InsightSkeleton'
import { parseAccountInsightMarkup } from '@/services/claude'
import { Synchronize } from '@/generated/icons'

function InsightText({ text }: { text: string }) {
  const parts = parseAccountInsightMarkup(text)
  return (
    <p className="text-[20px] leading-relaxed text-foreground tracking-[-0.5px]">
      {parts.map((part, i) => {
        if (typeof part === 'string') return <span key={i}>{part}</span>
        if (part.type === 'positive') return <span key={i} className="text-positive">{part.text}</span>
        if (part.type === 'negative') return <span key={i} className="text-negative">{part.text}</span>
        return (
          <span
            key={i}
            className="underline decoration-dotted decoration-border underline-offset-2"
          >
            {part.text}
          </span>
        )
      })}
    </p>
  )
}

/** Title, explanation and actions — the layout shared by the off, no-key and error states. */
export function InsightMessage({ title, children, actions }: { title: string; children: ReactNode; actions: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-4">
      <p className="text-base font-medium leading-normal tracking-[-0.4px] text-foreground">{title}</p>
      <p className="text-sm leading-normal tracking-[-0.35px] text-foregroundMuted">{children}</p>
      <div className="flex items-start gap-2">{actions}</div>
    </div>
  )
}

type InsightContentProps = {
  /** There is nothing to write about: `emptyText` says when a summary will appear. */
  isEmpty: boolean
  emptyText: string
  summary: string | null
  isLoading: boolean
  error: string | null
  /** The bars shown while the first insight is generated, sized to the card. */
  skeletonLines: InsightSkeletonLine[]
  onOpenSettings: () => void
  onRetry: () => void
}

/** An AI insight in each of its states, for the Overview and account cards while AI is on. */
export function InsightContent({
  isEmpty,
  emptyText,
  summary,
  isLoading,
  error,
  skeletonLines,
  onOpenSettings,
  onRetry,
}: InsightContentProps) {
  // Before the text: an insight about holdings that are gone doesn't stay.
  if (isEmpty) {
    return (
      <div className="h-full flex items-center justify-center">
        <ChartMessage title="No insights yet" body={emptyText} />
      </div>
    )
  }

  // A new insight is generated over an older one: show it, and fade the old one.
  if (summary && isLoading) {
    return (
      <InsightRefreshing>
        <InsightText text={summary} />
      </InsightRefreshing>
    )
  }

  if (summary) {
    return (
      <div className="flex flex-col gap-2">
        <InsightText text={summary} />
        {/* An older insight stays when a refresh fails. */}
        {error && (
          <p className="text-xs text-negative">Could not refresh — {error}</p>
        )}
      </div>
    )
  }

  // Bars in place of the text, sized like its 20px lines.
  if (isLoading) {
    return <InsightSkeleton lines={skeletonLines} rowClassName="h-[30px]" barClassName="h-6 rounded-lg" gapClassName="gap-3" />
  }

  if (error) {
    return (
      <InsightMessage
        title="Couldn’t generate an insight"
        actions={
          <>
            <Button variant="secondary" onClick={onOpenSettings}>Open AI settings</Button>
            <Button
              variant="secondary"
              icon={Synchronize}
              iconPosition="only"
              aria-label="Try again"
              title="Try again"
              onClick={onRetry}
            />
          </>
        }
      >
        {error}
      </InsightMessage>
    )
  }

  return null
}
