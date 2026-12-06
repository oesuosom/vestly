import { useState } from 'react'
import { Badge } from '@/components/ui/Badge'
import { getStore, saveContributions } from '@/storage/portfolioStore'
import { formatPLN } from '@/utils/formatters'
import type { Account, ContributionTracking, Transaction } from '@/types'
import { contributedThisYear, contributionsByAccount } from '@/domain/contributions'

/** "A", "A and B", "A, B and C". */
function listNames(names: string[]): string {
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : (names[0] ?? '')
}

/**
 * The note under the card when an IKE/IKZE account has no deposits recorded,
 * so its amount comes from what it bought (#118). Null when every account
 * counts deposits.
 */
function purchasesNote(accounts: Account[], transactions: Transaction[]): string | null {
  const names = (['ike', 'ikze'] as const)
    .flatMap((type) => contributionsByAccount(accounts, transactions, type))
    .filter((c) => c.source === 'purchases')
    .map((c) => c.accountName)
  if (names.length === 0) return null
  const one = names.length === 1
  return `${listNames(names)} ${one ? 'has' : 'have'} no deposits recorded, so ${one ? 'it counts' : 'they count'} what was bought this year. Import XTB's Cash Operations to count deposits instead.`
}

function formatNum(n: number): string {
  return Math.round(n)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
}

type ContributionRowProps = {
  label: string
  contributed: number
  limit: number
  isLast: boolean
  onLimitChange: (value: number) => void
  onLimitBlur: () => void
}

function ContributionRow({
  label,
  contributed,
  limit,
  isLast,
  onLimitChange,
  onLimitBlur,
}: ContributionRowProps) {
  const currentYear = new Date().getFullYear()
  const progress = limit > 0 ? Math.min(100, (contributed / limit) * 100) : 0
  const remaining = limit - contributed
  const overLimit = contributed > limit && limit > 0

  return (
    <>
      {/* Row A: name / contributed / limit */}
      <div className="h-14 bg-muted px-4 py-3 flex items-center gap-1">
        <p className="flex-1 min-w-0 text-sm font-medium text-foregroundMuted tracking-[-0.35px]">
          {label}
        </p>
        <p className="flex-1 min-w-0 text-sm font-medium text-accent text-right">
          {formatNum(contributed)}&nbsp;/
        </p>
        <input
          type="number"
          min={0}
          value={limit || ''}
          onChange={(e) => onLimitChange(Number(e.target.value) || 0)}
          onBlur={onLimitBlur}
          placeholder="0"
          className="shrink-0 [field-sizing:content] min-w-[1ch] bg-transparent outline-none text-sm font-medium text-foreground tracking-[-0.35px] text-right placeholder:text-accent [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
        />
      </div>

      {/* Row B: progress bar */}
      <div className="h-[6px] bg-muted px-3 flex items-center">
        <div className="flex-1 relative h-[6px] bg-surface rounded-full overflow-hidden">
          <div
            className="absolute inset-y-0 left-0 bg-foregroundMuted rounded-full"
            style={{ width: `${progress}%` }}
          />
        </div>
      </div>

      {/* Row C: dates / remaining */}
      <div
        className={`h-14 bg-muted px-4 py-3 flex items-center gap-2 text-xs text-foregroundMuted tracking-[-0.3px]${!isLast ? ' border-b border-surface' : ''}`}
      >
        <span className="whitespace-nowrap">1/1/{currentYear}</span>
        <span className="whitespace-nowrap">→</span>
        <span className="whitespace-nowrap">31/12/{currentYear}</span>
        <span className="flex-1 min-w-0 text-right">
          {limit > 0
            ? overLimit
              ? `${formatPLN(Math.abs(remaining))} over limit`
              : `${formatPLN(Math.max(0, remaining))} remaining`
            : '—'}
        </span>
      </div>
    </>
  )
}

export function ContributionsSettingsPage() {
  const currentYear = new Date().getFullYear()

  const [{ accounts, transactions }] = useState<{ accounts: Account[]; transactions: Transaction[] }>(() => {
    const store = getStore()
    return { accounts: store.accounts, transactions: store.transactions }
  })
  const ikeContributed = contributedThisYear(accounts, transactions, 'ike')
  const ikzeContributed = contributedThisYear(accounts, transactions, 'ikze')
  const note = purchasesNote(accounts, transactions)

  const [contributions, setContributions] = useState<ContributionTracking>(() => {
    try {
      return getStore().contributions
    } catch {
      return { ikze: [], ike: [], updatedAt: new Date().toISOString() }
    }
  })

  const ikeLimit = contributions.ike.find((y) => y.year === currentYear)?.limit ?? 0
  const ikzeLimit = contributions.ikze.find((y) => y.year === currentYear)?.limit ?? 0

  const [ikeLimitDraft, setIkeLimitDraft] = useState(ikeLimit)
  const [ikzeLimitDraft, setIkzeLimitDraft] = useState(ikzeLimit)

  function saveLimit(type: 'ike' | 'ikze', value: number) {
    setContributions((prev) => {
      const entries = [...prev[type]]
      const idx = entries.findIndex((e) => e.year === currentYear)
      if (idx >= 0) {
        entries[idx] = { ...entries[idx], limit: value }
      } else {
        entries.push({ year: currentYear, limit: value })
      }
      const updated: ContributionTracking = {
        ...prev,
        [type]: entries,
        updatedAt: new Date().toISOString(),
      }
      saveContributions(updated)
      return updated
    })
  }

  return (
    <div className="w-full h-full bg-surface rounded-lg shadow-[0px_8px_16px_-4px_rgba(10,10,10,0.05)] p-6 flex flex-col gap-6 overflow-y-auto scrollbar-none">
      {/* Header */}
      <div className="flex flex-col">
        <div className="h-9 flex items-center">
          <h1 className="text-lg font-medium text-foreground tracking-[-0.45px]">
            Contribution Limits
          </h1>
        </div>
        <p className="text-sm text-foregroundMuted tracking-[-0.35px] whitespace-nowrap">
          Manage your contribution limits.
        </p>
      </div>

      {/* IKE + IKZE stack, with a note when an account counts purchases */}
      <div className="flex flex-col gap-2">
        <div className="rounded-lg overflow-hidden">
          <ContributionRow
            label="IKE"
            contributed={ikeContributed}
            limit={ikeLimitDraft}
            isLast={false}
            onLimitChange={setIkeLimitDraft}
            onLimitBlur={() => saveLimit('ike', ikeLimitDraft)}
          />
          <ContributionRow
            label="IKZE"
            contributed={ikzeContributed}
            limit={ikzeLimitDraft}
            isLast={true}
            onLimitChange={setIkzeLimitDraft}
            onLimitBlur={() => saveLimit('ikze', ikzeLimitDraft)}
          />
        </div>
        {note && <p className="px-1 text-xs text-foregroundMuted tracking-[-0.3px]">{note}</p>}
      </div>

      {/* Custom section */}
      <div className="flex flex-col gap-4">
        <p className="text-sm font-medium text-foreground tracking-[-0.35px]">Custom</p>
        <div className="rounded-lg overflow-hidden">
          <div className="h-14 bg-muted border-b border-surface pl-4 pr-3 py-3 flex items-center gap-3">
            <p className="flex-1 min-w-0 text-sm font-semibold text-foreground tracking-[-0.35px] opacity-50">
              Add a new contribution limit
            </p>
            <Badge variant="blue">Coming Soon</Badge>
          </div>
        </div>
      </div>
    </div>
  )
}
