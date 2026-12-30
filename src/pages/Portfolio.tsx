import { useEffect, useMemo, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { FilterItem } from '@/components/ui/FilterItem'
import { DropdownItem, DropdownMenuGroup } from '@/components/ui/Dropdown'
import { FilterPanel } from '@/components/ui/FilterPanel'
import {
  createColumnHelper,
  flexRender,
  tableFeatures,
  useTable,
  type CellData,
  type RowData,
  type TableFeatures,
} from '@tanstack/react-table'
import { usePortfolio } from '@/context/PortfolioContext'
import { useSettings } from '@/context/SettingsContext'
import { useFilterPanel, type FilterPanelState } from '@/hooks/useFilterPanel'
import { ASSET_CATEGORY_LABELS, assetCategoryOptions } from '@/domain/assetCategories'
import { getCategoryAllocation, getGroupDrift, getHoldingValue, getTotalReturn, getTotalValue } from '@/domain/calculations'
import { loadFilters, savedChoices, saveFilters } from '@/storage/filterStorage'
import { colors } from '@/utils/tokens'
import { formatPLN, formatPercent } from '@/utils/formatters'
import { toggled } from '@/utils/toggled'
import { AllocationDonut } from '@/components/charts/AllocationDonut'
import { InlineAlert } from '@/components/ui/InlineAlert'
import { PageHeader } from '@/components/layout/PageHeader'
import { Badge } from '@/components/ui/Badge'
import { HoldingIcon } from '@/components/ui/HoldingIcon'
import { Quantity } from '@/components/ui/Quantity'
import { EmptyState } from '@/components/ui/EmptyState'
import { HoldingSlidePanel } from '@/features/accounts/HoldingSlidePanel'
import type { AssetCategory, Holding, Transaction } from '@/types'
import { Coins, ComponentsBold, Filter, PercentCircle, ProjectsBold, Wallet2Bold } from '@/generated/icons'
import { IconSwap } from '@/components/ui/IconSwap'

declare module '@tanstack/react-table' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface ColumnMeta<TFeatures extends TableFeatures, TData extends RowData, TValue extends CellData = CellData> {
    width?: string
    align?: 'left' | 'right'
  }
}

const GROUP_COLORS: Record<string, string> = {
  bonds:  colors.chartGroupBonds,
  equity: colors.chartGroupEquity,
  cash:   colors.chartGroupCash,
  crypto: colors.chartGroupCrypto,
}
const FALLBACK_GROUP_COLOR = colors.chartGroupCash

type FlatHolding = Holding & {
  accountName: string
}

// Shows the rows as they are: no sorting, filtering or other table features.
const features = tableFeatures({})
const columnHelper = createColumnHelper<typeof features, FlatHolding>()

function buildColumns(transactions: Transaction[]) {
  return columnHelper.columns([
    columnHelper.accessor('name', {
      header: 'Instrument',
      cell: (info) => {
        const holding = info.row.original
        return (
          <div className="flex items-center gap-2">
            <HoldingIcon holding={holding} size={24} />
            <span className="text-sm tracking-tight text-foreground truncate">
              {info.getValue()}
            </span>
          </div>
        )
      },
    }),

    columnHelper.accessor('accountName', {
      header: 'Account',
      meta: { width: 'w-32' },
      cell: (info) => (
        <span className="text-sm tracking-tight text-foregroundMuted truncate">
          {info.getValue()}
        </span>
      ),
    }),

    columnHelper.accessor('category', {
      header: 'Category',
      meta: { width: 'w-32' },
      cell: (info) => <Badge variant="neutral">{ASSET_CATEGORY_LABELS[info.getValue()]}</Badge>,
    }),

    columnHelper.accessor('quantity', {
      header: 'Quantity',
      meta: { width: 'w-24', align: 'right' },
      cell: (info) => {
        const holding = info.row.original
        const qty = holding.category === 'cash'
          ? Math.round(getHoldingValue(holding))
          : info.getValue()
        return (
          <span
            className="text-sm tracking-tight text-foregroundMuted tabular-nums lining-nums"
          >
            <Quantity value={qty} />
          </span>
        )
      },
    }),

    columnHelper.accessor(
      (row) => getHoldingValue(row),
      {
        id: 'value',
        header: 'Value',
        meta: { width: 'w-32', align: 'right' },
        cell: (info) => {
          const value = info.getValue()
          return (
            <span
              className="text-sm font-medium tracking-tight tabular-nums lining-nums text-foreground"
            >
              {formatPLN(value)}
            </span>
          )
        },
      }
    ),

    columnHelper.accessor(
      (row) => getTotalReturn(row, transactions).totalPLN,
      {
        id: 'totalReturn',
        header: 'Total Return',
        meta: { width: 'w-32', align: 'right' },
        cell: (info) => {
          const holding = info.row.original
          const { totalPLN } = getTotalReturn(holding, transactions)
          if ((!holding.isSynthetic && holding.currentPrice === holding.purchasePrice) || totalPLN === 0) {
            return (
              <div className="opacity-50">
                <span className="text-sm tracking-tight text-accent">—</span>
              </div>
            )
          }
          const colorClass = totalPLN > 0 ? 'text-positive' : 'text-negative'
          const sign = totalPLN > 0 ? '+' : ''
          return (
            <span
              className={`text-sm font-medium tracking-tight tabular-nums lining-nums ${colorClass}`}
            >
              {sign}{formatPLN(totalPLN)}
            </span>
          )
        },
      }
    ),
  ])
}

type FilterView = 'category' | 'instrument' | 'account'

type PortfolioFilterPanelProps = {
  panel: FilterPanelState<FilterView>
  categoryFilter: Set<AssetCategory>
  onCategoryChange: (v: Set<AssetCategory>) => void
  instrumentFilter: Set<string>
  onInstrumentChange: (v: Set<string>) => void
  instrumentOptions: string[]
  accountFilter: string
  onAccountChange: (v: string) => void
  accountOptions: { value: string; label: string }[]
}

const CATEGORY_OPTIONS = assetCategoryOptions()

function PortfolioFilterPanel({
  panel,
  categoryFilter, onCategoryChange,
  instrumentFilter, onInstrumentChange, instrumentOptions,
  accountFilter, onAccountChange, accountOptions,
}: PortfolioFilterPanelProps) {
  const { view, search, setSearch } = panel

  const allAccountOptions = [{ value: 'all', label: 'All Accounts' }, ...accountOptions]

  function toggleCategory(value: AssetCategory) {
    onCategoryChange(toggled(categoryFilter, value))
  }

  function toggleInstrument(name: string) {
    onInstrumentChange(toggled(instrumentFilter, name))
  }

  return (
    <FilterPanel
      panel={panel}
      align="right"
      menu={[
        { view: 'category', icon: <ProjectsBold size={16} />, label: 'Category' },
        { view: 'instrument', icon: <ComponentsBold size={16} />, label: 'Instrument' },
        { view: 'account', icon: <Wallet2Bold size={16} />, label: 'Account' },
      ]}
    >
      {view === 'category' && (
        <DropdownMenuGroup>
          {CATEGORY_OPTIONS.map((o) => (
            <DropdownItem
              key={o.value}
              type="checkbox"
              label={o.label}
              checked={categoryFilter.has(o.value)}
              onChange={() => toggleCategory(o.value)}
            />
          ))}
        </DropdownMenuGroup>
      )}

      {view === 'instrument' && (
        <>
          <DropdownMenuGroup divider>
            <DropdownItem
              type="search"
              placeholder="Filter..."
              value={search}
              onChange={setSearch}
              autoFocus
            />
          </DropdownMenuGroup>
          <DropdownMenuGroup>
            {instrumentOptions
              .filter((name) => !search || name.toLowerCase().includes(search.toLowerCase()))
              .map((name) => (
                <DropdownItem
                  key={name}
                  type="checkbox"
                  label={name}
                  checked={instrumentFilter.has(name)}
                  onChange={() => toggleInstrument(name)}
                />
              ))}
          </DropdownMenuGroup>
        </>
      )}

      {view === 'account' && (
        <DropdownMenuGroup>
          {allAccountOptions.map((o) => (
            <DropdownItem
              key={o.value}
              type="radio"
              label={o.label}
              checked={accountFilter === o.value}
              onChange={() => onAccountChange(o.value)}
              name="portfolio-account"
              value={o.value}
            />
          ))}
        </DropdownMenuGroup>
      )}
    </FilterPanel>
  )
}

export function Portfolio() {
  const { accounts, transactions } = usePortfolio()
  const settings = useSettings()

  // Filter panel
  const { panel, filterButtonRef, toggleFilter, openFilterAt, removeFilter } = useFilterPanel<FilterView>()

  // Columns — rebuilt when transactions change
  const columns = useMemo(() => buildColumns(transactions), [transactions])

  const [selectedHoldingId, setSelectedHoldingId] = useState<string | null>(null)

  const flatHoldings: FlatHolding[] = useMemo(() => {
    const result: FlatHolding[] = []
    for (const account of accounts) {
      for (const holding of account.holdings) {
        result.push({
          ...holding,
          accountName: account.name,
        })
      }
    }
    return result
  }, [accounts])

  const instrumentOptions = useMemo(() => {
    const seen = new Set<string>()
    return flatHoldings
      .filter((h) => { if (seen.has(h.name)) return false; seen.add(h.name); return true })
      .map((h) => h.name)
  }, [flatHoldings])

  // Filters, starting from the ones last used in this tab
  const [saved] = useState(() => loadFilters('portfolio'))
  const [accountFilter, setAccountFilter] = useState<string>(() => accounts.find((a) => a.id === saved.account)?.id ?? 'all')
  const [categoryFilter, setCategoryFilter] = useState(() => savedChoices(saved.categories, CATEGORY_OPTIONS.map((o) => o.value)))
  const [instrumentFilter, setInstrumentFilter] = useState(() => savedChoices(saved.instruments, instrumentOptions))
  useEffect(() => {
    saveFilters('portfolio', { account: accountFilter, categories: [...categoryFilter], instruments: [...instrumentFilter] })
  }, [accountFilter, categoryFilter, instrumentFilter])

  // Allocation of the accounts shown. Targets are for the whole portfolio, so one
  // account on its own isn't compared with them.
  const hasAccountFilter = accountFilter !== 'all'
  const shownAccounts = useMemo(
    () => (accountFilter === 'all' ? accounts : accounts.filter((a) => a.id === accountFilter)),
    [accounts, accountFilter]
  )
  const categoryAllocation = useMemo(() => getCategoryAllocation(shownAccounts), [shownAccounts])
  const shownValue = useMemo(() => getTotalValue(shownAccounts), [shownAccounts])
  const [showAsPercent, setShowAsPercent] = useState(false)

  const groupDrift = useMemo(
    () => getGroupDrift(settings.allocationGroups, categoryAllocation),
    [settings.allocationGroups, categoryAllocation]
  )

  const driftItems = useMemo(
    () => (hasAccountFilter ? [] : groupDrift)
      .filter((d) => Math.abs(d.drift) > settings.rebalancingThreshold)
      .map((d) => ({ label: d.group.name, drift: d.drift })),
    [groupDrift, hasAccountFilter, settings.rebalancingThreshold]
  )

  const donutGroups = useMemo(
    () => groupDrift
      .filter(({ current }) => current > 0)
      .map(({ group, current }) => ({
        name: group.name,
        value: current,
        color: GROUP_COLORS[group.id] ?? FALLBACK_GROUP_COLOR,
      })),
    [groupDrift]
  )

  // Apply filters, sorted by value descending
  const filteredHoldings = useMemo(() => {
    return flatHoldings
      .filter((h) => {
        if (getHoldingValue(h) === 0) return false
        if (accountFilter !== 'all' && h.accountId !== accountFilter) return false
        if (categoryFilter.size > 0 && !categoryFilter.has(h.category)) return false
        if (instrumentFilter.size > 0 && !instrumentFilter.has(h.name)) return false
        return true
      })
      .sort((a, b) => getHoldingValue(b) - getHoldingValue(a))
  }, [flatHoldings, accountFilter, categoryFilter, instrumentFilter])

  const accountOptions = useMemo(() => {
    return accounts.map((a) => ({
      value: a.id,
      label: a.name,
    }))
  }, [accounts])

  // TanStack Table instance
  const table = useTable({
    features,
    data: filteredHoldings,
    columns,
  })

  function handleRowClick(holding: FlatHolding) {
    setSelectedHoldingId(holding.id)
  }

  // Keep selected holding in sync with context (picks up edits made inside the panel)
  const liveSelectedHolding = selectedHoldingId
    ? accounts.flatMap((a) => a.holdings).find((h) => h.id === selectedHoldingId) ?? null
    : null

  const hasCategoryFilter = categoryFilter.size > 0
  const hasInstrumentFilter = instrumentFilter.size > 0

  // No holdings at all
  if (flatHoldings.length === 0) {
    return (
      <div className="mx-auto max-w-[896px] w-full">
        <PageHeader
          title="Portfolio"
          action={
            <Button
              variant="secondary"
              iconPosition="only"
              icon={Filter}
              disabled
              aria-label="Filter holdings"
            />
          }
        />
        <EmptyState
          title="No holdings yet"
          description="Add holdings to your accounts to see them here as a unified list."
        />
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-[896px] w-full">
      <PageHeader
        title="Portfolio"
        action={
          <>
            {hasCategoryFilter && (
              <FilterItem
                label="Category"
                values={[...categoryFilter].map((c) => ASSET_CATEGORY_LABELS[c])}
                valueLabel="categories"
                onRemove={() => removeFilter(() => setCategoryFilter(new Set()))}
                onEdit={(el) => openFilterAt('category', el)}
              />
            )}
            {hasInstrumentFilter && (
              <FilterItem
                label="Instrument"
                values={[...instrumentFilter]}
                valueLabel="instruments"
                onRemove={() => removeFilter(() => setInstrumentFilter(new Set()))}
                onEdit={(el) => openFilterAt('instrument', el)}
              />
            )}
            {hasAccountFilter && (
              <FilterItem
                label="Account"
                values={[accountOptions.find((o) => o.value === accountFilter)?.label ?? accountFilter]}
                valueLabel="account"
                onRemove={() => removeFilter(() => setAccountFilter('all'))}
                onEdit={(el) => openFilterAt('account', el)}
              />
            )}
            <Button
              ref={filterButtonRef}
              variant="secondary"
              iconPosition="only"
              icon={Filter}
              onClick={toggleFilter}
              aria-label="Filter holdings"
            />
          </>
        }
      />

      <PortfolioFilterPanel
        panel={panel}
        categoryFilter={categoryFilter}
        onCategoryChange={setCategoryFilter}
        instrumentFilter={instrumentFilter}
        onInstrumentChange={setInstrumentFilter}
        instrumentOptions={instrumentOptions}
        accountFilter={accountFilter}
        onAccountChange={setAccountFilter}
        accountOptions={accountOptions}
      />

      {/* No results after filtering */}
      {filteredHoldings.length === 0 ? (
        <EmptyState
          title="No holdings match filters"
          description="Try changing or clearing the filters above."
          action={{
            label: 'Clear Filters',
            onClick: () => {
              setAccountFilter('all')
              setCategoryFilter(new Set())
              setInstrumentFilter(new Set())
            },
          }}
        />
      ) : (
        <>
          {/* Asset Allocation */}
          {groupDrift.length > 0 && (
            <div className="bg-surface border border-borderLight rounded-xl overflow-hidden flex h-56 mb-4">

              {/* Left: donut */}
              <div className="relative flex-1 flex items-center justify-center">
                <span className="absolute top-[21px] left-6 text-sm font-medium text-foreground tracking-[-0.35px]">
                  Allocation
                </span>
                <button
                  onClick={() => setShowAsPercent((p) => !p)}
                  aria-label={showAsPercent ? 'Show amounts' : 'Show percentages'}
                  className="absolute top-[18px] right-6 text-accent hover:text-foreground transition-colors"
                >
                  <IconSwap
                    state={showAsPercent ? 'b' : 'a'}
                    iconA={<PercentCircle className="size-5" aria-hidden="true" />}
                    iconB={<Coins className="size-5" aria-hidden="true" />}
                  />
                </button>
                <AllocationDonut
                  groups={donutGroups}
                  size={160}
                  totalValue={shownValue}
                  showAsPercent={showAsPercent}
                />
              </div>

              <div className="w-px bg-borderLight self-stretch" />

              {/* Right: table */}
              <div className="flex-1 overflow-hidden">
                <table className="w-full table-fixed border-collapse h-full">
                  <tbody>
                    {groupDrift.map(({ group, current, drift }) => {
                      const color = GROUP_COLORS[group.id] ?? FALLBACK_GROUP_COLOR
                      const driftClass =
                        Math.abs(drift) > settings.rebalancingThreshold
                          ? 'text-warning'
                          : drift === 0
                          ? 'text-accent'
                          : 'text-foreground'
                      // A group the chosen account doesn't hold. Under All Accounts an
                      // empty group stays as it is: it's one to build up to its target.
                      const dimmed = hasAccountFilter && current === 0 ? 'opacity-50' : ''
                      return (
                        <tr key={group.id} className="border-b border-borderLight h-14">
                          <td className={`px-4 ${dimmed}`}>
                            <div className="flex items-center gap-2">
                              <div
                                className="w-1 h-2.5 rounded-[2px] shrink-0"
                                style={{ backgroundColor: color }}
                              />
                              <span className="text-sm text-foreground tracking-[-0.35px] truncate">
                                {group.name}
                              </span>
                            </div>
                          </td>
                          <td className={`px-4 text-sm text-foreground text-right ${dimmed}`} style={{ fontFeatureSettings: "'lnum' 1, 'tnum' 1" }}>
                            {formatPercent(current)}
                          </td>
                          {!hasAccountFilter && (
                            <>
                              <td className="px-4 text-sm text-accent text-right" style={{ fontFeatureSettings: "'lnum' 1, 'tnum' 1" }}>
                                {formatPercent(group.target)}
                              </td>
                              <td className={`px-4 text-sm text-right ${driftClass}`} style={{ fontFeatureSettings: "'lnum' 1, 'tnum' 1" }}>
                                {formatPercent(drift, drift !== 0)}
                              </td>
                            </>
                          )}
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {driftItems.length > 0 && (
            <div className="mb-4">
              <InlineAlert variant="warning">
                {driftItems
                  .map(
                    (item) =>
                      `${item.label} ${formatPercent(Math.abs(item.drift))} ${item.drift > 0 ? 'above' : 'below'} target`
                  )
                  .join(', ')}{' '}
                — consider rebalancing
              </InlineAlert>
            </div>
          )}

          <div className="border border-border rounded-xl overflow-hidden">
            <table className="w-full table-fixed text-sm">
              <thead>
                {table.getHeaderGroups().map((headerGroup) => (
                  <tr key={headerGroup.id} className="h-14">
                    {headerGroup.headers.map((header) => {
                      const meta = header.column.columnDef.meta
                      const isRight = meta?.align === 'right'
                      return (
                        <th
                          key={header.id}
                          className={`${meta?.width ?? ''} px-4 py-2 text-sm font-normal tracking-tight text-accent ${isRight ? 'text-right' : 'text-left'}`}
                        >
                          {flexRender(header.column.columnDef.header, header.getContext())}
                        </th>
                      )
                    })}
                  </tr>
                ))}
              </thead>
              <tbody>
                {table.getRowModel().rows.map((row) => (
                  <tr
                    key={row.id}
                    className="border-t border-borderLight hover:bg-muted transition-colors cursor-pointer group h-14"
                    onClick={() => handleRowClick(row.original)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        handleRowClick(row.original)
                      }
                    }}
                  >
                    {row.getAllCells().map((cell) => {
                      const meta = cell.column.columnDef.meta
                      return (
                        <td
                          key={cell.id}
                          className={`${meta?.width ?? ''} px-4 py-2 ${meta?.align === 'right' ? 'text-right' : ''}`}
                        >
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

        </>
      )}

      <HoldingSlidePanel
        holding={liveSelectedHolding}
        isOpen={liveSelectedHolding !== null}
        onClose={() => setSelectedHoldingId(null)}
        onSelect={setSelectedHoldingId}
      />
    </div>
  )
}
