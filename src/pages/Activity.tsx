import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import { isValid, parseISO } from 'date-fns'
import { useNavigationType, useSearchParams } from 'react-router-dom'
import { Button } from '@/components/ui/Button'
import { DatePickerInput } from '@/components/ui/DatePickerInput'
import type { DateRange } from '@/components/ui/DatePickerInput'
import { DropdownItem, DropdownMenuGroup } from '@/components/ui/Dropdown'
import { FilterPanel } from '@/components/ui/FilterPanel'
import { Toast } from '@/components/ui/Toast'
import { PageHeader } from '@/components/layout/PageHeader'
import { FilterItem } from '@/components/ui/FilterItem'
import { ColorDot } from '@/components/ui/ColorDot'
import { Badge } from '@/components/ui/Badge'
import { StatCard } from '@/components/ui/StatCard'
import { StatCardGroup } from '@/components/ui/StatCardGroup'
import { HoldingIcon } from '@/components/ui/HoldingIcon'
import { EmptyState } from '@/components/ui/EmptyState'
import { formatDate, formatPLNDetail, formatTooltipDate } from '@/utils/formatters'
import { loadFilters, savedChoices, saveFilters } from '@/storage/filterStorage'
import { localDate } from '@/utils/today'
import { toggled } from '@/utils/toggled'
import { transactionDay } from '@/domain/transactionDay'
import { usePortfolio } from '@/context/PortfolioContext'
import { useFilterPanel, type FilterPanelState } from '@/hooks/useFilterPanel'
import type { Account, Holding, Transaction, TransactionType } from '@/types'
import { holdingOnlyFrom } from '@/domain/holdingDeletion'
import { holdingsCheckNote } from '@/features/import/holdingsCheckApply'
import { isAdjustmentRow } from '@/importers/revolutStatementImport'
import { Quantity } from '@/components/ui/Quantity'
import { Tooltip } from '@/components/ui/Tooltip'
import { upsertSyntheticCashHolding } from '@/domain/holdings'
import {
  Trash,
  Filter, ReceiptBill, BanknoteStack, ChartBarsWide, Elements,
  ProjectsBold, ComponentsBold, Wallet2Bold, CircleInfo,
} from '@/generated/icons'

type BadgeVariant = 'positive' | 'negative' | 'warning' | 'neutral' | 'blue'

type TypeMeta = {
  label: string
  variant: BadgeVariant
}

const TYPE_META: Record<TransactionType, TypeMeta> = {
  buy:             { label: 'Buy',      variant: 'neutral'   },
  sell:            { label: 'Sell',     variant: 'neutral'   },
  deposit:         { label: 'Deposit',  variant: 'blue'      },
  withdrawal:      { label: 'Withdraw', variant: 'warning'   },
  dividend:        { label: 'Dividend', variant: 'positive'  },
  withholding_tax: { label: 'Tax',              variant: 'negative'  },
  interest:        { label: 'Interest',        variant: 'positive'  },
  interest_tax:    { label: 'Interest Tax',    variant: 'negative'  },
  fee:             { label: 'Fee',      variant: 'negative'  },
  send:            { label: 'Send',     variant: 'warning'   },
  receive:         { label: 'Receive',  variant: 'positive'  },
}

/** A holdings-check adjustment (a 0 PLN receive or send), whatever its type. */
const ADJUSTMENT_META: TypeMeta = { label: 'Adjustment', variant: 'neutral' }

type View = 'type' | 'instrument' | 'account'

const TYPE_GROUPS: { types: TransactionType[]; divider: boolean }[] = [
  { types: ['buy', 'sell'], divider: true },
  { types: ['deposit', 'withdrawal', 'dividend', 'withholding_tax', 'interest', 'interest_tax', 'fee'], divider: true },
  { types: ['send', 'receive'], divider: false },
]

const TYPES = TYPE_GROUPS.flatMap((g) => g.types)

/** The date filter from its saved days (`YYYY-MM-DD`); none if they can't be read. */
function savedRange(from: unknown, to: unknown): DateRange | undefined {
  const day = (value: unknown) => {
    const date = typeof value === 'string' ? parseISO(value) : undefined
    return date && isValid(date) ? date : undefined
  }
  const start = day(from)
  return start && { from: start, to: day(to) }
}

/** The name of the instrument a row is about. Dividends, taxes and fees keep it in the `related…` fields. */
const instrumentName = (t: Transaction) => t.instrument ?? t.relatedInstrument
const instrumentTicker = (t: Transaction) => (t.ticker ?? t.relatedTicker)?.toUpperCase()

/**
 * What the Instrument filter lists each row under: its ticker, or else the
 * ticker another row of the same name has, or else the name. Rows about no
 * instrument (deposits, interest on cash) are absent.
 */
function instrumentKeys(transactions: Transaction[]): Map<string, string> {
  const tickerOf = new Map<string, string>()
  for (const t of transactions) {
    const name = instrumentName(t)?.toLowerCase()
    const ticker = instrumentTicker(t)
    if (name && ticker && !tickerOf.has(name)) tickerOf.set(name, ticker)
  }
  const keys = new Map<string, string>()
  for (const t of transactions) {
    const name = instrumentName(t)
    const key = instrumentTicker(t) ?? (name && (tickerOf.get(name.toLowerCase()) ?? name))
    if (key) keys.set(t.id, key)
  }
  return keys
}

type ActivityFilterPanelProps = {
  panel: FilterPanelState<View>
  typeFilter: Set<TransactionType>
  onTypeChange: (v: Set<TransactionType>) => void
  accountFilter: string
  onAccountChange: (v: string) => void
  accountOptions: { value: string; label: string }[]
  instrumentFilter: Set<string>
  onInstrumentChange: (v: Set<string>) => void
  instrumentOptions: string[]
}

function ActivityFilterPanel({
  panel,
  typeFilter, onTypeChange,
  accountFilter, onAccountChange, accountOptions,
  instrumentFilter, onInstrumentChange, instrumentOptions,
}: ActivityFilterPanelProps) {
  const { view, search, setSearch } = panel

  function toggleType(type: TransactionType) {
    onTypeChange(toggled(typeFilter, type))
  }

  function toggleInstrument(key: string) {
    onInstrumentChange(toggled(instrumentFilter, key))
  }

  return (
    <FilterPanel
      panel={panel}
      align="center"
      menu={[
        { view: 'type', icon: <ProjectsBold size={16} />, label: 'Type' },
        { view: 'instrument', icon: <ComponentsBold size={16} />, label: 'Instrument' },
        { view: 'account', icon: <Wallet2Bold size={16} />, label: 'Account' },
      ]}
    >
      {view === 'type' && (
        <>
          <DropdownMenuGroup divider>
            <DropdownItem type="search" placeholder="Filter..." value={search} onChange={setSearch} autoFocus />
          </DropdownMenuGroup>
          {TYPE_GROUPS.map((group, i) => {
            const items = group.types
              .filter(t => !search || TYPE_META[t].label.toLowerCase().includes(search.toLowerCase()))
            if (items.length === 0) return null
            return (
              <DropdownMenuGroup key={i} divider={group.divider && i < TYPE_GROUPS.length - 1}>
                {items.map(t => (
                  <DropdownItem
                    key={t}
                    type="checkbox"
                    label={TYPE_META[t].label}
                    checked={typeFilter.has(t)}
                    onChange={() => toggleType(t)}
                  />
                ))}
              </DropdownMenuGroup>
            )
          })}
        </>
      )}

      {view === 'instrument' && (
        <>
          <DropdownMenuGroup divider>
            <DropdownItem type="search" placeholder="Filter..." value={search} onChange={setSearch} autoFocus />
          </DropdownMenuGroup>
          <DropdownMenuGroup>
            {instrumentOptions
              .filter(k => !search || k.toLowerCase().includes(search.toLowerCase()))
              .map(k => (
                <DropdownItem
                  key={k}
                  type="checkbox"
                  label={k}
                  checked={instrumentFilter.has(k)}
                  onChange={() => toggleInstrument(k)}
                />
              ))}
          </DropdownMenuGroup>
        </>
      )}

      {view === 'account' && (
        <DropdownMenuGroup>
          {accountOptions
            .filter(o => o.value !== 'all')
            .map(o => (
              <DropdownItem
                key={o.value}
                type="radio"
                label={o.label}
                checked={accountFilter === o.value}
                onChange={() => onAccountChange(accountFilter === o.value ? 'all' : o.value)}
              />
            ))}
        </DropdownMenuGroup>
      )}
    </FilterPanel>
  )
}

export function Activity() {
  const { transactions, accounts, deleteTransaction, deleteHolding, setTransactions, replaceAccounts } = usePortfolio()

  const noTransactions = transactions.length === 0
  const { panel, filterButtonRef, toggleFilter, openFilterAt, removeFilter } = useFilterPanel<View>({ disabled: noTransactions })

  // ── Delete with undo ─────────────────
  // deleteHolding cascades to the transactions that belong to the holding
  // (dividends, taxes, …), so undo restores pre-delete snapshots of both stores
  // rather than re-adding just the one deleted row.
  const [undoTransaction, setUndoTransaction] = useState<Transaction | null>(null)
  const [undoSnapshot, setUndoSnapshot] = useState<{ transactions: Transaction[]; accounts: Account[] | null } | null>(null)

  function handleDelete(t: Transaction) {
    const orphan = holdingOnlyFrom(t, accounts, transactions)
    setUndoTransaction(t)
    setUndoSnapshot({ transactions, accounts: orphan ? accounts : null })
    deleteTransaction(t.id)
    if (orphan) deleteHolding(orphan.id)
    setToast({ open: true, message: orphan ? 'Transaction and holding deleted' : 'Transaction deleted' })
  }

  function handleUndoDelete() {
    if (!undoSnapshot || !undoTransaction) return
    setTransactions(undoSnapshot.transactions)
    // Recalculate Cash from the restored log, as deleting did, so it doesn't
    // wait for the next load to catch up.
    replaceAccounts(upsertSyntheticCashHolding(
      undoSnapshot.accounts ?? accounts,
      undoSnapshot.transactions,
      undoTransaction.accountId,
    ))
    setUndoTransaction(null)
    setUndoSnapshot(null)
  }

  // ── Toast ─────────────────────────────
  const [toast, setToast] = useState<{ open: boolean; message: string }>({
    open: false,
    message: '',
  })

  // accountId → name
  const accountNames = useMemo(() => {
    const map: Record<string, string> = {}
    for (const acc of accounts) map[acc.id] = acc.name
    return map
  }, [accounts])

  const accountOptions = useMemo(() => [
    { value: 'all', label: 'All Accounts' },
    ...accounts.map(acc => ({ value: acc.id, label: acc.name })),
  ], [accounts])

  const instrumentKeyOf = useMemo(() => instrumentKeys(transactions), [transactions])
  const instrumentOptions = useMemo(() => [...new Set(instrumentKeyOf.values())].sort(), [instrumentKeyOf])

  // ── Filter state ──────────────────────
  // `?account=<id>` presets the account filter (the Cash panel links here);
  // an unknown ID is ignored. Changing or clearing the filter updates the
  // parameter in place, so a reload doesn't bring back a cleared filter.
  const [searchParams, setSearchParams] = useSearchParams()
  const navigationType = useNavigationType()
  // Starts from the filters last used in this tab. A link to an account shows
  // all of its activity, so it replaces them; a refresh or Back (POP) at that
  // same account keeps them.
  const [initial] = useState((): Record<string, unknown> & { account: string } => {
    const isAccount = (id: unknown) => accounts.some((a) => a.id === id)
    const preset = searchParams.get('account')
    const saved = loadFilters('activity')
    if (preset && isAccount(preset) && (navigationType !== 'POP' || saved.account !== preset)) return { account: preset }
    return { ...saved, account: isAccount(saved.account) ? String(saved.account) : 'all' }
  })
  const [accountFilter, setAccountFilterState] = useState<string>(initial.account)
  const setAccountFilter = useCallback((value: string) => {
    setAccountFilterState(value)
    const wanted = value === 'all' ? null : value
    if (searchParams.get('account') === wanted) return
    const next = new URLSearchParams(searchParams)
    if (wanted === null) next.delete('account')
    else next.set('account', wanted)
    setSearchParams(next, { replace: true })
  }, [searchParams, setSearchParams])
  const [typeFilter, setTypeFilter] = useState(() => savedChoices(initial.types, TYPES))
  const [instrumentFilter, setInstrumentFilter] = useState(() => savedChoices(initial.instruments, instrumentOptions))
  const [dateRange, setDateRange] = useState(() => savedRange(initial.from, initial.to))
  useEffect(() => {
    saveFilters('activity', {
      account: accountFilter,
      types: [...typeFilter],
      instruments: [...instrumentFilter],
      from: dateRange?.from && localDate(dateRange.from),
      to: dateRange?.to && localDate(dateRange.to),
    })
  }, [accountFilter, typeFilter, instrumentFilter, dateRange])

  // Holding lookup by ticker / name for HoldingIcon.
  // Name entries prefer holdings that have a ticker set, so a no-ticker duplicate
  // (e.g. same stock imported via eMakler into a second account) never shadows
  // a ticker-bearing holding from an earlier account.
  // Closed holdings fill in last, only for keys no open holding has, so a sold
  // position's rows keep their icon without shadowing a current holding.
  const holdingByKey = useMemo(() => {
    const map = new Map<string, Holding>()
    for (const acc of accounts) {
      for (const h of acc.holdings) {
        if (h.ticker) map.set(h.ticker.toUpperCase(), h)
        const nameKey = h.name.toLowerCase()
        if (!map.has(nameKey) || !map.get(nameKey)!.ticker) {
          map.set(nameKey, h)
        }
      }
    }
    for (const h of accounts.flatMap((a) => a.closedHoldings ?? [])) {
      if (h.ticker && !map.has(h.ticker.toUpperCase())) map.set(h.ticker.toUpperCase(), h)
      if (!map.has(h.name.toLowerCase())) map.set(h.name.toLowerCase(), h)
    }
    return map
  }, [accounts])

  const typeStackItems = [...typeFilter].map((t) => <ColorDot key={t} variant={TYPE_META[t].variant} size={12} />)

  const instrumentStackItems = useMemo(() =>
    [...instrumentFilter].map(key => {
      const holding = holdingByKey.get(key) ?? holdingByKey.get(key.toLowerCase()) ?? null
      return holding
        ? <HoldingIcon key={key} holding={holding} size={12} />
        : <div key={key} className="size-3 rounded-full bg-neutral" />
    }),
  [instrumentFilter, holdingByKey])

  // ── Filtered rows ─────────────────────
  const filteredRows = useMemo(() => {
    return [...transactions]
      .filter(t => {
        if (typeFilter.size > 0 && !typeFilter.has(t.type)) return false
        if (accountFilter !== 'all' && t.accountId !== accountFilter) return false
        if (instrumentFilter.size > 0) {
          const key = instrumentKeyOf.get(t.id)
          if (!key || !instrumentFilter.has(key)) return false
        }
        // By the stored day, both forms alike ("2026-02-10" and "2026-02-10T23:30:00.000Z").
        if (dateRange?.from && transactionDay(t) < localDate(dateRange.from)) return false
        if (dateRange?.to && transactionDay(t) > localDate(dateRange.to)) return false
        return true
      })
      .sort((a, b) => b.date.localeCompare(a.date))
  }, [transactions, typeFilter, accountFilter, instrumentFilter, instrumentKeyOf, dateRange])

  // ── Summary (reflects filtered rows) ──
  const summary = useMemo(() => {
    let dividendsGross = 0, withholdingTax = 0, interestTax = 0, fees = 0, invested = 0
    for (const t of filteredRows) {
      switch (t.type) {
        case 'dividend':        dividendsGross += t.amountPLN; break
        case 'withholding_tax': withholdingTax += t.amountPLN; break
        case 'interest_tax':    interestTax    += t.amountPLN; break
        case 'fee':             fees           += t.amountPLN; break
        // Invested = capital deployed across the filtered rows: buys add (cash
        // out, amountPLN < 0) and sells return (cash in, amountPLN > 0), so
        // negating amountPLN gives net capital put to work. A pure per-row sum,
        // so it tracks every filter, type included. This is an activity-flow
        // figure — distinct from Overview's holdings cost-basis "Net invested".
        case 'buy':
        case 'sell':            invested       -= t.amountPLN; break
      }
      // A trade's own fee (Close position) is already inside its amount; it is
      // counted here as well only because this card lists fees, not cash flow.
      if (t.type !== 'fee' && t.feePLN) fees -= t.feePLN
    }
    return {
      feesAndTaxes: fees + withholdingTax + interestTax,
      dividendsNet: dividendsGross + withholdingTax,
      invested,
    }
  }, [filteredRows])

  const hasActiveFilters =
    typeFilter.size > 0 || accountFilter !== 'all' || instrumentFilter.size > 0 || dateRange !== undefined

  return (
    <div className="mx-auto max-w-[896px] w-full">
      <PageHeader
        title="Activity"
        action={
          <>
            {hasActiveFilters && (() => {
              const badges = [
                typeFilter.size > 0 && (
                  <FilterItem
                    key="type"
                    label="Type"
                    values={[...typeFilter].map(t => TYPE_META[t].label)}
                    valueLabel="types"
                    stackItems={typeStackItems}
                    onRemove={() => removeFilter(() => setTypeFilter(new Set()))}
                    onEdit={el => openFilterAt('type', el)}
                  />
                ),
                accountFilter !== 'all' && (
                  <FilterItem
                    key="account"
                    label="Account"
                    values={[accountOptions.find(o => o.value === accountFilter)?.label ?? accountFilter]}
                    valueLabel="account"
                    onRemove={() => removeFilter(() => setAccountFilter('all'))}
                    onEdit={el => openFilterAt('account', el)}
                  />
                ),
                instrumentFilter.size > 0 && (
                  <FilterItem
                    key="instrument"
                    label="Instrument"
                    values={[...instrumentFilter]}
                    valueLabel="instruments"
                    stackItems={instrumentStackItems}
                    onRemove={() => removeFilter(() => setInstrumentFilter(new Set()))}
                    onEdit={el => openFilterAt('instrument', el)}
                  />
                ),
              ].filter(Boolean) as React.ReactElement[]
              return (
                <div className="flex items-center gap-2">
                  {badges.map((badge, i) => (
                    <Fragment key={badge.key}>
                      {badge}
                      {i < badges.length - 1 && (
                        <span className="text-sm text-accent select-none">·</span>
                      )}
                    </Fragment>
                  ))}
                </div>
              )
            })()}
            <Button
              ref={filterButtonRef}
              variant="secondary"
              iconPosition="only"
              icon={Filter}
              disabled={noTransactions}
              onClick={toggleFilter}
              aria-label="Filter transactions"
            />
            <DatePickerInput
              value={dateRange}
              onChange={setDateRange}
              showPanel
              placeholder="All Time"
              disabled={noTransactions}
            />
          </>
        }
      />

      <ActivityFilterPanel
        panel={panel}
        typeFilter={typeFilter}
        onTypeChange={setTypeFilter}
        accountFilter={accountFilter}
        onAccountChange={setAccountFilter}
        accountOptions={accountOptions}
        instrumentFilter={instrumentFilter}
        onInstrumentChange={setInstrumentFilter}
        instrumentOptions={instrumentOptions}
      />

      <div className="mb-6">
        <StatCardGroup>
          {/* A cost, shown without its minus: the label says what it is. */}
          <StatCard label="Fees & Taxes" value={Math.abs(summary.feesAndTaxes)} icon={<ReceiptBill size={16} className="text-accent" />} />
          <StatCard label="Dividends earned" value={summary.dividendsNet} icon={<BanknoteStack size={16} className="text-accent" />} />
          <StatCard label="Invested" value={summary.invested} icon={<ChartBarsWide size={16} className="text-accent" />} />
          <StatCard label="Activities" value={filteredRows.length} icon={<Elements size={16} className="text-accent" />} isCount />
        </StatCardGroup>
      </div>

      <div className="border border-border rounded-xl overflow-hidden">
        <table className="w-full table-fixed text-sm">
          <thead>
            <tr className="h-14">
              <th className="w-[120px] text-left px-4 py-2 text-sm font-normal tracking-tight text-accent">Date</th>
              <th className="w-[120px] text-left px-4 py-2 text-sm font-normal tracking-tight text-accent">Type</th>
              <th className="text-left px-4 py-2 text-sm font-normal tracking-tight text-accent">Instrument</th>
              <th className="w-[120px] text-left px-4 py-2 text-sm font-normal tracking-tight text-accent">Account</th>
              <th className="w-[120px] text-right px-4 py-2 text-sm font-normal tracking-tight text-accent">Quantity</th>
              <th className="text-right pl-4 pr-0 py-2 text-sm font-normal tracking-tight text-accent">Amount</th>
              <th className="w-14 px-4 py-2" />
            </tr>
          </thead>
          <tbody>
            {filteredRows.length === 0 ? (
              <tr>
                <td colSpan={7} className="p-0">
                  <EmptyState
                    title={transactions.length === 0 ? 'No transactions yet' : 'No transactions match filters'}
                    description={transactions.length === 0
                      ? 'Import your transaction history to see it here.'
                      : 'Try changing or clearing the filters above.'}
                  />
                </td>
              </tr>
            ) : (
              filteredRows.map(t => {
                // The Revolut statement's 0 PLN rows that bring a coin in line read as what they are.
                const meta = isAdjustmentRow(t) ? ADJUSTMENT_META : TYPE_META[t.type]
                const instrument = instrumentName(t)
                const note = holdingsCheckNote(t)
                const ticker = instrumentTicker(t)
                const holding = (ticker && holdingByKey.get(ticker))
                  ?? (instrument && holdingByKey.get(instrument.toLowerCase()))
                  ?? null
                const amountColor =
                  t.amountPLN > 0 ? 'text-positive'
                  : t.amountPLN < 0 ? 'text-negative'
                  : 'text-accent'

                return (
                  <tr
                    key={t.id}
                    className="border-t border-borderLight hover:bg-muted transition-colors group h-14"
                  >
                    <td className="w-[120px] px-4 py-2 text-sm tracking-tight text-foregroundMuted whitespace-nowrap">
                      {formatTooltipDate(transactionDay(t))}
                    </td>
                    <td className="w-[120px] px-4 py-2">
                      <Badge variant={meta.variant}>{meta.label}</Badge>
                    </td>
                    <td className="px-4 py-2">
                      {instrument ? (
                        <div className="flex items-center gap-2">
                          {holding && (
                            <span className="relative flex shrink-0">
                              <HoldingIcon holding={holding} size={24} />
                              {note && <NoteBadge note={note} />}
                            </span>
                          )}
                          {!holding && note && <NoteBadge note={note} inline />}
                          <span className="text-sm tracking-tight text-foreground truncate max-w-[160px]">
                            {instrument}
                          </span>
                        </div>
                      ) : (
                        <span className="opacity-50 dark:opacity-100">—</span>
                      )}
                    </td>
                    <td className="w-[120px] px-4 py-2 text-sm tracking-tight text-foregroundMuted truncate">
                      {accountNames[t.accountId] ?? t.accountId}
                    </td>
                    <td className="w-[120px] px-4 py-2 text-right text-sm tracking-tight text-foregroundMuted tabular-nums lining-nums" style={{ fontFeatureSettings: "'lnum' 1, 'tnum' 1" }}>
                      {t.quantity != null ? <Quantity value={t.quantity} /> : <span className="opacity-50 dark:opacity-100">—</span>}
                    </td>
                    <td className="pl-4 pr-0 py-2 text-right whitespace-nowrap">
                      <span
                        className={`text-sm font-medium tracking-tight tabular-nums lining-nums ${amountColor}`}
                      >
                        {t.amountPLN > 0 ? '+' : ''}{formatPLNDetail(t.amountPLN)}
                      </span>
                      {t.feePLN ? (
                        <span
                          className="block text-xs leading-none mt-1 text-accent tabular-nums lining-nums"
                        >
                          after {formatPLNDetail(t.feePLN)} fee
                        </span>
                      ) : null}
                    </td>
                    <td className="w-14 px-4 py-2">
                      <div className="flex items-center justify-center">
                        <button
                          onClick={() => handleDelete(t)}
                          className="opacity-0 group-hover:opacity-100 focus:opacity-100 text-accent hover:text-negative transition-all cursor-pointer"
                          // One per row: say which transaction, e.g. "Delete Buy, Demo Equity Fund, 2 Jan 2026"
                          // (the account stands in for the instrument on cash rows).
                          aria-label={`Delete ${meta.label}, ${instrument ?? accountNames[t.accountId] ?? t.accountId}, ${formatDate(transactionDay(t))}`}
                        >
                          <Trash size={14} aria-hidden="true" />
                        </button>
                      </div>
                    </td>
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </div>

      <Toast
        isOpen={toast.open}
        onClose={() => { setToast(s => ({ ...s, open: false })); setUndoTransaction(null); setUndoSnapshot(null) }}
        message={toast.message}
        onUndo={undoTransaction ? handleUndoDelete : undefined}
      />
    </div>
  )
}

/**
 * The note on a row the holdings check added: a small info badge over the
 * corner of the instrument's icon, with the note in a tooltip on hover and
 * keyboard focus. Its ring takes the row's background, so it reads as cut out
 * of the icon. `inline` places it in the row when there is no icon.
 */
function NoteBadge({ note, inline = false }: { note: string; inline?: boolean }) {
  return (
    <span className={inline ? 'flex shrink-0' : 'absolute left-4 top-4 flex'}>
      {/* The badge sits 16 px into the icon: 24 px clears the icon by 8, as designed. */}
      <Tooltip label={note} variant="message" ariaLabel="Note" offset={inline ? 6 : 24} className="rounded-full focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent">
        <span className="flex size-3.5 items-center justify-center rounded-full border border-background bg-muted p-px group-hover:border-muted">
          <CircleInfo size={10} className="text-accent" aria-hidden="true" />
        </span>
      </Tooltip>
    </span>
  )
}
