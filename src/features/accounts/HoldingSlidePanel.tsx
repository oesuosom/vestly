import { useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Account, Holding, Transaction } from '@/types'
import {
  getHoldingValue,
  getHoldingPnL,
  getTotalReturn,
  getDividendIncomeForHolding,
  resolveTransactionTicker,
} from '@/domain/calculations'
import { closedPositionResult, findSharedPositionHolding, holdingPositionKey } from '@/domain/closePosition'
import { findHoldingTransactions } from '@/domain/holdingDeletion'
import { splitFactorAfter, splitsOf, type SplitBook } from '@/domain/splits'
import { transactionDay } from '@/domain/transactionDay'
import { TRANSACTION_TYPE_LABELS } from '@/domain/transactionTypes'
import { formatDate, formatPercent, formatPLNDetail, formatQuantity } from '@/utils/formatters'
import { usePortfolio } from '@/context/PortfolioContext'
import { useSettings } from '@/context/SettingsContext'
import { fetchAllPrices } from '@/services/market-data/priceFetcher'
import { describeOff, isProviderOn, isProviderSwitchedOn, type ProviderId } from '@/services/providers'
import { HoldingIcon } from '@/components/ui/HoldingIcon'
import { Button } from '@/components/ui/Button'
import { Modal } from '@/components/ui/Modal'
import { readCloseDuration } from '@/components/ui/panelTiming'
import { HoldingForm, type HoldingFormValues } from './HoldingForm'
import { holdingEditFromForm, holdingFormDefaults } from './holdingFormSubmit'
import { hasListing } from '@/domain/exchanges'
import { DeleteHoldingDialog } from './DeleteHoldingDialog'
import { ClosePositionDialog } from './ClosePositionDialog'
import { CashDetails } from './CashDetails'
import { AlertTriangle, CircleCheck, CircleInfo, Loader, SidebarRightBold } from '@/generated/icons'
import { useEnterExit } from '@/hooks/useEnterExit'
import { useScrollLock } from '@/hooks/useScrollLock'
import { useEscapeKey } from '@/hooks/useEscapeKey'
import { useDialogFocus } from '@/hooks/useDialogFocus'

type HoldingSlidePanelProps = {
  holding: Holding | null
  isOpen: boolean
  onClose: () => void
  /** Show another holding instead: another bond of the same series, picked in Purchase History. */
  onSelect: (holdingId: string) => void
}

type BuyLot = {
  id: string
  /** The holding it bought. */
  holdingId: string
  date: string
  quantity: number
  pricePerUnitPLN: number
  totalPLN: number
}

/**
 * The holding and, for a bond, the account's other open bonds of its series:
 * each purchase of a series is a holding of its own.
 */
function seriesOf(holding: Holding, account: Account | undefined): Holding[] {
  const ticker = holding.ticker?.toUpperCase()
  if (holding.category !== 'bond' || !ticker) return [holding]
  const others = account?.holdings.filter(
    (h) => h.id !== holding.id && h.category === 'bond' && h.ticker?.toUpperCase() === ticker,
  )
  return [holding, ...(others ?? [])]
}

/**
 * Build purchase lots for a holding, including ticker-less transactions resolved
 * via `resolveTransactionTicker` (covers ETFs imported before the static-lookup fix).
 *
 * Bond lots of a series share a ticker, so a bond's buy goes by its link: the
 * buys of every bond in `series` are listed (see `seriesOf`).
 * Purchases before a stock split are counted in today's shares, as the
 * holding's quantity and average cost are.
 */
function buildBuyLots(transactions: Transaction[], holding: Holding, series: Holding[], book: SplitBook): BuyLot[] {
  const ticker = holding.ticker?.toUpperCase()
  if (!ticker) return []
  const splits = splitsOf(book, holdingPositionKey(holding))
  const seriesIds = new Set(series.map(h => h.id))
  const boughtBy = (t: Transaction) => {
    if (t.source === 'bond_holding') return t.relatedHoldingId && seriesIds.has(t.relatedHoldingId) ? t.relatedHoldingId : undefined
    return resolveTransactionTicker(t) === ticker ? holding.id : undefined
  }
  return transactions
    .filter(t => t.type === 'buy' && t.accountId === holding.accountId)
    .flatMap(t => {
      const holdingId = boughtBy(t)
      if (!holdingId) return []
      const day = transactionDay(t)
      const factor = splitFactorAfter(splits, day)
      const qty = t.quantity ?? 0
      const total = Math.abs(t.amountPLN)
      return {
        id: t.id,
        holdingId,
        date: day,
        quantity: qty * factor,
        pricePerUnitPLN: (t.pricePerUnitPLN ?? (qty > 0 ? total / qty : 0)) / factor,
        totalPLN: total,
      }
    })
    .sort((a, b) => a.date.localeCompare(b.date))
}

type DividendRow = {
  id: string
  date: string
  gross: number
  tax: number
  net: number
}

/**
 * The holding's dividends, newest first, each with its tax. Nothing says which
 * dividend a tax row belongs to, so a day's tax is split between that day's
 * dividends by their size.
 */
function buildDividendRows(transactions: Transaction[], holdingId: string): DividendRow[] {
  const related = transactions.filter(t => t.relatedHoldingId === holdingId)
  const dividends = related.filter(t => t.type === 'dividend')
  const taxByDate = new Map<string, number>()
  for (const t of related) {
    if (t.type === 'withholding_tax') {
      const day = t.date.slice(0, 10)
      taxByDate.set(day, (taxByDate.get(day) ?? 0) + t.amountPLN)
    }
  }

  const grossByDate = new Map<string, number>()
  for (const t of dividends) {
    const day = t.date.slice(0, 10)
    grossByDate.set(day, (grossByDate.get(day) ?? 0) + t.amountPLN)
  }

  const toGrosze = (amount: number) => Math.round(amount * 100) / 100
  const grossSoFar = new Map<string, number>()
  return dividends
    .map(t => {
      const day = t.date.slice(0, 10)
      const dayTax = taxByDate.get(day) ?? 0
      const dayGross = grossByDate.get(day)!
      const before = grossSoFar.get(day) ?? 0
      const after = before + t.amountPLN
      grossSoFar.set(day, after)
      // Rounded as a running total, so the rows add up to the day's tax.
      const taxUpTo = (gross: number) => toGrosze(dayGross !== 0 ? (dayTax * gross) / dayGross : 0)
      const tax = toGrosze(taxUpTo(after) - taxUpTo(before))
      return { id: t.id, date: day, gross: t.amountPLN, tax, net: t.amountPLN + tax }
    })
    .sort((a, b) => b.date.localeCompare(a.date))
}

function StatCell({ label, children, wide = false }: { label: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className={`bg-muted rounded-lg p-3 flex flex-col gap-1 items-start ${wide ? 'col-span-2' : ''}`}>
      <p className="text-sm text-accent tracking-[-0.35px] [font-feature-settings:'lnum'_1,'tnum'_1]">{label}</p>
      {children}
    </div>
  )
}

/** "+120,00 PLN (+12,00%)" */
function ProfitValue({ amount, percent, colour }: { amount: number; percent: number; colour: string }) {
  return (
    <div className={`flex items-center gap-1 ${colour}`}>
      <span className="text-sm font-semibold">{amount > 0 ? '+' : ''}{formatPLNDetail(amount)}</span>
      <span className="text-sm font-normal">({formatPercent(percent, true, 2)})</span>
    </div>
  )
}

/**
 * A closed holding: what the sale realized and the transactions that belong to
 * it — the same ones Delete would remove, so the two never disagree.
 */
function ClosedHoldingDetails({ holding }: { holding: Holding }) {
  const { accounts, transactions, splits } = usePortfolio()
  const closed = closedPositionResult(holding, transactions, splits)
  const own = findHoldingTransactions(holding, accounts, transactions)
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date))
  const profit = closed?.result.profitPLN ?? 0
  const profitColour = profit > 0 ? 'text-positive' : profit < 0 ? 'text-negative' : 'text-foreground'

  return (
    <>
      <div className="grid grid-cols-2 gap-2">
        <StatCell label="Closed">
          <p className="text-sm font-semibold text-foreground">{formatDate(holding.closedAt!)}</p>
        </StatCell>
        <StatCell label="Quantity sold">
          <p className="text-sm font-semibold text-foreground">
            {formatQuantity(closed?.sale.quantity ?? holding.quantity)}
          </p>
        </StatCell>
        <StatCell label="Proceeds">
          <p className="text-sm font-semibold text-foreground">
            {closed ? formatPLNDetail(closed.result.proceedsPLN) : '—'}
          </p>
          {closed?.sale.feePLN ? (
            <p className="text-[10px] text-accent leading-tight">After a {formatPLNDetail(closed.sale.feePLN)} fee</p>
          ) : null}
        </StatCell>
        <StatCell label="Cost">
          <p className="text-sm font-semibold text-foreground">
            {closed ? formatPLNDetail(closed.result.costPLN) : '—'}
          </p>
        </StatCell>
        <StatCell label="Realized profit" wide>
          {closed ? (
            <ProfitValue amount={profit} percent={closed.profitPercent} colour={profitColour} />
          ) : (
            <p className="text-sm text-accent leading-normal">
              The sale is no longer in Activity. Reopen to put the holding back.
            </p>
          )}
        </StatCell>
      </div>

      {own.length > 0 && (
        <div>
          <h3 className="text-sm font-medium text-foreground tracking-[-0.35px] mb-3">Transactions</h3>
          <div className="border border-border rounded-lg overflow-hidden">
            <table className="w-full text-xs">
              <thead>
                <tr>
                  <th className="text-left px-3 py-2 font-semibold text-accent">Date</th>
                  <th className="text-left px-3 py-2 font-semibold text-accent">Type</th>
                  <th className="text-right px-3 py-2 font-semibold text-accent">Qty</th>
                  <th className="text-right px-3 py-2 font-semibold text-accent">Amount</th>
                </tr>
              </thead>
              <tbody>
                {own.map((t) => (
                  <tr key={t.id} className="border-t border-borderLight align-top">
                    <td className="px-3 py-2 text-foregroundMuted">{t.date.slice(0, 10).split('-').reverse().join('/')}</td>
                    <td className="px-3 py-2 text-foreground">{TRANSACTION_TYPE_LABELS[t.type]}</td>
                    <td className="px-3 py-2 text-right text-foreground">
                      {t.quantity != null ? formatQuantity(t.quantity) : '—'}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <span className={t.amountPLN > 0 ? 'text-positive' : 'text-foreground'}>
                        {t.amountPLN > 0 ? '+' : ''}{formatPLNDetail(t.amountPLN)}
                      </span>
                      {t.feePLN ? (
                        <span className="block text-[10px] text-accent leading-tight mt-0.5">
                          Fee {formatPLNDetail(t.feePLN)}
                        </span>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  )
}

/**
 * The providers that can refresh a holding's price: CoinGecko for crypto,
 * Yahoo Finance and then EODHD for the rest. Empty when nothing can.
 */
function priceProvidersFor(holding: Pick<Holding, 'category' | 'ticker' | 'exchange'>): ProviderId[] {
  if (holding.ticker && (holding.category === 'crypto' || holding.exchange === 'CC')) return ['coingecko']
  return hasListing(holding) ? ['yahoo', 'eodhd'] : []
}

/** Shown in the stats stack while every provider for the holding's price is off. */
function PriceNotUpdatedNote({ providers }: { providers: ProviderId[] }) {
  return (
    <div className="flex flex-col rounded-lg overflow-clip" role="note">
      <div className="flex items-center gap-3 p-3 bg-warningForeground border-b border-surface">
        <p className="flex-1 min-w-0 text-xs font-medium leading-none text-warning [font-feature-settings:'lnum'_1,'tnum'_1]">
          This price isn’t updated automatically
        </p>
        <CircleInfo size={16} className="shrink-0 text-warning" aria-hidden="true" />
      </div>
      <div className="p-3 bg-warningForeground">
        <p className="text-xs leading-normal text-warning [font-feature-settings:'lnum'_1,'tnum'_1]">
          {describeOff(providers)}, so the current price is the last one you entered or imported.
        </p>
      </div>
    </div>
  )
}

export function HoldingSlidePanel({ holding: holdingProp, isOpen, onClose, onSelect }: HoldingSlidePanelProps) {
  const { accounts, transactions, splits, updateHolding, applyPrices, reopenPosition } = usePortfolio()
  const settings = useSettings()
  const [editOpen, setEditOpen] = useState(false)
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false)
  const [closeOpen, setCloseOpen] = useState(false)
  const [priceStatus, setPriceStatus] = useState<'idle' | 'fetching' | 'ok' | 'no-provider' | 'error'>('idle')
  // The panel is always rendered; `mounted` is used only as the scroll lock,
  // which must be held through the close animation. Releasing it on
  // `isOpen=false` lets the page scrollbar reappear immediately, which shifts
  // this `fixed right-0` panel left by the scrollbar width (fixed overlays
  // ignore the body's padding compensation), producing a visible "jump left"
  // before the panel slides out.
  const [closeMs] = useState(readCloseDuration)
  const { mounted: locked, open } = useEnterExit(isOpen, closeMs)

  useScrollLock(locked)

  // Close on Escape — only while topmost, so a sub-modal closes first
  useEscapeKey(isOpen, onClose)

  // Reset sub-modals and price status when the panel closes or the holding
  // changes — adjusted during render, same "store previous value" pattern as
  // `holding` below, rather than in an effect that renders stale state first.
  const [prevIsOpen, setPrevIsOpen] = useState(isOpen)
  if (isOpen !== prevIsOpen) {
    setPrevIsOpen(isOpen)
    if (!isOpen) {
      setEditOpen(false)
      setDeleteConfirmOpen(false)
      setCloseOpen(false)
      setPriceStatus('idle')
    }
  }
  const [prevHoldingId, setPrevHoldingId] = useState(holdingProp?.id)
  if (holdingProp?.id !== prevHoldingId) {
    setPrevHoldingId(holdingProp?.id)
    setPriceStatus('idle')
  }

  // Keep the last non-null holding so panel content stays rendered during the
  // CSS close transition (holdingProp clears at the same time isOpen → false).
  // Adjusting state during render is React's sanctioned "store previous value"
  // pattern — re-renders synchronously before paint, so there's no flicker.
  const [holding, setHolding] = useState(holdingProp)
  if (holdingProp && holdingProp !== holding) setHolding(holdingProp)
  // A dialog opened from the panel (Edit, Close position, Delete) traps on top of it.
  const panelRef = useRef<HTMLDivElement>(null)
  useDialogFocus(panelRef, isOpen)
  const titleId = useId()

  if (!holding) return null

  // ── Derived values ────────────────────
  const value              = getHoldingValue(holding)
  const { pnl, pnlPercent } = getHoldingPnL(holding)
  const { totalPLN, totalPercent } = getTotalReturn(holding, transactions)
  const dividendIncome     = getDividendIncomeForHolding(transactions, holding.id)
  const dividendRows       = buildDividendRows(transactions, holding.id)
  const priceIsPlaceholder = holding.currentPrice === holding.purchasePrice
  const account            = accounts.find((a) => a.id === holding.accountId)
  const series             = seriesOf(holding, account)
  const buyLots            = buildBuyLots(transactions, holding, series, splits)
  const boughtUnits        = buyLots.reduce((s, l) => s + l.quantity, 0)
  const boughtPLN          = buyLots.reduce((s, l) => s + l.totalPLN, 0)
  const isClosed           = holding.closedAt !== undefined
  const isCash             = holding.isSynthetic === true && !isClosed
  const priceProviders     = priceProvidersFor(holding)
  const priceProviderOn    = priceProviders.some((p) => isProviderOn(settings, p))
  // Reopen waits while a rebuy of the same ticker is open (one position per ticker).
  const reopenBlockedBy    = isClosed && account ? findSharedPositionHolding(holding, account) : undefined

  // ── Handlers ─────────────────────────
  async function handleEdit(data: HoldingFormValues) {
    const edit = holdingEditFromForm(holding!, data)
    updateHolding(holding!.id, edit.patch)
    setEditOpen(false)

    // Auto-refresh price when something can price it and the price is unknown (0),
    // the ticker/exchange was just added or changed, or the price currency changed
    // in a way a rescale can't follow.
    const prevTicker    = holding!.ticker   ?? ''
    const prevExchange  = holding!.exchange ?? ''
    const tickerChanged = data.ticker !== prevTicker || data.exchange !== prevExchange
    const providers     = priceProvidersFor(data)

    if (providers.length > 0 && (data.currentPrice === 0 || tickerChanged || edit.needsPriceRefresh)) {
      // Guard: the holding's price provider must be on. When it's off the panel
      // already says so, and nothing is requested.
      if (!providers.some((p) => isProviderOn(settings, p))) {
        // Switched on but missing its key: say it needs configuring.
        if (providers.some((p) => isProviderSwitchedOn(settings, p))) setPriceStatus('no-provider')
        return
      }

      // React state from updateHolding hasn't flushed yet: ask with the edit applied.
      await fetchPrice({ ...holding!, ...edit.patch })
    }
  }

  /** Fetch and save the price of this holding alone, so it's one request (#183). */
  async function fetchPrice(target: Holding) {
    setPriceStatus('fetching')
    const onlyTarget = accounts
      .filter((a) => a.id === target.accountId)
      .map((a) => ({ ...a, holdings: [target] }))
    try {
      const { updates } = await fetchAllPrices(onlyTarget, settings, { forceRefresh: true })
      const update = updates?.find((u) => u.holdingId === target.id && u.price > 0)
      if (update) applyPrices([update])
      setPriceStatus(update ? 'ok' : 'error')
    } catch {
      setPriceStatus('error')
    }
  }

  function openOther(holdingId: string) {
    onSelect(holdingId)
    // The row that was picked becomes this holding's own, which isn't focusable.
    panelRef.current?.focus()
  }

  // ── Colour helper for total return ────
  function returnColour(v: number) {
    return v > 0 ? 'text-positive' : v < 0 ? 'text-negative' : 'text-accent'
  }

  // Both roots stay mounted after close (exit animation, scroll-lock timing),
  // so they're `inert` while closed: CSS `pointer-events: none` only blocks the
  // mouse, and the hidden controls would otherwise stay keyboard-focusable.
  return createPortal(
    <>
      {/* Backdrop */}
      <div
        className={`fixed inset-0 bg-black/10 dark:bg-black/60 z-panel-nested-backdrop transition-opacity duration-200 ${
          isOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
        inert={!isOpen}
        onClick={onClose}
      />

      {/* Panel */}
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="fixed right-0 top-0 h-full w-[480px] z-panel-nested p-3 t-panel-slide outline-none"
        data-open={open}
        inert={!isOpen}
      >
        <div className="h-full flex flex-col rounded-xl border border-borderLight shadow-md bg-surface overflow-hidden">
        {/* ── Header ── */}
        <div className="px-6 py-5 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <HoldingIcon holding={holding} size={32} />
            <div className="flex flex-col min-w-0">
              {/* Cash has no ticker: the line names its account instead. */}
              {(isCash ? account?.name : holding.ticker) && (
                <span className="text-xs font-medium text-accent tracking-[-0.35px] [font-feature-settings:'lnum'_1,'tnum'_1] truncate">
                  {isCash ? account?.name : holding.ticker}
                </span>
              )}
              <span id={titleId} className="text-sm font-semibold text-foreground [font-feature-settings:'lnum'_1,'tnum'_1] truncate">
                {holding.name}
              </span>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="ml-3 shrink-0 p-2 rounded-full hover:bg-muted flex items-center justify-center cursor-pointer"
          >
            <SidebarRightBold size={20} className="text-accent" aria-hidden="true" />
          </button>
        </div>

        {/* ── Body ── */}
        <div className="flex-1 overflow-y-auto overscroll-contain px-6 pt-2 pb-6 flex flex-col gap-6">

          {isClosed ? (
            <ClosedHoldingDetails holding={holding} />
          ) : isCash ? (
            <CashDetails accountId={holding.accountId} />
          ) : (
          <>
          {/* ── Stats grid ── */}
          <div className="grid grid-cols-2 gap-2">
            <StatCell label="Current value">
              <p className="text-sm font-semibold text-foreground">
                {formatPLNDetail(value)}
              </p>
            </StatCell>

            <StatCell label="Quantity">
              <p className="text-sm font-semibold text-foreground">
                {formatQuantity(holding.quantity)}
              </p>
            </StatCell>

            <StatCell label="Avg cost / unit">
              <p className="text-sm font-semibold text-foreground">
                {formatPLNDetail(holding.purchasePrice)}
              </p>
            </StatCell>

            <StatCell label="Current price / unit">
              <div className="flex items-center gap-1.5">
                <p className="text-sm font-semibold text-foreground">
                  {formatPLNDetail(holding.currentPrice)}
                </p>
                {priceStatus === 'fetching' && (
                  <Loader size={13} className="animate-spin text-accent shrink-0" />
                )}
                {priceStatus === 'ok' && (
                  <CircleCheck size={13} className="text-positive shrink-0" />
                )}
                {priceStatus === 'error' && (
                  <span title="Price fetch failed — check ticker, exchange and EODHD key in Settings">
                    <AlertTriangle size={13} className="text-warning shrink-0 cursor-help" />
                  </span>
                )}
                {priceStatus === 'no-provider' && (
                  <span title="Configure your price provider in Settings to enable auto-refresh">
                    <AlertTriangle size={13} className="text-warning shrink-0 cursor-help" />
                  </span>
                )}
              </div>
              {priceIsPlaceholder && priceStatus === 'idle' && (
                <p className="text-[10px] text-accent mt-0.5 leading-tight">
                  Not yet refreshed · equals avg cost
                </p>
              )}
              {priceStatus === 'error' && (
                <p className="text-[10px] text-warning mt-0.5 leading-tight">
                  Fetch failed — check ticker &amp; Settings
                </p>
              )}
              {priceStatus === 'no-provider' && (
                <p className="text-[10px] text-warning mt-0.5 leading-tight">
                  No price provider — configure in Settings
                </p>
              )}
            </StatCell>

            <StatCell label="Unrealised P&L">
              {priceIsPlaceholder ? (
                <span className="text-sm text-accent">—</span>
              ) : (
                <ProfitValue amount={pnl} percent={pnlPercent} colour={pnl >= 0 ? 'text-positive' : 'text-negative'} />
              )}
            </StatCell>

            <StatCell label="Total return">
              {priceIsPlaceholder ? (
                <span className="text-sm text-accent">—</span>
              ) : (
                <ProfitValue amount={totalPLN} percent={totalPercent} colour={returnColour(totalPLN)} />
              )}
            </StatCell>
          </div>

          {priceProviders.length > 0 && !priceProviderOn && <PriceNotUpdatedNote providers={priceProviders} />}

          {/* ── Purchase history ── */}
          {buyLots.length > 0 && (
            <div>
              <h3 className="text-sm font-medium text-foreground tracking-[-0.35px] mb-3">
                Purchase History
              </h3>
              <div className="border border-border rounded-lg overflow-hidden">
                <table className="w-full text-xs">
                  <thead>
                    <tr>
                      <th className="text-left px-3 py-2 font-semibold text-accent">Date</th>
                      <th className="text-right px-3 py-2 font-semibold text-accent">Qty</th>
                      <th className="text-right px-3 py-2 font-semibold text-accent">Price / unit</th>
                      <th className="text-right px-3 py-2 font-semibold text-accent">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {buyLots.map(lot => {
                      const date = lot.date.split('-').reverse().join('/')
                      const isOther = lot.holdingId !== holding.id
                      return (
                        <tr
                          key={lot.id}
                          className={`border-t border-borderLight ${isOther ? 'hover:bg-muted focus-visible:bg-muted focus-visible:outline-none transition-colors cursor-pointer' : ''}`}
                          {...(isOther && {
                            tabIndex: 0,
                            'aria-label': `${holding.name} bought ${date}, open details`,
                            onClick: () => openOther(lot.holdingId),
                            onKeyDown: (e: React.KeyboardEvent) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault()
                                openOther(lot.holdingId)
                              }
                            },
                          })}
                        >
                          <td className="px-3 py-2 text-foregroundMuted">
                            {date}
                            {series.length > 1 && !isOther && <span className="text-accent"> · This one</span>}
                          </td>
                          <td className="px-3 py-2 text-right text-foreground">
                            {formatQuantity(lot.quantity)}
                          </td>
                          <td className="px-3 py-2 text-right text-foreground">
                            {formatPLNDetail(lot.pricePerUnitPLN)}
                          </td>
                          <td className="px-3 py-2 text-right text-foreground">
                            {formatPLNDetail(lot.totalPLN)}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                  {buyLots.length > 1 && (
                    <tfoot>
                      <tr className="border-t border-borderLight bg-muted">
                        <td className="px-3 py-2 text-xs font-semibold text-accent">
                          {series.length > 1 ? 'Series total' : 'Total'}
                        </td>
                        <td className="px-3 py-2 text-right font-semibold text-foreground">
                          {formatQuantity(boughtUnits)}
                        </td>
                        <td className="px-3 py-2 text-right font-semibold text-accent">
                          ~{formatPLNDetail(boughtUnits > 0 ? boughtPLN / boughtUnits : 0)}
                        </td>
                        <td className="px-3 py-2 text-right font-semibold text-foreground">
                          {formatPLNDetail(boughtPLN)}
                        </td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </div>
          )}

          {/* ── Dividend history ── */}
          {(holding.category === 'stock' || holding.category === 'etf') && (
          <div>
            <h3 className="text-sm font-medium text-foreground tracking-[-0.35px] mb-3">
              Dividend History
            </h3>

            {dividendRows.length === 0 ? (
              <p className="text-xs text-accent py-4 text-center">
                No dividends recorded for this holding.
              </p>
            ) : (
              <div className="border border-border rounded-lg overflow-hidden">
                <table className="w-full text-xs">
                  <thead>
                    <tr>
                      <th className="text-left px-3 py-2 font-semibold text-accent">Date</th>
                      <th className="text-right px-3 py-2 font-semibold text-accent">Gross</th>
                      <th className="text-right px-3 py-2 font-semibold text-accent">Tax</th>
                      <th className="text-right px-3 py-2 font-semibold text-accent">Net</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dividendRows.map(row => (
                      <tr key={row.id} className="border-t border-borderLight">
                        <td className="px-3 py-2 text-foregroundMuted">
                          {row.date.split('-').reverse().join('/')}
                        </td>
                        <td className="px-3 py-2 text-right text-positive">
                          +{formatPLNDetail(row.gross)}
                        </td>
                        <td className="px-3 py-2 text-right text-negative">
                          {row.tax !== 0 ? formatPLNDetail(row.tax) : '—'}
                        </td>
                        <td className="px-3 py-2 text-right font-medium text-positive">
                          +{formatPLNDetail(row.net)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-borderLight bg-muted">
                      <td className="px-3 py-2 text-xs font-semibold text-accent">
                        Total ({dividendRows.length})
                      </td>
                      <td className="px-3 py-2 text-right font-semibold text-positive">
                        +{formatPLNDetail(dividendIncome.gross)}
                      </td>
                      <td className="px-3 py-2 text-right font-semibold text-negative">
                        {dividendIncome.tax !== 0 ? formatPLNDetail(dividendIncome.tax) : '—'}
                      </td>
                      <td className="px-3 py-2 text-right font-semibold text-positive">
                        +{formatPLNDetail(dividendIncome.net)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>
          )}
          </>
          )}
        </div>

        {/* ── Footer actions ── */}
        {isClosed ? (
          <div className="px-6 py-6 flex flex-col gap-3 shrink-0">
            {reopenBlockedBy && (
              <p className="text-xs text-accent leading-normal">
                Reopen is unavailable while {reopenBlockedBy.name} is open in this account.
              </p>
            )}
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                onClick={() => reopenPosition(holding.id)}
                disabled={reopenBlockedBy !== undefined}
              >
                Reopen
              </Button>
              <Button variant="destructive" onClick={() => setDeleteConfirmOpen(true)}>
                Delete
              </Button>
            </div>
          </div>
        ) : isCash ? (
          // Cash is rebuilt from the log on every load: nothing to edit, close or delete.
          null
        ) : (
        <div className="px-6 py-6 flex items-center gap-2 shrink-0">
          <Button variant="secondary" onClick={() => setEditOpen(true)}>
            Edit
          </Button>
          {priceProviderOn && (
            <Button
              variant="secondary"
              onClick={() => fetchPrice(holding)}
              disabled={priceStatus === 'fetching'}
            >
              Refresh Price
            </Button>
          )}
          <Button variant="secondary" onClick={() => setCloseOpen(true)}>
            Close Position
          </Button>
          <Button variant="destructive" onClick={() => setDeleteConfirmOpen(true)}>
            Delete
          </Button>
        </div>
        )}
        </div>
      </div>

      <Modal
        isOpen={editOpen}
        onClose={() => setEditOpen(false)}
        title="Edit Holding"
        size="md"
      >
        <HoldingForm
          {...holdingFormDefaults(holding)}
          transactionBacked={buyLots.length > 0}
          onSubmit={handleEdit}
          onCancel={() => setEditOpen(false)}
        />
      </Modal>

      <ClosePositionDialog
        holding={isClosed ? null : holding}
        isOpen={closeOpen}
        onClose={() => setCloseOpen(false)}
        onClosed={onClose}
      />

      <DeleteHoldingDialog
        holding={holding}
        isOpen={deleteConfirmOpen}
        onClose={() => setDeleteConfirmOpen(false)}
        onDeleted={onClose}
      />
    </>,
    document.body
  )
}
