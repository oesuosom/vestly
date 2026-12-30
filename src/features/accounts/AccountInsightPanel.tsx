import { Button } from '@/components/ui/Button'
import { InsightContent, InsightMessage } from '@/components/ui/InsightContent'
import type { InsightSkeletonLine } from '@/components/ui/InsightSkeleton'
import { Synchronize } from '@/generated/icons'

/**
 * - `off`: Anthropic is switched off (whether or not a key is saved)
 * - `no-key`: switched on, but no key saved
 * - `on`: switched on with a key
 */
export type AiAvailability = 'off' | 'no-key' | 'on'

type AccountInsightPanelProps = {
  availability: AiAvailability
  /** The account is worth nothing, so there is nothing to write about. */
  isEmpty: boolean
  summary: string | null
  isLoading: boolean
  error: string | null
  onOpenSettings: () => void
  onRetry: () => void
}

const SKELETON_LINES: InsightSkeletonLine[] = [
  { width: 'w-[360px]' },
  { width: 'w-[264px]' },
  { width: 'w-[296px]', fade: 'opacity-80' },
  { width: 'w-[360px]', fade: 'opacity-40' },
]

/** The text area of the account page's insight card, in each of its states. */
export function AccountInsightPanel({ availability, onOpenSettings, onRetry, ...insight }: AccountInsightPanelProps) {
  if (availability === 'off') {
    return (
      <InsightMessage
        title="AI insights are off"
        actions={<Button variant="secondary" onClick={onOpenSettings}>Open AI settings</Button>}
      >
        Turn on Anthropic in Settings to get a short written summary of this account. While it’s off, nothing about your portfolio is sent to Anthropic.
      </InsightMessage>
    )
  }

  if (availability === 'no-key') {
    return (
      <InsightMessage
        title="Add an API key to get insights"
        actions={<Button variant="secondary" onClick={onOpenSettings}>Add API key</Button>}
      >
        Anthropic is switched on, but there’s no API key yet. The key stays in this browser and is only sent to Anthropic.
      </InsightMessage>
    )
  }

  return (
    <InsightContent
      {...insight}
      emptyText="A short summary will appear here once this account has holdings or cash."
      skeletonLines={SKELETON_LINES}
      errorActions={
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
    />
  )
}
