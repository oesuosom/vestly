/**
 * EMaklerImportFlow — the processing → preview → import steps of the eMakler import.
 *
 * The upload step, file detection, and Modal wrapper are handled by
 * UnifiedImportModal.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { usePortfolio, type ImportAction } from '@/context/PortfolioContext'
import { useSettings } from '@/context/SettingsContext'
import {
  parseEMaklerOrderHistory,
  parseEMaklerPortfolio,
  type EMaklerOrderRow,
  type EMaklerPortfolioRow,
} from '@/importers/eMaklerParser'
import {
  buildEMaklerImport,
  importedEMaklerOrderKeys,
  withSplits,
  type EMaklerHoldingResult,
  type EMaklerImportResult,
} from '@/importers/eMaklerImport'
import { parsePolishNumber } from '@/importers/csvParser'
import { ASSET_CATEGORY_LABELS, assetCategoryOptions } from '@/domain/assetCategories'
import { resolveTransactionTicker } from '@/domain/calculations'
import { splitsOf, type SplitBook } from '@/domain/splits'
import { lookUpMissingSplits, type SplitStock } from '@/services/market-data/splitLookup'
import { formatPLN, plural } from '@/utils/formatters'
import { staticLookupInstrument } from '@/domain/instrumentLookup'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { Dropdown } from '@/components/ui/Dropdown'
import type { Settings, Transaction } from '@/types'
import { CircleInfo } from '@/generated/icons'
import { InlineAlert } from '@/components/ui/InlineAlert'
import { hasErrors, type MissingHolding } from '@/domain/missingHoldings'
import { planHoldingSync, type HoldingSyncRow } from '@/domain/holdingSync'
import { loadSplitBook } from '@/storage/splitStorage'
import { buildSyncSummary, type SyncStats } from './doneSummary'
import { HoldingSyncStep } from './HoldingSyncStep'
import { useApplyHoldingSync } from './useApplyHoldingSync'
import { useStillOpen } from './useStillOpen'
import { ImportDoneCard, ImportErrorCard, ImportSpinnerCard } from './ImportCards'
import { NotInFile, WrongAccountNote } from './NotInFile'
import { soldChoiceCloses, soldChoiceErrors, type SoldChoices } from './soldChoices'
import {
  costHint,
  eMaklerTransactions,
  holdingKey,
  planEMaklerPreview,
  type EMaklerPreviewRow,
  type PreviewPlan,
  type RowAction,
} from './eMaklerPreview'
import type { ImportFlowProps } from './devSeed'
import { todayISO } from '@/utils/today'
import { ImportScrollBody } from './ImportScrollBody'
import { IMPORT_CARD } from './importLayout'


type EMaklerImportFlowProps = ImportFlowProps<Step, EMaklerImportFlowDevState> & {
  accountName: string
  /** Already-classified files. At least one must be portfolio or order_history. */
  files: { file: File; type: 'portfolio' | 'order_history' }[]
}

type Step = 'processing' | 'preview' | 'sync' | 'done'

/** Dev-only seedable state for the `/dev` showcase. */
export type EMaklerImportFlowDevState = {
  importResult: EMaklerImportResult
  previewRows: EMaklerPreviewRow[]
  missingHoldings: MissingHolding[]
  ordersOnlyMode: boolean
  doneStats: SyncStats
}

const CATEGORY_OPTIONS = assetCategoryOptions(['stock', 'etf'])

/** Preview table column widths (px) — taken verbatim from Figma. Their sum
 *  exceeds the modal width, so the table scrolls horizontally. */
const PREVIEW_COLUMNS: { label: string; width: number; align?: 'right' }[] = [
  { label: 'Status', width: 112 },
  { label: 'Name', width: 176 },
  { label: 'Exchange', width: 64 },
  { label: 'Ticker', width: 112 },
  { label: 'Qty', width: 64 },
  { label: 'Purchase (PLN)', width: 128, align: 'right' },
  { label: 'Current (PLN)', width: 128, align: 'right' },
  { label: 'Category', width: 112 },
]
const PREVIEW_TABLE_WIDTH = PREVIEW_COLUMNS.reduce((sum, c) => sum + c.width, 0)

type ProcessOutcome =
  | { error: string }
  | { result: EMaklerImportResult; ordersOnlyMode: boolean }

/** Parses the selected files and builds the import. Never rejects — failures come back as `{ error }`. */
async function processEMaklerFiles(
  files: EMaklerImportFlowProps['files'],
  settings: Settings,
  existingKeys: Set<string>,
): Promise<ProcessOutcome> {
  try {
    const portfolioFile = files.find((f) => f.type === 'portfolio')?.file
    const orderFile = files.find((f) => f.type === 'order_history')?.file

    let portfolioRows: EMaklerPortfolioRow[] = []
    let orderRows: EMaklerOrderRow[] = []

    if (portfolioFile) {
      portfolioRows = await parseEMaklerPortfolio(portfolioFile)
    }
    if (orderFile) {
      orderRows = await parseEMaklerOrderHistory(orderFile)
    }

    if (portfolioRows.length === 0 && orderRows.length === 0) {
      return { error: 'No data could be parsed from the selected files. Please check the files and try again.' }
    }

    const result = await buildEMaklerImport(portfolioRows, orderRows, existingKeys, settings)
    return { result, ordersOnlyMode: portfolioRows.length === 0 && orderRows.length > 0 }
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'An unexpected error occurred during processing.' }
  }
}

/**
 * The position key a new holding is saved under: the typed ticker, or the one
 * its name resolves to, as `holdingPositionKey` reads it once saved.
 */
function newHoldingKey(h: EMaklerHoldingResult, typed: string | undefined): string | undefined {
  return resolveTransactionTicker({ ticker: typed?.trim() || undefined, instrument: h.name })
}

/** Pre-populate ticker inputs from the static instrument lookup, keyed by holding index. */
function initialTickerInputs(result: EMaklerImportResult): Record<number, string> {
  const initial: Record<number, string> = {}
  result.holdings.forEach((h, i) => {
    const resolved = staticLookupInstrument(h.name)
    if (resolved?.ticker) initial[i] = resolved.ticker
  })
  return initial
}

export function EMaklerImportFlow({
  accountId,
  accountName,
  files,
  onComplete,
  onBack,
  onDoneChange,
  devSeed,
}: EMaklerImportFlowProps) {
  const { accounts, transactions, splits, importHoldings, importTransactions, closeImportedHoldings } = usePortfolio()
  const settings = useSettings()
  const stillOpen = useStillOpen()

  // Wizard state
  const [step, setStep] = useState<Step>(devSeed?.step ?? 'processing')
  const [processingError, setProcessingError] = useState<string | null>(null)

  // Import result
  const [importResult, setImportResult] = useState<EMaklerImportResult | null>(devSeed?.state?.importResult ?? null)
  const [ordersOnlyMode, setOrdersOnlyMode] = useState(devSeed?.state?.ordersOnlyMode ?? false)

  // Per-row overrides
  const [categoryOverrides, setCategoryOverrides] = useState<Record<number, 'stock' | 'etf'>>({})
  const [purchasePriceInputs, setPurchasePriceInputs] = useState<Record<number, string>>({})
  const [tickerInputs, setTickerInputs] = useState<Record<number, string>>(() =>
    devSeed?.state?.importResult ? initialTickerInputs(devSeed.state.importResult) : {},
  )

  // Holdings missing from a portfolio file: kept unless marked as sold.
  const [soldChoices, setSoldChoices] = useState<SoldChoices>({})
  const [today] = useState(todayISO)

  // Splits being looked up, and the confirm waiting for them.
  const lookups = useRef<Promise<void>>(Promise.resolve())
  const [confirming, setConfirming] = useState(false)

  // Done
  const [doneStats, setDoneStats] = useState<SyncStats>(devSeed?.state?.doneStats ?? { updated: 0, added: 0, closed: 0 })

  /** Orders this import recorded as transactions. */
  const [recorded, setRecorded] = useState(0)

  // Order history alone: what its trades change in the holdings it kept.
  const applyHoldingSync = useApplyHoldingSync()
  const [syncRows, setSyncRows] = useState<HoldingSyncRow[]>([])
  const [syncLog, setSyncLog] = useState<Transaction[]>([])

  // Tell the parent modal when we're on the full-bleed success card (no header).
  useEffect(() => {
    onDoneChange?.(step === 'done')
  }, [step, onDoneChange])

  // ─── Processing ────────────────────────

  // Applies a processing outcome. Only ever called from a promise callback, so
  // the mount effect below never sets state synchronously.
  function applyProcessed(outcome: ProcessOutcome) {
    if ('error' in outcome) {
      setProcessingError(outcome.error)
      return
    }
    setOrdersOnlyMode(outcome.ordersOnlyMode)
    setImportResult(outcome.result)
    setSoldChoices({})
    setTickerInputs(initialTickerInputs(outcome.result))
    setStep('preview')
  }

  // Auto-process on mount
  useEffect(() => {
    if (devSeed) return // dev showcase: state is pre-seeded, skip parsing
    void processEMaklerFiles(files, settings, importedEMaklerOrderKeys(transactions)).then(applyProcessed)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // ─── Preview rows (sync against existing) ─────────

  const account = accounts.find((a) => a.id === accountId)

  // Worked out once per parsed upload, against the account as it was then,
  // so the rows don't shift while the person fills them in (or once the
  // import itself changes the account).
  const [planned, setPlanned] = useState<{ for: EMaklerImportResult; plan: PreviewPlan } | null>(null)
  if (importResult && planned?.for !== importResult && !devSeed) {
    setPlanned({ for: importResult, plan: planEMaklerPreview(importResult, ordersOnlyMode, account, transactions) })
  }
  const plan = planned?.for === importResult ? planned.plan : null
  const computedPreviewRows = plan?.rows ?? []
  const missingHoldings = useMemo(
    () => devSeed?.state?.missingHoldings ?? plan?.missing ?? [],
    [devSeed, plan],
  )
  const noOverlap = plan?.noOverlap ?? false

  // Dev showcase can inject a mixed add/update/sold preview directly.
  const previewRows = devSeed?.state?.previewRows ?? computedPreviewRows

  /**
   * A new holding with the cost worked out again with its stock's splits
   * (#128): the files are read before its ticker is typed, so their cost
   * can't count them. Other rows don't take their cost from the orders.
   */
  function withRowSplits(row: EMaklerPreviewRow, i: number, book: SplitBook): EMaklerHoldingResult | undefined {
    const h = row.importHolding
    if (!h || row.action !== 'add') return h
    return withSplits(h, splitsOf(book, newHoldingKey(h, tickerInputs[i])))
  }

  /** The ticker each uploaded order is filed under: its holding's, or the one typed for a new holding. */
  function uploadTickers(): Map<string, string> {
    const tickers = new Map<string, string>()
    for (const h of account?.holdings ?? []) {
      if (h.ticker && !h.isSynthetic) tickers.set(holdingKey(h.name, h.exchange), h.ticker)
    }
    previewRows.forEach((row, i) => {
      const typed = row.action === 'add' ? tickerInputs[i]?.trim().toUpperCase() : undefined
      if (row.importHolding && typed) tickers.set(holdingKey(row.importHolding.name, row.importHolding.exchange), typed)
    })
    return tickers
  }

  /**
   * Look up the splits of the stocks this upload trades and the new holdings
   * it adds, where they aren't known yet. Lookups run one after another, so a
   * later one skips what an earlier one found.
   */
  function lookUpUploadSplits(): Promise<void> {
    if (!importResult || devSeed) return lookups.current
    const tickers = uploadTickers()
    const txns = eMaklerTransactions(importResult, accountId, (name, exchange) => tickers.get(holdingKey(name, exchange)), '')
    const stocks: SplitStock[] = previewRows.flatMap((row, i) => {
      const h = row.importHolding
      const key = h && row.action === 'add' && h.costWalk ? newHoldingKey(h, tickerInputs[i]) : undefined
      return h && key ? [{ key, ticker: key, exchange: h.exchange, from: h.purchaseDate }] : []
    })
    lookups.current = lookups.current.then(() => lookUpMissingSplits(accounts, [...transactions, ...txns], settings, stocks))
    return lookups.current
  }

  // Once the preview opens, for the tickers filled in from the instrument list.
  useEffect(() => {
    if (step === 'preview') void lookUpUploadSplits()
  }, [step, plan]) // eslint-disable-line react-hooks/exhaustive-deps

  const closeCount = Object.keys(soldChoices).length
  /** The file's orders not imported yet: trades that are over leave no holding to show. */
  const orderCount = importResult?.transactions.length ?? 0
  const soldErrors = useMemo(
    () => soldChoiceErrors(soldChoices, missingHoldings, account, transactions, today),
    [soldChoices, missingHoldings, account, transactions, today],
  )
  const soldInvalid = Object.values(soldErrors).some(hasErrors)

  const counts = useMemo(() => {
    let updates = 0; let adds = 0; let sold = 0; let kept = 0; let missingCostBasis = 0
    for (const row of previewRows) {
      if (row.action === 'update') updates++
      else if (row.action === 'add') adds++
      else if (row.action === 'sold') sold++
      else if (row.action === 'kept') kept++
      // Only a new holding takes its purchase price from the import.
      if (row.action === 'add' && row.importHolding?.status === 'missing_cost_basis') missingCostBasis++
    }
    return { updates, adds, sold, kept, missingCostBasis }
  }, [previewRows])

  const footerCounter = useMemo(() => {
    const parts: string[] = []
    if (counts.updates > 0) parts.push(`${counts.updates} update${counts.updates !== 1 ? 's' : ''}`)
    if (counts.adds > 0) parts.push(`${counts.adds} new`)
    if (counts.sold + closeCount > 0) parts.push(`${counts.sold + closeCount} to close`)
    if (counts.kept > 0) parts.push(`${counts.kept} kept`)
    if (counts.missingCostBasis > 0) parts.push(`${counts.missingCostBasis} missing cost basis`)
    if (importResult && importResult.duplicatesSkipped > 0) {
      parts.push(`${importResult.duplicatesSkipped} duplicate order${importResult.duplicatesSkipped !== 1 ? 's' : ''} skipped`)
    }
    return parts.join(', ')
  }, [counts, closeCount, importResult])

  // ─── Confirm import ───────────────────

  async function handleConfirm() {
    if (!importResult || confirming) return
    setConfirming(true)
    // Splits of the tickers typed since the preview opened (#128).
    await lookUpUploadSplits()
    if (!stillOpen()) return
    const book = loadSplitBook(accounts)

    const actions: ImportAction[] = []

    for (let i = 0; i < previewRows.length; i++) {
      const row = previewRows[i]
      // Kept rows change nothing: their orders are recorded below.
      const h = withRowSplits(row, i, book)
      if (!h || row.action === 'kept') continue

      if (row.action === 'update' && row.existingHolding) {
        actions.push({
          type: 'update',
          existingId: row.existingHolding.id,
          quantity: h.quantity,
          currentPrice: h.currentPrice,
          ...(h.currency && { currency: h.currency, currencySource: 'emakler' as const }),
        })
      } else {
        let purchasePricePLN = h.purchasePrice
        if (h.status === 'missing_cost_basis' && purchasePriceInputs[i]) {
          const parsed = parsePolishNumber(purchasePriceInputs[i])
          if (!isNaN(parsed) && parsed > 0) purchasePricePLN = parsed
        }
        const ticker = tickerInputs[i]?.trim().toUpperCase() || undefined
        actions.push({
          type: 'add',
          holding: {
            name: h.name,
            ticker,
            exchange: h.exchange,
            ...(h.currency && { currency: h.currency, currencySource: 'emakler' as const }),
            category: categoryOverrides[i] ?? h.category,
            quantity: h.quantity,
            purchasePrice: purchasePricePLN,
            currentPrice: h.currentPrice,
            purchaseDate: h.purchaseDate,
          },
        })
      }
    }

    const stats = actions.length > 0 ? importHoldings(accountId, actions) : { updated: 0, added: 0 }

    // Record the executed orders (buys and sells), filed under the holding's
    // ticker where the account holds the instrument or one was typed for it.
    const tickers = uploadTickers()
    const txns = eMaklerTransactions(importResult, accountId, (name, exchange) => tickers.get(holdingKey(name, exchange)), new Date().toISOString())
    let log = transactions
    if (txns.length > 0) {
      const imported = importTransactions(txns, accountId)
      log = imported.mergedTransactions
      setRecorded(imported.added)
    }

    // Close what an upload sale sold, and what was marked as sold. Nothing is deleted.
    const closed = closeImportedHoldings(accountId, [
      ...previewRows.flatMap((row) => (row.action === 'sold' && row.existingHolding ? [{ holdingId: row.existingHolding.id, sales: txns }] : [])),
      ...soldChoiceCloses(soldChoices, missingHoldings, txns),
    ], log)
    setDoneStats({ ...stats, closed: closed.length })

    // Order history alone kept the holdings it has orders for; offer the
    // changes its trades imply, the same step as the XTB and Revolut imports.
    const rows = ordersOnlyMode && account ? planHoldingSync(account, log, txns, book) : []
    if (rows.length > 0) {
      setSyncRows(rows)
      setSyncLog(log)
      setStep('sync')
      return
    }
    setStep('done')
  }

  function handleConfirmSync() {
    const result = applyHoldingSync(accountId, syncRows, syncLog)
    setDoneStats((prev) => ({ ...prev, updated: prev.updated + result.updated, closed: prev.closed + result.closed }))
    setStep('done')
  }

  // ─── Done close ────────────────────────

  function handleDoneClose() {
    onComplete(buildSyncSummary(doneStats, accountName, recorded))
  }

  // ─── Render ────────────────────────────

  if (processingError) {
    return (
      <ImportErrorCard
        message={processingError}
        onBack={onBack}
      />
    )
  }

  if (step === 'processing') {
    return (
      <ImportSpinnerCard
        message="Parsing files and fetching NBP exchange rates…"
        detail="This may take a few seconds for foreign-currency holdings."
      />
    )
  }

  if (step === 'preview' && importResult) {
    return (
      <div className={IMPORT_CARD}>
        <ImportScrollBody className="p-5 flex flex-col gap-5">
          {ordersOnlyMode && counts.adds > 0 && (
            <InlineAlert variant="warning">
              Only order history was provided — current prices are unknown and will be set to 0.
              Use the price refresh on Home after import to populate them.
            </InlineAlert>
          )}
          {counts.kept > 0 && (
            <p className="text-sm text-accent tracking-[-0.35px]">
              Order history alone doesn’t change holdings you already have. Kept ones stay as they
              are; their orders are recorded as transactions.
            </p>
          )}

          {importResult.warnings.map((w, i) => (
            <InlineAlert key={i} variant="warning">{w}</InlineAlert>
          ))}

          {noOverlap && (
            <InlineAlert variant="warning"><WrongAccountNote accountName={accountName} /></InlineAlert>
          )}

          {previewRows.length === 0 && missingHoldings.length === 0 ? (
            <p className="text-sm text-accent text-center py-6">
              {orderCount > 0
                ? `${plural(orderCount, 'order')} to record as transactions. ${orderCount === 1 ? 'It doesn’t' : 'They don’t'} change your holdings.`
                : 'No changes detected — your holdings are already up to date.'}
            </p>
          ) : previewRows.length > 0 && (
            <div className="border border-border rounded-lg overflow-hidden">
              {/* Fixed Figma column widths (via colgroup); the table is wider than
                  the modal, so it scrolls horizontally. Headers/labels never wrap. */}
              <div className="overflow-x-auto">
                <table className="table-fixed border-collapse" style={{ width: PREVIEW_TABLE_WIDTH }}>
                  <colgroup>
                    {PREVIEW_COLUMNS.map((c) => (
                      <col key={c.label} style={{ width: c.width }} />
                    ))}
                  </colgroup>
                  <thead>
                    <tr className="bg-muted border-b border-borderLight">
                      {PREVIEW_COLUMNS.map((c, idx) => (
                        <th
                          key={c.label}
                          className={`h-11 px-3 align-middle ${c.align === 'right' ? 'text-right' : 'text-left'} ${idx < PREVIEW_COLUMNS.length - 1 ? 'border-r border-borderLight' : ''}`}
                        >
                          <span className="block truncate text-xs font-medium text-accent">{c.label}</span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {previewRows.map((row, i) => {
                      const h = withRowSplits(row, i, splits)
                      const fxTitle = h ? costHint(h) : undefined
                      // Only a new holding takes its purchase price and category from
                      // the import; every other row shows what the holding keeps.
                      const isNew = row.action === 'add'
                      // Sold and kept rows show the holding as it stands, read as
                      // disabled: dim every cell but the status badge.
                      const fromExisting = row.action === 'sold' || row.action === 'kept'
                      const dim = fromExisting ? 'opacity-50' : ''
                      return (
                        <tr key={i} className="border-b border-borderLight last:border-b-0">
                          {/* Status */}
                          <td className="h-11 px-3 align-middle border-r border-borderLight">
                            <StatusBadge action={row.action} />
                          </td>

                          {/* Name */}
                          <td className={`h-11 px-3 align-middle border-r border-borderLight ${dim}`}>
                            <div className="truncate text-xs text-foreground">
                              {fromExisting ? row.existingHolding?.name : h?.name}
                            </div>
                          </td>

                          {/* Exchange */}
                          <td className={`h-11 px-3 align-middle border-r border-borderLight ${dim}`}>
                            <span className={`block truncate text-xs ${fromExisting ? 'text-foreground' : 'text-accent'}`}>
                              {(fromExisting ? row.existingHolding?.exchange : h?.exchange) ?? '—'}
                            </span>
                          </td>

                          {/* Ticker */}
                          {isNew ? (
                            <td className="h-11 px-3 align-middle border-r border-borderLight">
                              <input
                                type="text"
                                placeholder="e.g. AAA"
                                value={tickerInputs[i] ?? ''}
                                onChange={(e) => setTickerInputs((prev) => ({ ...prev, [i]: e.target.value }))}
                                onBlur={() => void lookUpUploadSplits()}
                                maxLength={12}
                                className="w-full bg-transparent text-xs uppercase text-foreground placeholder:normal-case placeholder:text-accent focus:outline-none"
                              />
                            </td>
                          ) : (
                            <td className={`h-11 px-3 align-middle border-r border-borderLight ${dim}`}>
                              <span className={`block truncate text-xs ${fromExisting ? 'text-foreground' : 'text-accent'}`}>{row.existingHolding?.ticker ?? '—'}</span>
                            </td>
                          )}

                          {/* Qty */}
                          <td className={`h-11 px-3 align-middle border-r border-borderLight ${dim}`}>
                            <span className="block truncate text-xs text-foreground">
                              {fromExisting ? row.existingHolding?.quantity ?? '—' : h?.quantity}
                            </span>
                          </td>

                          {/* Purchase price */}
                          {!isNew ? (
                            <td className={`h-11 px-3 align-middle border-r border-borderLight ${dim}`}>
                              <span className="block truncate text-xs text-foreground text-right">
                                {row.existingHolding ? formatPLN(row.existingHolding.purchasePrice) : '—'}
                              </span>
                            </td>
                          ) : h?.status === 'missing_cost_basis' ? (
                            <td className="h-11 px-3 align-middle border-r border-borderLight relative">
                              <CostBasisMarker />
                              <div className="flex items-center justify-end gap-1">
                                <input
                                  type="text"
                                  inputMode="decimal"
                                  placeholder="Enter"
                                  value={purchasePriceInputs[i] ?? ''}
                                  onChange={(e) =>
                                    setPurchasePriceInputs((prev) => ({
                                      ...prev,
                                      // Digits and decimal separators only.
                                      [i]: e.target.value.replace(/[^0-9.,]/g, ''),
                                    }))
                                  }
                                  className="min-w-0 flex-1 bg-transparent text-xs text-right text-foreground placeholder:text-accent focus:outline-none"
                                />
                                <span className="shrink-0 text-xs text-accent">PLN</span>
                              </div>
                            </td>
                          ) : (
                            <td className="h-11 px-3 align-middle border-r border-borderLight" title={fxTitle}>
                              <div className="flex items-center gap-1">
                                {fxTitle && <CircleInfo size={16} className="shrink-0 text-accent" />}
                                <span className="flex-1 min-w-0 truncate text-xs text-foreground text-right">
                                  {h ? formatPLN(h.purchasePrice) : '—'}
                                </span>
                              </div>
                            </td>
                          )}

                          {/* Current price */}
                          <td className={`h-11 px-3 align-middle border-r border-borderLight ${dim}`}>
                            <span className="block truncate text-xs text-foreground text-right">
                              {fromExisting
                                ? row.existingHolding ? formatPLN(row.existingHolding.currentPrice) : '—'
                                : ordersOnlyMode ? '—' : h ? formatPLN(h.currentPrice) : '—'}
                            </span>
                          </td>

                          {/* Category */}
                          {!isNew ? (
                            <td className={`h-11 px-3 align-middle ${dim}`}>
                              <span className="block truncate text-xs text-foreground">{row.existingHolding ? ASSET_CATEGORY_LABELS[row.existingHolding.category] : '—'}</span>
                            </td>
                          ) : (
                            <td className="h-11 p-0 align-middle">
                              <div className="h-11">
                                <Dropdown
                                  variant="cell"
                                  value={categoryOverrides[i] ?? h?.category ?? 'stock'}
                                  onChange={(v) => setCategoryOverrides((prev) => ({ ...prev, [i]: v as 'stock' | 'etf' }))}
                                  options={CATEGORY_OPTIONS}
                                />
                              </div>
                            </td>
                          )}
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <NotInFile
            missing={missingHoldings}
            choices={soldChoices}
            onChange={setSoldChoices}
            errors={soldErrors}
            today={today}
          />

          {counts.missingCostBasis > 0 && (
            <p className="text-sm text-accent tracking-[-0.35px]">
              Marked holdings have no order-history match. Enter a purchase price in PLN, or leave
              blank to import with zero cost basis and update it later.
            </p>
          )}
        </ImportScrollBody>

        <div className="border-t border-borderLight p-5 flex items-center gap-2">
          <p className="flex-1 min-w-0 truncate text-sm font-medium text-accent tracking-[-0.35px]">{footerCounter}</p>
          <Button variant="secondary" onClick={onBack} disabled={confirming} className="w-20">Back</Button>
          <Button
            variant="primary"
            onClick={() => void handleConfirm()}
            disabled={(previewRows.length === 0 && closeCount === 0 && orderCount === 0) || soldInvalid || confirming}
          >
            {confirming ? 'Importing…' : 'Confirm Import'}
          </Button>
        </div>
      </div>
    )
  }

  if (step === 'sync') {
    return <HoldingSyncStep rows={syncRows} onConfirm={handleConfirmSync} onSkip={() => setStep('done')} />
  }

  if (step === 'done') {
    return (
      <ImportDoneCard
        message={buildSyncSummary(doneStats, accountName, recorded)}
        detail="eMakler holdings are now in sync."
        onDone={handleDoneClose}
      />
    )
  }

  return null
}

/** Small rounded-corner marker (Figma) flagging a missing-cost-basis cell. */
function CostBasisMarker() {
  return (
    <svg
      className="absolute left-1 top-1 text-negative"
      width="7"
      height="7"
      viewBox="0 0 6.58779 6.58779"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M5.58579 0H4C1.79086 0 0 1.79086 0 4V5.58579C0 6.47669 1.07714 6.92286 1.70711 6.29289L6.29289 1.70711C6.92286 1.07714 6.47669 0 5.58579 0Z"
        fill="currentColor"
      />
    </svg>
  )
}

function StatusBadge({ action }: { action: RowAction }) {
  switch (action) {
    case 'update':
      return <Badge variant="blue">Update</Badge>
    case 'add':
      return <Badge variant="positive">New</Badge>
    case 'sold':
      return <Badge variant="neutral">Sold</Badge>
    case 'kept':
      return <Badge variant="neutral">Kept</Badge>
  }
}
