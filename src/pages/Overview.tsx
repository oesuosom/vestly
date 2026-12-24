import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { formatDate, formatPLN, formatPercent, getDateRangeLabel } from '@/utils/formatters'
import { accountNameTaken, accountPath } from '@/domain/accountSlugs'
import { usePortfolio } from '@/context/PortfolioContext'
import { useSettings } from '@/context/SettingsContext'
import { fetchAllPrices } from '@/services/market-data/priceFetcher'
import { useHistoricalPrices } from '@/hooks/useHistoricalPrices'
import { usePortfolioInsight } from '@/hooks/usePortfolioInsight'
import { isProviderOn } from '@/services/providers'
import { getHistoryCoverage, missingHistoryMessage } from '@/domain/historyCoverage'
import { useOpenSettings } from '@/features/settings/openSettings'
import { MissingHistoryPill, NoPriceHistory, PriceHistoryLoadFailed, YahooRefusedHistory } from '@/components/charts/HistoryNotices'
import {
  getAllTimeSummary,
  getCategoryAllocation,
  getTotalCostBasis,
  getRealizedPnL,
  getTotalValue,
  getUnrealizedPnL,
} from '@/domain/calculations'
import { StatCard } from '@/components/ui/StatCard'
import { StatCardGroup } from '@/components/ui/StatCardGroup'
import { SegmentedControl } from '@/components/ui/SegmentedControl'
import { Tooltip } from '@/components/ui/Tooltip'
import { DATE_RANGES } from '@/types'
import type { DateRange } from '@/types'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { AccountCard } from '@/features/dashboard/AccountCard'
import { PortfolioInsightCard } from '@/features/dashboard/PortfolioInsightCard'
import { PortfolioAreaChart } from '@/components/charts/PortfolioAreaChart'
import { buildChartData, rangeFlows, rangeChange, skippedHoldingIds } from '@/components/charts/chartData'
import { AccountFormModal } from '@/features/accounts/AccountFormModal'
import { PageHeader } from '@/components/layout/PageHeader'
import { ProgressiveBlur } from '@/components/ui/ProgressiveBlur'
import type { AccountType } from '@/types'
import { Plus, ArrowDownSquare, Elements, BanknoteStack, ChartBarsWide, History } from '@/generated/icons'


function getGreeting(name?: string): string {
  const displayName = name?.split(' ')[0] ?? 'there'
  const hour = new Date().getHours()
  if (hour < 12) return `Good morning, ${displayName}`
  if (hour < 18) return `Good afternoon, ${displayName}`
  return `Good evening, ${displayName}`
}

export function Overview() {
  const { accounts, snapshots, transactions, isLoading, replaceAccounts, applyPrices, addAccount, splits } = usePortfolio()
  const settings = useSettings()
  const navigate = useNavigate()
  const [dateRange, setDateRange] = useState<DateRange>('1Y')
  const [addModalOpen, setAddModalOpen] = useState(false)

  function handleAddAccount(data: { name: string; type: string; notes: string }) {
    addAccount({ name: data.name, type: data.type as AccountType, notes: data.notes || undefined })
    setAddModalOpen(false)
  }

  // Auto-refresh prices once on load if a stock price provider (Yahoo or EODHD)
  // is on and the cache is stale — and again if one is switched on later, without a reload.
  const stockPricesOn = isProviderOn(settings, 'yahoo') || isProviderOn(settings, 'eodhd')
  const autoFetchDoneRef = useRef(false)
  // Until that refresh is done the total may still change, so the AI insight waits.
  const [autoFetchSettled, setAutoFetchSettled] = useState(false)
  const pricesRefreshing = stockPricesOn && !autoFetchSettled
  useEffect(() => {
    if (isLoading || autoFetchDoneRef.current) return
    if (!stockPricesOn) return
    autoFetchDoneRef.current = true
    void fetchAllPrices(accounts, settings)
      .then((result) => {
        if (result.updates) applyPrices(result.updates)
      })
      .finally(() => setAutoFetchSettled(true))
  }, [isLoading, stockPricesOn]) // eslint-disable-line react-hooks/exhaustive-deps

  const { historicalPrices, retry: retryHistory, isRetrying, isBuilding: historyBuilding } = useHistoricalPrices(accounts, settings, replaceAccounts)
  const openSettings = useOpenSettings()

  // Which holdings the chart can draw with the providers that are on.
  const coverage = useMemo(
    () => getHistoryCoverage(accounts, settings, historicalPrices, { retrying: isRetrying }),
    [accounts, settings, historicalPrices, isRetrying],
  )
  const missingMessage = missingHistoryMessage(coverage)

  const totalValue = useMemo(() => getTotalValue(accounts), [accounts])

  const categoryAllocation = useMemo(
    () => getCategoryAllocation(accounts),
    [accounts]
  )

  const unrealizedPnL = useMemo(() => getUnrealizedPnL(accounts), [accounts])

  const realizedPnL = useMemo(() => getRealizedPnL(transactions, splits), [transactions, splits])

  const allTimeSummary = useMemo(() => getAllTimeSummary(transactions), [transactions])

  const totalCostBasis = useMemo(() => getTotalCostBasis(accounts), [accounts])

  const totalReturn = useMemo(
    () => unrealizedPnL + realizedPnL + allTimeSummary.dividendsNet + allTimeSummary.interestNet,
    [unrealizedPnL, realizedPnL, allTimeSummary]
  )

  // The chart's points, built once here: the chart draws them and the change
  // under the value is read from them, so the label's date is where the line starts.
  const chartData = useMemo(
    () => buildChartData({
      snapshots, accounts, transactions, dateRange,
      historicalPrices: historicalPrices ?? undefined, coverage,
    }),
    [snapshots, accounts, transactions, dateRange, historicalPrices, coverage],
  )

  // Change over the selected range, from the first point with a value to today,
  // less money paid in or taken out. Every account's transactions count, so a
  // transfer between two of your accounts nets to zero here.
  // None when the chart has no line (or isn't drawn at all).
  const change = useMemo(
    () => (coverage.noHistory || coverage.allFailed
      ? null
      : rangeChange(chartData, rangeFlows(accounts, transactions, skippedHoldingIds(coverage), historicalPrices))),
    [chartData, coverage, accounts, transactions, historicalPrices],
  )
  const delta = change?.delta ?? 0
  const deltaPercent = change?.deltaPercent ?? null
  const period = change ? `since ${formatDate(change.sinceDate)}` : ''
  // The chart's line starts on an estimated value (no price data that day).
  const startEstimated = change?.startEstimated ?? false

  // Last updated: find the most recently updated account
  const lastUpdated = useMemo(() => {
    return accounts.reduce<string | null>((latest, account) => {
      if (!latest || account.lastUpdated > latest) return account.lastUpdated
      return latest
    }, null)
  }, [accounts])

  const insightInput = useMemo(() => {
    const allHoldingsFlat = accounts.flatMap((a) => a.holdings)
    const topHoldings = accounts
      .flatMap((a) =>
        a.holdings
          .filter((h) => !h.isSynthetic)
          .map((h) => ({
            name: h.name,
            ticker: h.ticker,
            category: h.category,
            valuePercent: totalValue > 0 ? ((h.quantity * h.currentPrice) / totalValue) * 100 : 0,
            pnlPercent:
              h.purchasePrice > 0
                ? ((h.currentPrice - h.purchasePrice) / h.purchasePrice) * 100
                : 0,
          }))
      )
      .sort((a, b) => b.valuePercent - a.valuePercent)
      .slice(0, 5)

    // usePortfolioInsight expects the legacy 4-key shape (etf merged into stocks)
    const insightAllocation = {
      bonds:  categoryAllocation.bond,
      stocks: categoryAllocation.stock + categoryAllocation.etf,
      cash:   categoryAllocation.cash,
      crypto: categoryAllocation.crypto,
    }

    return {
      totalValue,
      delta,
      deltaPercent: deltaPercent ?? 0,
      period,
      currentAllocation: insightAllocation,
      unrealizedPnL,
      realizedPnL,
      topHoldings,
      allHoldings: allHoldingsFlat,
    }
  }, [accounts, totalValue, delta, deltaPercent, period, categoryAllocation, unrealizedPnL, realizedPnL])

  // Claude is asked once the chart and prices have settled, so the insight
  // quotes the change shown above it (#136).
  const insight = usePortfolioInsight(insightInput, settings, {
    range: dateRange,
    ready: !historyBuilding && !pricesRefreshing,
  })

  const earliestDate = useMemo(() => {
    const allHoldings = accounts.flatMap((a) => a.holdings)
    const firstPurchase = allHoldings.length > 0 ? allHoldings.map((h) => h.purchaseDate).sort()[0] : null
    const firstSnapshot = [...snapshots].sort((a, b) => a.date.localeCompare(b.date))[0]?.date ?? null
    return [firstPurchase, firstSnapshot].filter(Boolean).sort()[0] ?? null
  }, [accounts, snapshots])

  const showTrend = period !== ''
  const isNeutral = delta === 0
  const deltaColor = delta > 0 ? 'text-positive' : 'text-negative'

  if (isLoading) {
    return <LoadingSpinner size="page" />
  }

  if (accounts.length === 0) {
    return (
      <div className="mx-auto max-w-[896px] w-full space-y-8">
        <PageHeader title={getGreeting(settings.userName)} />
        <EmptyState
          title="No portfolio data yet"
          description="Start by adding your first account."
          action={{
            label: '+ Add Account',
            onClick: () => setAddModalOpen(true),
          }}
        />
        <AccountFormModal
          isOpen={addModalOpen}
          onClose={() => setAddModalOpen(false)}
          title="Add Account"
          submitLabel="Add"
          nameTaken={(name) => accountNameTaken(name, accounts)}
          onSubmit={handleAddAccount}
        />
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-8">
      <ProgressiveBlur fixed position="left"  size="96px" className="left-24 top-0 bottom-0 z-[9]" />
      <ProgressiveBlur fixed position="right" size="96px" className="right-0 top-0 bottom-0 z-[9]" />
      <div className="mx-auto max-w-[896px] w-full -mb-8">
        <PageHeader
          title={getGreeting(settings.userName)}
          action={lastUpdated ? (
            <Tooltip label="Last manual edit" placement="bottom">
              <span className="flex items-center gap-1 text-sm text-foregroundMuted tracking-[-0.35px]">
                <History size={20} />
                {formatDate(lastUpdated)}
              </span>
            </Tooltip>
          ) : undefined}
        />
      </div>

      {/* Account Summary */}
      <div className="mx-auto max-w-[896px] w-full flex flex-col gap-2">
        <p className="text-[40px] font-bold leading-none text-foreground tabular-nums" style={{ fontFeatureSettings: "'lnum' 1, 'tnum' 1" }}>
          {formatPLN(totalValue)}
        </p>
        {showTrend && (
          <div className="flex items-center gap-1 text-sm leading-none tracking-[-0.35px]">
            {!isNeutral && (
              <span className={deltaColor}>
                {startEstimated ? '≈ ' : ''}{delta > 0 ? '+' : ''}{formatPLN(delta)}{deltaPercent !== null && ` (${formatPercent(deltaPercent, true)})`}
              </span>
            )}
            <span className="text-accent">{period}{startEstimated && ' · estimated start'}</span>
          </div>
        )}
      </div>

      {coverage.noHistory || coverage.allFailed ? (
        // Nothing to draw: the message takes the chart's and range picker's place.
        <div className="h-[384px] flex items-center justify-center">
          {coverage.noHistory
            ? <NoPriceHistory off={coverage.offProviders} onOpenMarketData={() => openSettings('market-data')} />
            : coverage.yahooRefused
              ? <YahooRefusedHistory onOpenMarketData={() => openSettings('market-data')} />
              : <PriceHistoryLoadFailed onRetry={retryHistory} />}
        </div>
      ) : (
        <>
          {/* Chart — true full viewport width: escapes ml-24 (left) and pr-24 (right) of <main> */}
          <div className="relative -mx-24 w-[calc(100%+12rem)]">
            <PortfolioAreaChart
              snapshots={snapshots}
              accounts={accounts}
              transactions={transactions}
              dateRange={dateRange}
              historicalPrices={historicalPrices ?? undefined}
              coverage={coverage}
              chartData={chartData}
              simplified
            />
            {missingMessage && (
              <MissingHistoryPill message={missingMessage} surface="background" className="absolute inset-x-0 bottom-0" />
            )}
          </div>

          {/* Chart Controls */}
          <div className="mx-auto max-w-[896px] w-full flex items-center justify-between">
            <SegmentedControl options={DATE_RANGES} value={dateRange} onChange={setDateRange} />
            <p className="text-sm leading-none text-[#626262] dark:text-accent tracking-[-0.14px]">
              {getDateRangeLabel(dateRange, earliestDate ?? undefined)}
            </p>
          </div>
        </>
      )}

      {/* Portfolio Stats */}
      <div className="mx-auto max-w-[896px] w-full">
        <StatCardGroup>
          <StatCard variant="inner" showCurrencyCode label="Total return"     value={totalReturn}                 icon={<ArrowDownSquare size={16} className="text-accent" />} />
          <StatCard variant="inner" showCurrencyCode label="Realized return"  value={realizedPnL}                 icon={<Elements  size={16} className="text-accent" />} />
          <StatCard variant="inner" showCurrencyCode label="Dividends earned" value={allTimeSummary.dividendsNet} icon={<BanknoteStack size={16} className="text-accent" />} />
          <StatCard variant="inner" showCurrencyCode label="Net invested"     value={totalCostBasis}              icon={<ChartBarsWide    size={16} className="text-accent" />} />
        </StatCardGroup>
      </div>

      {/* Account Cards */}
      <div className="mx-auto max-w-[896px] w-full">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-sm text-foregroundMuted tracking-[-0.14px]">Accounts</h2>
          <Button
            variant="secondary"
            icon={Plus}
            onClick={() => setAddModalOpen(true)}
          >
            Add Account
          </Button>
        </div>
        <div className="flex flex-col gap-2">
          {accounts.map((account) => (
            <AccountCard
              key={account.id}
              account={account}
              transactions={transactions}
              onClick={() => navigate(accountPath(account, accounts))}
            />
          ))}
        </div>
      </div>

      {/* Portfolio Insight */}
      {/* Hidden unless AI is on with a key: nothing is sent to Anthropic otherwise. */}
      {isProviderOn(settings, 'anthropic') && (
        <div className="mx-auto max-w-[896px] w-full">
          <PortfolioInsightCard
            summary={insight.summary}
            isLoading={insight.isLoading}
            error={insight.error}
            cachedAt={insight.cachedAt}
            onRegenerate={insight.regenerate}
          />
        </div>
      )}

      <AccountFormModal
        isOpen={addModalOpen}
        onClose={() => setAddModalOpen(false)}
        title="Add Account"
        submitLabel="Add"
        nameTaken={(name) => accountNameTaken(name, accounts)}
        onSubmit={handleAddAccount}
      />
    </div>
  )
}
