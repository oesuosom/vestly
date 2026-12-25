import { useRef, useState } from 'react'
import { Badge } from '@/components/ui/Badge'
import { Toggle } from '@/components/ui/Toggle'
import { getStore, saveContributions } from '@/storage/portfolioStore'
import { formatMoneyDetail, formatPLN, formatPLNNumber } from '@/utils/formatters'
import type { Account, ContributionTracking, Transaction } from '@/types'
import { contributedThisYear, contributionsByAccount, type ContributionAccountType } from '@/domain/contributions'
import { isSameLimit, officialLimit, yearLimit, type YearLimit } from '@/domain/contributionLimits'
import { useOfficialLimits, type OfficialLimitsState } from '@/hooks/useOfficialLimits'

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

/** "11 304", or "12 039,60" when it isn't a whole number. */
function formatLimit(n: number): string {
  return Number.isInteger(n) ? formatPLNNumber(n) : formatMoneyDetail(n, '').trimEnd()
}

/** What was typed as an amount: 0 for an empty field, null when it isn't an amount. */
function parseLimit(text: string): number | null {
  const plain = text.replace(/\s/g, '').replace(',', '.')
  if (plain === '') return 0
  const n = Number(plain)
  return Number.isFinite(n) && n >= 0 ? n : null
}

type ContributionRowProps = {
  label: string
  year: number
  contributed: number
  limit: YearLimit | undefined
  /** Whether there's an official limit to go back to. */
  officialKnown: boolean
  status: OfficialLimitsState['status']
  /** 0 clears the typed limit, so the official one applies. */
  onLimitChange: (value: number) => void
}

function ContributionRow({ label, year, contributed, limit, officialKnown, status, onLimitChange }: ContributionRowProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  // What is being typed; null while nothing has been changed.
  const [draft, setDraft] = useState<string | null>(null)
  const limitPLN = limit?.limitPLN ?? 0
  const progress = limitPLN > 0 ? Math.min(100, (contributed / limitPLN) * 100) : 0
  const remaining = limitPLN - contributed

  function saveDraft() {
    if (draft === null) return
    const value = parseLimit(draft)
    setDraft(null)
    if (value !== null && value !== limitPLN) onLimitChange(value)
  }

  function goBackToOfficial() {
    setDraft(null)
    onLimitChange(0)
    // The button goes away, so keep the keyboard in the row.
    inputRef.current?.focus()
  }

  return (
    <>
      {/* Row A: name and where the limit comes from / contributed / limit */}
      <div className="h-14 bg-muted px-4 py-3 flex items-center gap-1">
        <div className="flex-1 min-w-0 flex items-baseline gap-2">
          <p className="text-sm font-medium text-foregroundMuted tracking-[-0.35px]">{label}</p>
          <p className="text-xs text-accent tracking-[-0.3px]">
            {limit?.source === 'official' && 'Official limit'}
            {limit?.source === 'own' && 'Your limit'}
            {limit?.source === 'own' && officialKnown && (
              <>
                {' · '}
                <button
                  type="button"
                  onClick={goBackToOfficial}
                  aria-label={`Use official ${label} limit`}
                  className="font-medium text-foreground underline underline-offset-2 decoration-input hover:decoration-foreground cursor-pointer"
                >
                  Use official
                </button>
              </>
            )}
            {!limit && (status === 'looking' ? 'Looking up the limit…' : "Couldn't look up the limit, type it in")}
          </p>
        </div>
        <p className="shrink-0 text-sm font-medium text-accent text-right">
          {formatPLNNumber(contributed)}&nbsp;/
        </p>
        <input
          ref={inputRef}
          type="text"
          inputMode="decimal"
          aria-label={`${label} limit (PLN)`}
          value={draft ?? (limitPLN > 0 ? formatLimit(limitPLN) : '')}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={saveDraft}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
          }}
          placeholder="0"
          className="shrink-0 [field-sizing:content] min-w-[1ch] bg-transparent outline-none text-sm font-medium text-foreground tracking-[-0.35px] text-right placeholder:text-accent"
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
      <div className="h-14 bg-muted border-b border-surface px-4 py-3 flex items-center gap-2 text-xs text-foregroundMuted tracking-[-0.3px]">
        <span className="whitespace-nowrap">1/1/{year}</span>
        <span className="whitespace-nowrap">→</span>
        <span className="whitespace-nowrap">31/12/{year}</span>
        <span className="flex-1 min-w-0 text-right">
          {/* Rounded down, so paying in what's shown never goes over the limit. */}
          {limitPLN <= 0
            ? '—'
            : remaining < 0
              ? `${formatPLN(-remaining)} over limit`
              : `${formatPLN(Math.floor(remaining))} remaining`}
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

  const { limits: official, status } = useOfficialLimits(currentYear)

  function update(change: (prev: ContributionTracking) => ContributionTracking) {
    const updated = { ...change(contributions), updatedAt: new Date().toISOString() }
    saveContributions(updated)
    setContributions(updated)
  }

  /** Save the typed limit; 0, or the official amount, leaves the official one in place. */
  function saveLimit(type: ContributionAccountType, value: number) {
    const known = officialLimit(official, type, contributions.selfEmployed)
    const isOwn = value > 0 && (known === undefined || !isSameLimit(value, known))
    update((prev) => ({
      ...prev,
      [type]: [
        ...prev[type].filter((e) => e.year !== currentYear),
        ...(isOwn ? [{ year: currentYear, limit: value }] : []),
      ],
    }))
  }

  function setSelfEmployed(selfEmployed: boolean) {
    // An official amount typed in earlier must follow the switch, not turn into "Your limit".
    const isOfficial = (limit: number) =>
      official !== undefined && (isSameLimit(limit, official.ikze) || isSameLimit(limit, official.ikzeSelfEmployed))
    update((prev) => ({
      ...prev,
      selfEmployed,
      ikze: prev.ikze.filter((e) => e.year !== currentYear || !isOfficial(e.limit)),
    }))
  }

  const row = (type: ContributionAccountType, label: string, contributed: number) => (
    <ContributionRow
      label={label}
      year={currentYear}
      contributed={contributed}
      limit={yearLimit(contributions, type, official, currentYear)}
      officialKnown={official !== undefined}
      status={status}
      onLimitChange={(value) => saveLimit(type, value)}
    />
  )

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
          {row('ike', 'IKE', ikeContributed)}
          {row('ikze', 'IKZE', ikzeContributed)}
          <div className="h-16 bg-muted px-4 flex items-center gap-3">
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium text-foreground tracking-[-0.35px]">Self-employed</p>
              <p className="mt-0.5 text-xs text-foregroundMuted tracking-[-0.3px]">
                {official
                  ? `Raises the official IKZE limit from ${formatLimit(official.ikze)} to ${formatLimit(official.ikzeSelfEmployed)} PLN`
                  : 'The official IKZE limit is 1,5 times higher'}
              </p>
            </div>
            <Toggle checked={contributions.selfEmployed ?? false} onChange={setSelfEmployed} label="Self-employed" />
          </div>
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
