import { useCallback, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { getStore } from '@/storage/portfolioStore'
import {
  createColumnHelper,
  createSortedRowModel,
  flexRender,
  rowSortingFeature,
  tableFeatures,
  useTable,
} from '@tanstack/react-table'
import { usePortfolio } from '@/context/PortfolioContext'
import { useSettings } from '@/context/SettingsContext'
import { useHistoricalPrices } from '@/hooks/useHistoricalPrices'
import { useAccountInsight } from '@/hooks/useAccountInsight'
import { isProviderOn, isProviderSwitchedOn } from '@/services/providers'
import { getHistoryCoverage, missingHistoryMessage } from '@/domain/historyCoverage'
import { useOpenSettings } from '@/features/settings/openSettings'
import { AccountInsightPanel, type AiAvailability } from '@/features/accounts/AccountInsightPanel'
import { ChartMessage, MissingHistoryPill, NoPriceHistory, PriceHistoryLoadFailed, YahooRefusedHistory } from '@/components/charts/HistoryNotices'
import { buildChartData, rangeFlows, emptyChartMessage, rangeChange, skippedHoldingIds } from '@/components/charts/chartData'
import { getAccountValue, getHoldingValue, getHoldingPnL } from '@/domain/calculations'
import { describeTransactions, findAccountTransactions } from '@/domain/holdingDeletion'
import { formatPLN, formatPercent, formatDate, formatQuantity } from '@/utils/formatters'
import { accountNameTaken, accountPath, findAccountBySlug } from '@/domain/accountSlugs'
import { fetchAllPrices } from '@/services/market-data/priceFetcher'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/Button'
import { Modal } from '@/components/ui/Modal'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { Badge } from '@/components/ui/Badge'
import { HoldingIcon } from '@/components/ui/HoldingIcon'
import { SegmentedControl } from '@/components/ui/SegmentedControl'
import { DATE_RANGES } from '@/types'
import type { DateRange } from '@/types'
import { EmptyState } from '@/components/ui/EmptyState'
import { DropdownMenu, DropdownMenuGroup, DropdownItem, DropdownPopover } from '@/components/ui/Dropdown'
import { PortfolioAreaChart } from '@/components/charts/PortfolioAreaChart'
import { AccountFormModal } from '@/features/accounts/AccountFormModal'
import { HoldingForm, type HoldingFormValues } from '@/features/accounts/HoldingForm'
import { holdingFieldsFromForm, holdingEditFromForm } from '@/features/accounts/holdingFormSubmit'
import { HoldingSlidePanel } from '@/features/accounts/HoldingSlidePanel'
import { DeleteHoldingDialog } from '@/features/accounts/DeleteHoldingDialog'
import { ClosePositionDialog } from '@/features/accounts/ClosePositionDialog'
import { ClosedPositions } from '@/features/accounts/ClosedPositions'
import { ImportModal } from '@/features/import/ImportModal'
import type { Holding, AccountType, Snapshot } from '@/types'
import { contributionStatus } from '@/domain/contributions'
import { useOfficialLimits } from '@/hooks/useOfficialLimits'
import { ASSET_CATEGORY_LABELS } from '@/domain/assetCategories'
import {
  Synchronize,
  EditSmall,
  MoreHorizontal,
  Plus,
  ArrowBoxOut,
  Trash,
  BanknoteStack,
} from '@/generated/icons'

// TanStack's ColumnMeta is augmented with { width?, align? } in Portfolio.tsx.
// That `declare module` is global, so this file's columns get the same typing
// without re-declaring it — re-declaring would be a duplicate-identifier error.

// ─────────────────────────────────────────
// Inline stat block used in Card 2 bottom strip
// ─────────────────────────────────────────

function StatStrip({ label, valuePLN }: { label: string; valuePLN: number }) {
  const parts = formatPLN(valuePLN).split(' ')
  const amount = parts.slice(0, -1).join(' ')
  const unit = parts[parts.length - 1]
  return (
    <div className="flex flex-col gap-2 p-6 flex-1 min-w-0">
      <p className="text-sm leading-none text-accent tracking-[-0.35px]">{label}</p>
      <div className="flex items-baseline gap-1.5 leading-none">
        <span className="text-[20px] font-bold text-foreground tabular-nums" style={{ fontFeatureSettings: "'lnum' 1, 'tnum' 1" }}>
          {amount}
        </span>
        <span className="text-sm text-accent tracking-[-0.35px]">{unit}</span>
      </div>
    </div>
  )
}

// ─────────────────────────────────────────
// Per-row "more" menu
// ─────────────────────────────────────────

function HoldingMenuCell({
  holdingName,
  onEdit,
  onClosePosition,
  onDelete,
}: {
  /** Names the button: there is one per row, so "Actions" alone would be ambiguous. */
  holdingName: string
  onEdit: () => void
  onClosePosition: () => void
  onDelete: () => void
}) {
  const [open, setOpen] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const close = useCallback(() => setOpen(false), [])
  return (
    <div className="flex items-center justify-center">
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="true"
        aria-expanded={open}
        aria-label={`Actions for ${holdingName}`}
        className="flex items-center justify-center size-7 rounded-md text-accent hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
        onClick={() => setOpen((v) => !v)}
      >
        <MoreHorizontal size={16} aria-hidden="true" />
      </button>
      {/* Portalled: the table's rounded container clips its overflow, which hid the bottom row's menu. */}
      <DropdownPopover open={open} onClose={close} anchorRef={buttonRef}>
        <DropdownMenu>
          <DropdownMenuGroup>
            <DropdownItem
              type="default"
              icon={<EditSmall size={16} />}
              label="Edit"
              onClick={() => { setOpen(false); onEdit() }}
            />
            <DropdownItem
              type="default"
              icon={<BanknoteStack size={16} />}
              label="Close position"
              onClick={() => { setOpen(false); onClosePosition() }}
            />
            <DropdownItem
              type="default"
              icon={<Trash size={16} className="text-negative" />}
              label="Delete"
              onClick={() => { setOpen(false); onDelete() }}
            />
          </DropdownMenuGroup>
        </DropdownMenu>
      </DropdownPopover>
    </div>
  )
}

// ─────────────────────────────────────────
// Main page
// ─────────────────────────────────────────

// Only sorting, for the fixed "biggest value first" order.
const features = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
})
const columnHelper = createColumnHelper<typeof features, Holding>()
const NO_HOLDINGS: Holding[] = []

export function AccountDetail() {
  const { accountSlug } = useParams<{ accountSlug: string }>()
  const navigate = useNavigate()
  const {
    accounts,
    snapshots,
    transactions,
    replaceAccounts,
    applyPrices,
    updateAccount,
    deleteAccount,
    addHolding,
    updateHolding,
    splits,
  } = usePortfolio()
  const contributions = getStore().contributions
  const settings = useSettings()
  const openSettings = useOpenSettings()
  const { historicalPrices, retry: retryHistory, isRetrying } = useHistoricalPrices(accounts, settings, replaceAccounts)

  const account = findAccountBySlug(accounts, accountSlug)
  const accountId = account?.id

  // Which holdings the chart can draw with the providers that are on.
  const coverage = useMemo(
    () => getHistoryCoverage(account ? [account] : [], settings, historicalPrices, { retrying: isRetrying }),
    [account, settings, historicalPrices, isRetrying],
  )
  const missingMessage = missingHistoryMessage(coverage)

  const aiAvailability: AiAvailability = isProviderOn(settings, 'anthropic')
    ? 'on'
    : isProviderSwitchedOn(settings, 'anthropic') ? 'no-key' : 'off'

  // ── State ──────────────────────────────
  const [selectedHoldingId, setSelectedHoldingId] = useState<string | null>(null)
  const [dateRange, setDateRange] = useState<DateRange>('1Y')
  const [moreMenuOpen, setMoreMenuOpen] = useState(false)
  const moreMenuButtonRef = useRef<HTMLButtonElement>(null)
  const closeMoreMenu = useCallback(() => setMoreMenuOpen(false), [setMoreMenuOpen])
  const [editAccountOpen, setEditAccountOpen] = useState(false)
  const [addHoldingOpen, setAddHoldingOpen] = useState(false)
  const [editingHolding, setEditingHolding] = useState<Holding | null>(null)
  const [deleteAccountOpen, setDeleteAccountOpen] = useState(false)
  const [deletingHolding, setDeletingHolding] = useState<Holding | null>(null)
  const [closingHolding, setClosingHolding] = useState<Holding | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const [isRefreshing, setIsRefreshing] = useState(false)

  // ── Derived data ───────────────────────
  const accountTransactions = useMemo(
    () => transactions.filter((t) => t.accountId === accountId),
    [transactions, accountId]
  )

  // Same function deleteAccount removes them with, so the dialog's count holds.
  const deleteAccountSummary = useMemo(
    () => (accountId ? describeTransactions(findAccountTransactions(accountId, transactions)) : null),
    [transactions, accountId]
  )

  const currentValuePLN = useMemo(
    () => (account ? getAccountValue(account) : 0),
    [account]
  )

  // Synthetic cash is uninvested balance, not cost basis — exclude it from both
  // sides of the return calculation (same rule as getTotalCostBasis).
  const { costBasisPLN, investedValuePLN } = useMemo(() => {
    const invested = (account?.holdings ?? []).filter((h) => !h.isSynthetic)
    return {
      costBasisPLN: invested.reduce((s, h) => s + h.purchasePrice * h.quantity, 0),
      investedValuePLN: invested.reduce((s, h) => s + getHoldingValue(h), 0),
    }
  }, [account])

  const totalReturnPLN = investedValuePLN - costBasisPLN
  const totalReturnPct = costBasisPLN > 0 ? (totalReturnPLN / costBasisPLN) * 100 : 0

  // Map snapshots to account-specific totalValue
  const accountSnapshots: Snapshot[] = useMemo(() => {
    if (!accountId) return []
    return snapshots
      .filter((s) => s.accountValues[accountId] !== undefined)
      .map((s) => ({ ...s, totalValue: s.accountValues[accountId] }))
  }, [snapshots, accountId])

  // The chart's points, built once here so the card knows when there's nothing to draw.
  const chartInput = useMemo(
    () => ({
      snapshots: accountSnapshots,
      accounts: account ? [account] : [],
      transactions: accountTransactions,
      historicalPrices: historicalPrices ?? undefined,
      coverage,
    }),
    [accountSnapshots, account, accountTransactions, historicalPrices, coverage],
  )
  const chartData = useMemo(() => buildChartData({ ...chartInput, dateRange }), [chartInput, dateRange])
  const emptyChart = emptyChartMessage(chartData)
  // Change over the selected range, from the first point with a value to today,
  // so the label's date is where the line starts, less money moved in or out of
  // this account (a transfer to another of your accounts included). None when
  // there's no line.
  const change = useMemo(
    () => (coverage.noHistory || coverage.allFailed
      ? null
      : rangeChange(chartData, rangeFlows(chartInput.accounts, chartInput.transactions, skippedHoldingIds(coverage), chartInput.historicalPrices))),
    [chartData, coverage, chartInput],
  )
  // Keep the range picker while another range has a line, so you can switch to it.
  const otherRangeHasChart = useMemo(
    () => emptyChart !== null && DATE_RANGES.some(
      (range) => range !== dateRange && emptyChartMessage(buildChartData({ ...chartInput, dateRange: range })) === null,
    ),
    [emptyChart, chartInput, dateRange],
  )

  // IKE / IKZE: this year's limit, the official one unless another is typed in
  // (#232), and how much of it is used, worked out from all accounts of that
  // type, as Settings → Contributions shows it (#117).
  const contributionType = account?.type === 'ike' || account?.type === 'ikze' ? account.type : undefined
  const currentYear = new Date().getFullYear()
  const { limits: officialLimits } = useOfficialLimits(currentYear, contributionType !== undefined)
  const contribution = contributionType
    ? contributionStatus(accounts, transactions, contributions, contributionType, currentYear, officialLimits)
    : undefined

  // ── AI Insight ─────────────────────────
  const insight = useAccountInsight({
    account,
    costBasisPLN,
    totalReturnPLN,
    totalReturnPercent: totalReturnPct,
    currentValuePLN,
    contribution,
    settings,
  })

  // ── Table columns ──────────────────────
  const columns = useMemo(
    () => columnHelper.columns([
      columnHelper.accessor('name', {
        header: 'Instrument',
        cell: (info) => {
          const h = info.row.original
          return (
            <div className="flex items-center gap-2">
              <HoldingIcon holding={h} size={24} />
              <span className="text-sm tracking-tight text-foreground truncate">{h.name}</span>
            </div>
          )
        },
      }),

      columnHelper.accessor('category', {
        header: 'Category',
        meta: { width: 'w-28' },
        cell: (info) => <Badge variant="neutral">{ASSET_CATEGORY_LABELS[info.getValue()]}</Badge>,
      }),

      columnHelper.accessor('quantity', {
        header: 'Quantity',
        meta: { width: 'w-28', align: 'right' },
        cell: (info) => {
          const h = info.row.original
          if (h.isSynthetic) {
            const cashValue = h.quantity * h.currentPrice
            if (cashValue === 0) {
              return (
                <div className="text-right opacity-50">
                  <p className="text-sm leading-none text-accent">—</p>
                </div>
              )
            }
            const parts = formatPLN(cashValue).split(' ')
            const amount = parts.slice(0, -1).join(' ')
            return (
              <div className="flex flex-col items-end gap-1">
                <p className="text-sm leading-none text-foregroundMuted tabular-nums" style={{ fontFeatureSettings: "'lnum' 1, 'tnum' 1" }}>
                  {amount}
                </p>
                <p className="text-xs leading-none text-accent">PLN</p>
              </div>
            )
          }
          return (
            <div className="flex flex-col items-end gap-1">
              <p className="text-sm leading-none text-foregroundMuted tabular-nums" style={{ fontFeatureSettings: "'lnum' 1, 'tnum' 1" }}>
                {formatQuantity(info.getValue())}
              </p>
              <p className="text-xs leading-none text-accent">{h.category === 'stock' || h.category === 'etf' ? 'shares' : h.category === 'crypto' ? 'coins' : 'units'}</p>
            </div>
          )
        },
      }),

      columnHelper.accessor((row) => getHoldingValue(row), {
        id: 'value',
        header: 'Value',
        meta: { align: 'right' },
        cell: (info) => {
          const value = info.getValue()
          if (value === 0) {
            return (
              <div className="text-right opacity-50">
                <p className="text-sm leading-none text-accent">—</p>
              </div>
            )
          }
          const allocationPct = currentValuePLN > 0 ? (value / currentValuePLN) * 100 : 0
          return (
            <div className="flex flex-col items-end gap-1">
              <p className="text-sm leading-none font-semibold text-foreground tabular-nums whitespace-nowrap">
                {formatPLN(value)}
              </p>
              <p className="text-xs leading-none text-accent">{allocationPct.toFixed(1).replace('.', ',')}%</p>
            </div>
          )
        },
      }),

      columnHelper.accessor((row) => getHoldingPnL(row), {
        id: 'return',
        header: 'Total Return',
        meta: { align: 'right' },
        cell: (info) => {
          const h = info.row.original
          if (h.isSynthetic || h.category === 'cash') {
            return (
              <div className="text-right opacity-50">
                <p className="text-sm text-accent">—</p>
              </div>
            )
          }
          const { pnl, pnlPercent } = info.getValue()
          const color = pnl > 0 ? 'text-positive' : pnl < 0 ? 'text-negative' : 'text-accent'
          const sign = pnl > 0 ? '+' : ''
          return (
            <div className="flex flex-col items-end gap-1">
              <p className={`text-sm leading-none tabular-nums whitespace-nowrap ${color}`}>
                {sign}{formatPLN(pnl)}
              </p>
              <p className="text-xs leading-none text-accent">
                {formatPercent(pnlPercent, true, 1)}
              </p>
            </div>
          )
        },
      }),

      columnHelper.display({
        id: 'actions',
        meta: { width: 'w-14' },
        header: () => null,
        cell: (info) => {
          const h = info.row.original
          // Cash is calculated from transactions: nothing here to edit, close or delete.
          if (h.isSynthetic) return null
          return (
            <HoldingMenuCell
              holdingName={h.name}
              onEdit={() => setEditingHolding(h)}
              onClosePosition={() => setClosingHolding(h)}
              onDelete={() => setDeletingHolding(h)}
            />
          )
        },
      }),
    ]),
    [currentValuePLN, setEditingHolding, setClosingHolding, setDeletingHolding]
  )

  const table = useTable({
    features,
    data: account?.holdings ?? NO_HOLDINGS,
    columns,
    initialState: { sorting: [{ id: 'value', desc: true }] },
  })

  // ── Handlers ───────────────────────────
  const refreshingRef = useRef(false)

  async function handleRefreshPrices(target = account) {
    if (!target || refreshingRef.current) return
    refreshingRef.current = true
    setIsRefreshing(true)
    try {
      const result = await fetchAllPrices([target], settings, { forceRefresh: true })
      if (result.updates) applyPrices(result.updates)
    } finally {
      refreshingRef.current = false
      setIsRefreshing(false)
    }
  }

  function handleEditAccount(data: { name: string; type: string; notes: string }) {
    if (!account) return
    updateAccount(account.id, {
      name: data.name,
      type: data.type as AccountType,
      notes: data.notes || undefined,
    })
    setEditAccountOpen(false)
    // The page's address comes from the name: follow a rename to the new one,
    // replacing the old address so Back doesn't lead to "Account not found".
    const renamed = { ...account, name: data.name }
    const path = accountPath(renamed, accounts.map((a) => (a.id === account.id ? renamed : a)))
    if (path !== `/accounts/${accountSlug}`) navigate(path, { replace: true })
  }

  function handleAddHolding(data: HoldingFormValues) {
    if (!account) return
    const { chosenCurrency, ...fields } = holdingFieldsFromForm(data)
    addHolding(account.id, { ...fields, ...(chosenCurrency && { chosenCurrency }) })
    setAddHoldingOpen(false)
  }

  function handleEditHolding(data: HoldingFormValues) {
    if (!editingHolding || !account) return
    const edit = holdingEditFromForm(editingHolding, data)
    updateHolding(editingHolding.id, edit.patch)
    setEditingHolding(null)
    // A currency change a rescale can't follow (e.g. USD → GBP): fetch its price again,
    // and only its: the others' prices didn't change (#183).
    if (edit.needsPriceRefresh) {
      void handleRefreshPrices({ ...account, holdings: [{ ...editingHolding, ...edit.patch }] })
    }
  }

  function handleDeleteAccount() {
    if (!account) return
    deleteAccount(account.id)
    navigate('/')
  }

  // ── Guard ──────────────────────────────
  if (!account) {
    return (
      <EmptyState
        title="Account not found"
        description="This account does not exist."
        action={{ label: '← Overview', onClick: () => navigate('/') }}
      />
    )
  }

  const changeColor = !change ? '' : change.delta > 0 ? 'text-positive' : change.delta < 0 ? 'text-negative' : 'text-accent'
  const changeSign = change && change.delta > 0 ? '+' : ''

  // ── Render ─────────────────────────────
  return (
    <div className="space-y-8 mx-auto max-w-[896px] w-full">
      {/* PageHeader */}
      <PageHeader
        title={account.name}
        parent={{ name: 'Overview', to: '/' }}
        action={
          <div className="flex items-center gap-3">
            <Button
              variant="secondary"
              icon={EditSmall}
              iconPosition="left"
              onClick={() => setEditAccountOpen(true)}
            >
              Edit
            </Button>

            <div>
              <Button
                ref={moreMenuButtonRef}
                variant="secondary"
                icon={MoreHorizontal}
                iconPosition="only"
                aria-label="Account actions"
                aria-haspopup="true"
                aria-expanded={moreMenuOpen}
                onClick={() => setMoreMenuOpen((v) => !v)}
              />
              {/* The shared menu panel: Escape and a click away close it, Tab stays in it,
                  and focus goes back to the button, also from a dialog one of its items opens. */}
              <DropdownPopover open={moreMenuOpen} onClose={closeMoreMenu} anchorRef={moreMenuButtonRef}>
                <DropdownMenu>
                  <DropdownMenuGroup divider>
                    <DropdownItem
                      type="default"
                      icon={<Plus size={16} />}
                      label="Add holding"
                      onClick={() => { setMoreMenuOpen(false); setAddHoldingOpen(true) }}
                    />
                    <DropdownItem
                      type="default"
                      icon={<ArrowBoxOut size={16} />}
                      label="Import"
                      onClick={() => { setMoreMenuOpen(false); setImportOpen(true) }}
                    />
                  </DropdownMenuGroup>
                  <DropdownMenuGroup>
                    <DropdownItem
                      type="default"
                      icon={<Trash size={16} className="text-negative" />}
                      label="Delete account"
                      onClick={() => { setMoreMenuOpen(false); setDeleteAccountOpen(true) }}
                    />
                  </DropdownMenuGroup>
                </DropdownMenu>
              </DropdownPopover>
            </div>
          </div>
        }
      />

      {/* Two-card summary row */}
      <div className="flex gap-4">
        {/* Card 1: Value + Chart */}
        <div className="bg-surface border border-borderLight rounded-xl w-[440px] h-[360px] flex flex-col overflow-hidden shrink-0">
          {/* Header */}
          <div className="flex items-start gap-2 p-6 shrink-0">
            <div className="flex-1 min-w-0 flex flex-col gap-1.5 leading-none">
              <p
                className="text-[20px] font-bold text-foreground"
                style={{ fontFeatureSettings: "'lnum' 1, 'tnum' 1" }}
              >
                {formatPLN(currentValuePLN)}
              </p>
              {change && (
                <div className="flex items-center gap-1 text-sm tracking-[-0.35px] flex-wrap">
                  <span className={changeColor}>
                    {change.startEstimated ? '≈ ' : ''}{changeSign}{formatPLN(change.delta)}
                    {change.deltaPercent !== null && ` (${formatPercent(change.deltaPercent, true, 2)})`}
                  </span>
                  <span className="text-accent">
                    since {formatDate(change.sinceDate)}{change.startEstimated && ' · estimated start'}
                  </span>
                </div>
              )}
            </div>
            <button
              className={`flex items-center justify-center size-9 rounded-full text-foreground hover:bg-muted transition-colors cursor-pointer shrink-0 ${isRefreshing ? '[&_svg]:animate-spin' : ''}`}
              onClick={() => void handleRefreshPrices()}
              disabled={isRefreshing}
              aria-label="Refresh prices"
              title="Refresh prices"
            >
              <Synchronize size={20} aria-hidden="true" />
            </button>
          </div>

          {coverage.noHistory || coverage.allFailed || (emptyChart && !otherRangeHasChart) ? (
            // Nothing to draw in any range: the message takes the chart's and range picker's place.
            <div className="flex-1 min-h-0 flex items-center justify-center px-6 pb-4">
              {coverage.noHistory
                ? <NoPriceHistory off={coverage.offProviders} onOpenMarketData={() => openSettings('market-data')} />
                : coverage.allFailed
                  ? coverage.yahooRefused
                    ? <YahooRefusedHistory onOpenMarketData={() => openSettings('market-data')} />
                    : <PriceHistoryLoadFailed onRetry={retryHistory} />
                  : emptyChart && <ChartMessage title={emptyChart.title} body={emptyChart.body} />}
            </div>
          ) : (
            <>
              {/* Chart, or its message when only this range is empty */}
              <div className="relative h-[180px] shrink-0">
                {emptyChart ? (
                  <div className="h-full flex items-center justify-center px-6">
                    <ChartMessage title={emptyChart.title} body={emptyChart.body} />
                  </div>
                ) : (
                  <PortfolioAreaChart
                    snapshots={accountSnapshots}
                    accounts={[account]}
                    transactions={accountTransactions}
                    dateRange={dateRange}
                    historicalPrices={historicalPrices ?? undefined}
                    coverage={coverage}
                    chartData={chartData}
                    minimal
                  />
                )}
                {!emptyChart && missingMessage && (
                  <MissingHistoryPill message={missingMessage} className="absolute inset-x-0 bottom-0" />
                )}
              </div>

              <div className="flex items-center justify-center p-4 shrink-0">
                <SegmentedControl options={DATE_RANGES} value={dateRange} onChange={setDateRange} />
              </div>
            </>
          )}
        </div>

        {/* Card 2: AI Insight + Stats */}
        <div className="bg-surface border border-borderLight rounded-xl w-[440px] h-[360px] flex flex-col overflow-hidden shrink-0">
          {/* Insight text */}
          <div className="flex-1 p-6 overflow-y-auto min-h-0">
            <AccountInsightPanel
              availability={aiAvailability}
              summary={insight.summary}
              isLoading={insight.isLoading}
              error={insight.error}
              onOpenSettings={() => openSettings('ai-providers')}
              onRetry={insight.regenerate}
            />
          </div>

          {/* Stats strip */}
          <div className="border-t border-borderLight flex shrink-0">
            <StatStrip label="Total return" valuePLN={totalReturnPLN} />
            <div className="self-stretch border-l border-borderLight" />
            <StatStrip label="Net invested" valuePLN={costBasisPLN} />
          </div>
        </div>
      </div>

      {/* Holdings table */}
      {account.holdings.length > 0 ? (
        <div className="border border-border rounded-xl overflow-hidden">
          <table className="w-full table-fixed border-collapse">
            <thead>
              {table.getHeaderGroups().map((hg) => (
                <tr key={hg.id}>
                  {hg.headers.map((header) => {
                    const meta = header.column.columnDef.meta
                    const align = meta?.align === 'right' ? 'text-right' : 'text-left'
                    return (
                      <th
                        key={header.id}
                        className={`h-14 px-4 border-b border-borderLight text-sm font-normal text-accent tracking-[-0.35px] ${align} ${meta?.width ?? ''}`}
                      >
                        {header.isPlaceholder ? null : flexRender(header.column.columnDef.header, header.getContext())}
                      </th>
                    )
                  })}
                </tr>
              ))}
            </thead>
            <tbody>
              {table.getRowModel().rows.map((row, i) => {
                const isLast = i === table.getRowModel().rows.length - 1
                return (
                  <tr
                    key={row.id}
                    className="hover:bg-muted focus-visible:bg-muted focus-visible:outline-none transition-colors cursor-pointer"
                    tabIndex={0}
                    aria-label={`${row.original.name}, open details`}
                    onClick={() => setSelectedHoldingId(row.original.id)}
                    onKeyDown={(e) => {
                      // Keys from the ⋯ button and its portalled menu bubble here too: only the row's own count.
                      if (e.target !== e.currentTarget) return
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        setSelectedHoldingId(row.original.id)
                      }
                    }}
                  >
                    {row.getAllCells().map((cell) => {
                      const meta = cell.column.columnDef.meta
                      const align = meta?.align === 'right' ? 'text-right' : 'text-left'
                      return (
                        <td
                          key={cell.id}
                          className={`h-14 px-4 ${isLast ? '' : 'border-b border-borderLight'} ${align} ${meta?.width ?? ''}`}
                          onClick={cell.column.id === 'actions' ? (e) => e.stopPropagation() : undefined}
                        >
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </td>
                      )
                    })}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState
          title={account.closedHoldings?.length ? 'No open holdings' : 'No holdings yet'}
          description={account.closedHoldings?.length
            ? 'Everything in this account has been sold. Add a holding to start tracking it again.'
            : 'Add your first holding to start tracking this account.'}
          action={{ label: 'Add holding', onClick: () => setAddHoldingOpen(true) }}
        />
      )}

      {account.closedHoldings && account.closedHoldings.length > 0 && (
        <ClosedPositions
          holdings={account.closedHoldings}
          transactions={accountTransactions}
          splits={splits}
          onSelect={setSelectedHoldingId}
        />
      )}

      {/* Modals */}
      <AccountFormModal
        isOpen={editAccountOpen}
        onClose={() => setEditAccountOpen(false)}
        title="Edit Account"
        onSubmit={handleEditAccount}
        nameTaken={(name) => accountNameTaken(name, accounts, account.id)}
        defaultValues={{ name: account.name, type: account.type, notes: account.notes ?? '' }}
        iconId={account.iconId}
      />

      <Modal isOpen={addHoldingOpen} onClose={() => setAddHoldingOpen(false)} title="Add Holding" size="md" variant="card">
        <HoldingForm
          onSubmit={handleAddHolding}
          onCancel={() => setAddHoldingOpen(false)}
          heldTickers={new Set(account.holdings.filter((h) => !h.isSynthetic && h.category !== 'bond' && h.ticker).map((h) => h.ticker!.toUpperCase()))}
        />
      </Modal>

      {editingHolding && (
        <Modal isOpen onClose={() => setEditingHolding(null)} title="Edit Holding" size="md" variant="card">
          <HoldingForm
            onSubmit={handleEditHolding}
            onCancel={() => setEditingHolding(null)}
            defaultValues={{
              name: editingHolding.name,
              ticker: editingHolding.ticker ?? '',
              exchange: editingHolding.exchange ?? '',
              category: editingHolding.category,
              quantity: editingHolding.quantity,
              purchasePrice: editingHolding.purchasePrice,
              currentPrice: editingHolding.currentPrice,
              purchaseDate: editingHolding.purchaseDate,
              chosenCurrency: editingHolding.chosenCurrency ?? '',
            }}
            learnedCurrency={editingHolding.currency ? { currency: editingHolding.currency, source: editingHolding.currencySource } : undefined}
          />
        </Modal>
      )}

      <ConfirmDialog
        isOpen={deleteAccountOpen}
        onClose={() => setDeleteAccountOpen(false)}
        onConfirm={handleDeleteAccount}
        title="Delete Account"
        message={
          <>
            Are you sure you want to delete <span className="font-medium text-foreground">{account.name}</span>?{' '}
            {deleteAccountSummary ? (
              <>
                This will permanently remove the account, all its holdings and{' '}
                <span className="font-medium text-foreground">{deleteAccountSummary}</span>.
              </>
            ) : (
              <>This will permanently remove the account and all its holdings.</>
            )}
          </>
        }
        confirmLabel="Delete Account"
      />

      <ClosePositionDialog
        holding={closingHolding}
        isOpen={closingHolding !== null}
        onClose={() => setClosingHolding(null)}
      />

      <DeleteHoldingDialog
        holding={deletingHolding}
        isOpen={deletingHolding !== null}
        onClose={() => setDeletingHolding(null)}
      />

      <ImportModal
        isOpen={importOpen}
        onClose={() => setImportOpen(false)}
        preselectedAccountId={account.id}
      />

      <HoldingSlidePanel
        holding={
          account.holdings.find((h) => h.id === selectedHoldingId)
          ?? account.closedHoldings?.find((h) => h.id === selectedHoldingId)
          ?? null
        }
        isOpen={selectedHoldingId !== null}
        onClose={() => setSelectedHoldingId(null)}
      />
    </div>
  )
}
