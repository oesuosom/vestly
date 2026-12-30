/**
 * UnifiedImportModal — single entry point for all file imports.
 *
 * Wizard steps:
 * 1. upload  — full-modal drop zone, auto-detects format, tags each file
 * 2. account — select (or confirm) the target account, with a holding-type preview
 * 3. flow    — delegates to CSVImportFlow / EMaklerImportFlow / XTBTransactionFlow /
 *              XTBConfirmationFlow / RevolutStatementFlow
 *
 * The dialog is capped at 576 px (less on short screens): each step's middle
 * scrolls (`ImportScrollBody`) while the header and footer stay put.
 */
import { useMemo, useRef, useState, type ChangeEvent, type DragEvent } from 'react'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { Dropdown, type DropdownOption } from '@/components/ui/Dropdown'
import { ACCOUNT_TYPE_LABELS } from '@/domain/accountTypes'
import { usePortfolio } from '@/context/PortfolioContext'
import { useSettings } from '@/context/SettingsContext'
import { canResolveExchangeRates } from '@/importers/eMaklerImport'
import { fileToCSVText, IMPORT_FILE_ACCEPT } from '@/importers/xlsReader'
import { parseCSVRaw, detectFormat } from '@/importers/csvParser'
import {
  detectFileFormats,
  type DetectedFormat,
  type DetectedFormatType,
} from '@/importers/formatDetector'
import { CSVImportFlow } from './CSVImportFlow'
import { EMaklerImportFlow } from './EMaklerImportFlow'
import { XTBTransactionFlow } from './XTBTransactionFlow'
import { XTBConfirmationFlow } from './XTBConfirmationFlow'
import { FORMAT_SPECS, type BadgeVariant } from './importFormats'
import { RevolutStatementFlow } from './RevolutStatementFlow'
import { InlineAlert } from '@/components/ui/InlineAlert'
import type { AccountType } from '@/types'
import { Cross, Clipboard, FolderOpenedBold } from '@/generated/icons'
import { ImportScrollBody } from './ImportScrollBody'
import { IMPORT_CARD } from './importLayout'

export type UnifiedImportModalProps = {
  isOpen: boolean
  onClose: () => void
  preselectedAccountId?: string
  onImportDone?: (message: string) => void
}

type Step = 'upload' | 'account' | 'flow'

type UploadedFile = {
  file: File
  format: DetectedFormat
}

/**
 * The files one import takes, decided by the first supported one: every daily
 * confirmation, eMakler's portfolio with its order history, or that file alone.
 */
function filesToImport(files: UploadedFile[]): UploadedFile[] {
  const first = files.find((uf) => uf.format.type !== 'unsupported')
  if (!first) return []
  const ofType = (type: DetectedFormatType) => files.filter((uf) => uf.format.type === type)
  switch (first.format.type) {
    case 'xtb_confirmation':
      return ofType('xtb_confirmation')
    case 'emakler_portfolio':
    case 'emakler_order_history':
      return [...ofType('emakler_portfolio').slice(0, 1), ...ofType('emakler_order_history').slice(0, 1)]
    default:
      return [first]
  }
}

/** Card gradient wash colour for each badge variant (matches the account-modal pattern). */
const VARIANT_ACCENT: Record<BadgeVariant, string> = {
  blue: 'var(--color-blue-foreground)',
  teal: 'var(--color-teal-foreground)',
  purple: 'var(--color-purple-foreground)',
  orange: 'var(--color-orange-foreground)',
  neutral: 'var(--color-neutral-foreground)',
  warning: 'var(--color-warning-foreground)',
  negative: 'var(--color-negative-foreground)',
}

export function UnifiedImportModal({
  isOpen,
  onClose,
  preselectedAccountId,
  onImportDone,
}: UnifiedImportModalProps) {
  const { accounts } = usePortfolio()
  const settings = useSettings()

  // Wizard
  const [step, setStep] = useState<Step>('upload')
  const [dragOver, setDragOver] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Upload
  const [uploadedFiles, setUploadedFiles] = useState<UploadedFile[]>([])
  const [detecting, setDetecting] = useState(false)

  // Account selection: the account picked in the dropdown, or null before one is,
  // with the account types suggested when it was picked. Continue stores the
  // account shown there, so it can't change during the import.
  const [picked, setPicked] = useState<{ accountId: string; suggestedFor: string } | null>(null)

  // CSV data prepared for CSVImportFlow (populated when advancing from account step)
  const [csvHeaders, setCsvHeaders] = useState<string[]>([])
  const [csvRows, setCsvRows] = useState<Record<string, string>[]>([])

  // True while the delegated flow shows its full-bleed success card (header hidden).
  const [flowDone, setFlowDone] = useState(false)

  // ─── Derived ───────────────────────────

  /** The "primary" detected format (first non-unsupported file). */
  const primaryFormat: DetectedFormat | null = useMemo(
    () => uploadedFiles.find((uf) => uf.format.type !== 'unsupported')?.format ?? null,
    [uploadedFiles],
  )
  const importedFiles = filesToImport(uploadedFiles)

  const primaryFormatType: DetectedFormatType | null = primaryFormat?.type ?? null

  /** Suggested account types for the detected format. */
  const suggestedAccountTypes: AccountType[] = useMemo(() => {
    if (!primaryFormatType) return []
    return FORMAT_SPECS[primaryFormatType].accounts
  }, [primaryFormatType])

  /** The suggestion as text, to tell whether another file changed it. */
  const suggestedFor = suggestedAccountTypes.join()

  /** Accounts of a suggested type, or every account when there are none. */
  const fittingAccounts = useMemo(() => {
    const fitting = accounts.filter((a) => suggestedAccountTypes.includes(a.type))
    return fitting.length > 0 ? fitting : accounts
  }, [accounts, suggestedAccountTypes])

  /**
   * Every account, the fitting ones first. The rest are offered too: a type that
   * isn't suggested can still be right, e.g. an XTB file for an IKE or IKZE at XTB.
   */
  const accountOptions: DropdownOption[] = useMemo(
    () => [...fittingAccounts, ...accounts.filter((a) => !fittingAccounts.includes(a))].map((a) => ({
      value: a.id,
      label: `${a.name} (${ACCOUNT_TYPE_LABELS[a.type]})`,
    })),
    [accounts, fittingAccounts],
  )

  /**
   * The picked account, unless a different kind of file has replaced the one it
   * was picked for and it doesn't fit the new one.
   */
  const keptAccountId =
    picked && (picked.suggestedFor === suggestedFor || fittingAccounts.some((a) => a.id === picked.accountId))
      ? picked.accountId
      : undefined

  /**
   * The account the dropdown shows and the import goes into. Always one of
   * `accountOptions`: the one picked, else the one the window was opened from,
   * else the first that fits.
   */
  const targetAccountId =
    [keptAccountId, preselectedAccountId].find((id) => accountOptions.some((o) => o.value === id)) ??
    accountOptions[0]?.value ??
    ''

  const selectedAccount = useMemo(
    () => accounts.find((a) => a.id === picked?.accountId),
    [accounts, picked],
  )

  const hasUnsupported = uploadedFiles.some((uf) => uf.format.type === 'unsupported')
  /** Files this import has to leave out: supported, but not together with the first one. */
  const leftForLater = uploadedFiles
    .filter((uf) => uf.format.type !== 'unsupported' && !importedFiles.includes(uf))
    .map((uf) => uf.file.name)
  const allUnsupported = uploadedFiles.length > 0 && uploadedFiles.every((uf) => uf.format.type === 'unsupported')
  const isEMakler = primaryFormatType === 'emakler_portfolio' || primaryFormatType === 'emakler_order_history'

  // ─── Helpers ───────────────────────────

  function pickAccount(accountId: string) {
    setPicked({ accountId, suggestedFor })
  }

  function reset() {
    setStep('upload')
    setDragOver(false)
    setUploadedFiles([])
    setDetecting(false)
    setPicked(null)
    setCsvHeaders([])
    setCsvRows([])
    setFlowDone(false)
  }

  function handleClose() {
    reset()
    onClose()
  }

  // ─── File detection ────────────────────

  async function detectFiles(files: File[]) {
    setDetecting(true)
    // Files are independent, and PDF detection decodes the document — detect in
    // parallel rather than one at a time.
    const formats = await detectFileFormats(files)
    const results: UploadedFile[] = files.map((file, i) => ({ file, format: formats[i] }))
    setUploadedFiles((prev) => [...prev, ...results])
    setDetecting(false)
  }

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? [])
    e.target.value = ''
    if (files.length > 0) void detectFiles(files)
  }

  function handleDragOver(e: DragEvent) {
    e.preventDefault()
    setDragOver(true)
  }

  function handleDrop(e: DragEvent) {
    e.preventDefault()
    setDragOver(false)
    const files = Array.from(e.dataTransfer.files)
    if (files.length > 0) void detectFiles(files)
  }

  function removeFile(index: number) {
    setUploadedFiles((prev) => prev.filter((_, i) => i !== index))
  }

  // ─── Navigation ────────────────────────

  async function handleContinueToFlow() {
    if (!targetAccountId || !primaryFormat) return
    pickAccount(targetAccountId)

    // For CSV-based formats, pre-parse the CSV text
    const csvFormats: DetectedFormatType[] = ['pko_ike', 'unknown_csv']
    if (csvFormats.includes(primaryFormat.type)) {
      const text = await fileToCSVText(importedFiles[0].file)
      const { headers, rows } = parseCSVRaw(text)
      setCsvHeaders(headers)
      setCsvRows(rows)
    }

    setStep('flow')
  }

  function handleFlowComplete(message: string) {
    onImportDone?.(message)
    reset()
    onClose()
  }

  function handleFlowBack() {
    setFlowDone(false)
    setStep('account')
  }

  // ─── Render ────────────────────────────

  const isCardStep = step === 'upload' || step === 'account'
  const holdingMeta = primaryFormatType ? FORMAT_SPECS[primaryFormatType].badge : null

  const canContinueUpload = primaryFormat !== null && !detecting

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title="Import"
      size="lg"
      accentColor={step === 'account' && holdingMeta ? VARIANT_ACCENT[holdingMeta.variant] : undefined}
      preview={isCardStep ? (step === 'upload' ? uploadPreview() : accountPreview()) : undefined}
      hideHeader={step === 'flow' && flowDone}
      onDragOver={step === 'upload' ? handleDragOver : undefined}
      onDragLeave={step === 'upload' ? () => setDragOver(false) : undefined}
      onDrop={step === 'upload' ? handleDrop : undefined}
      dragActive={step === 'upload' && dragOver}
      capHeight
    >
      {/* ── Step 1: Upload ─────────────────────────────── */}
      {/* The white surface only appears once files are present — the empty state
          sits directly on the modal background (per Figma). */}
      {step === 'upload' && (
        <div
          className={`rounded-lg overflow-hidden flex flex-col min-h-0 ${
            uploadedFiles.length > 0 ? 'bg-surface shadow-xs' : ''
          }`}
        >
          {uploadedFiles.length > 0 && (
            <ImportScrollBody className="p-5 flex flex-col gap-5">
              <div className="flex flex-col gap-2">
                {uploadedFiles.map((uf, i) => (
                  <FileRow key={i} file={uf} onRemove={() => removeFile(i)} />
                ))}
              </div>

              {hasUnsupported && (
                <InlineAlert variant="negative">
                  {allUnsupported
                    ? 'None of the selected files are supported'
                    : 'Some files are not supported and will be ignored'}
                </InlineAlert>
              )}

              {leftForLater.length > 0 && (
                <InlineAlert variant="warning">
                  {new Intl.ListFormat('en').format(leftForLater)} won’t be imported this time.{' '}
                  {leftForLater.length === 1 ? 'Import it separately.' : 'Import them separately.'}
                </InlineAlert>
              )}

              {isEMakler && !canResolveExchangeRates(settings) && (
                <InlineAlert variant="warning">
                  This import needs exchange rates to convert foreign prices to PLN, and Narodowy Bank Polski and EODHD are both off. Turn on Narodowy Bank Polski in Settings › Market Data before you continue.
                </InlineAlert>
              )}

              {isEMakler && (
                <InlineAlert variant="neutral">
                  Tip: add both the portfolio and order-history CSV files for the best result.
                </InlineAlert>
              )}
            </ImportScrollBody>
          )}

          <div className="border-t border-borderLight p-5 flex items-center justify-between">
            <Button variant="secondary" type="button" onClick={handleClose} className="w-20">
              Cancel
            </Button>
            <Button
              variant="primary"
              type="button"
              onClick={() => setStep('account')}
              disabled={!canContinueUpload}
              className="w-20"
            >
              Continue
            </Button>
          </div>
        </div>
      )}

      {/* ── Step 2: Account ────────────────────────────── */}
      {step === 'account' && (
        <div className={IMPORT_CARD}>
          <ImportScrollBody className="p-5 flex flex-col gap-5">
            {accounts.length > 0 ? (
              <div className="flex flex-col gap-1">
                <label className="text-sm font-medium text-foregroundMuted tracking-[-0.35px]">
                  Target Account{' '}
                  {suggestedAccountTypes.length > 0 && (
                    <span className="font-normal text-accent">
                      (Suggested: {suggestedAccountTypes.map((t) => ACCOUNT_TYPE_LABELS[t]).join(', ')} account)
                    </span>
                  )}
                </label>
                <Dropdown
                  value={targetAccountId}
                  onChange={pickAccount}
                  options={accountOptions}
                />
              </div>
            ) : (
              <InlineAlert variant="warning">
                No accounts exist yet. Create an account first on the Accounts page.
              </InlineAlert>
            )}
          </ImportScrollBody>

          <div className="border-t border-borderLight p-5 flex items-center justify-between">
            <Button variant="secondary" type="button" onClick={() => setStep('upload')} className="w-20">
              Back
            </Button>
            <Button
              variant="primary"
              type="button"
              onClick={() => void handleContinueToFlow()}
              disabled={!targetAccountId}
              className="w-20"
            >
              Continue
            </Button>
          </div>
        </div>
      )}

      {/* ── Step 3: Delegated Flow ─────────────────────── */}
      {/* Every flow renders its own white card (and headerless gradient done card). */}
      {step === 'flow' && primaryFormat && selectedAccount && renderFlow()}
    </Modal>
  )

  // ─── Preview slots ──────

  function uploadPreview() {
    return (
      <div className="flex flex-col items-center gap-4 px-6 pb-4">
        <FolderOpenedBold size={24} className="text-foreground" />
        <div className="flex flex-col items-center gap-1 text-center tracking-[-0.35px]">
          <p className="text-sm font-medium text-foreground leading-none">
            Drag & drop your import file(s) here
          </p>
          <p className="text-sm text-accent leading-normal">Supports CSV, XLS, XLSX, and PDF</p>
        </div>
        <Button variant="secondary" type="button" onClick={() => fileInputRef.current?.click()}>
          Choose Files
        </Button>
        <input
          ref={fileInputRef}
          type="file"
          accept={IMPORT_FILE_ACCEPT}
          multiple
          className="hidden"
          onChange={handleFileChange}
        />
      </div>
    )
  }

  function accountPreview() {
    if (!primaryFormat) return null
    return (
      <div className="flex flex-col items-center gap-4 px-6 pb-4">
        {holdingMeta && <Badge variant={holdingMeta.variant}>{holdingMeta.label}</Badge>}
        <div className="flex flex-col items-center gap-1 text-center tracking-[-0.35px]">
          <p className="text-sm font-medium text-foreground leading-none [font-feature-settings:'lnum'_1,'tnum'_1]">
            {FORMAT_SPECS[primaryFormat.type].label}
          </p>
          <p className="text-sm text-accent leading-normal">
            {FORMAT_SPECS[primaryFormat.type].transactional ? 'Transaction import' : 'Holdings import'}
          </p>
        </div>
      </div>
    )
  }

  // ─── Flow delegation ──────────────────

  function renderFlow() {
    if (!primaryFormat || !selectedAccount) return null

    const { type } = primaryFormat

    // CSV holdings formats
    if (type === 'pko_ike' || type === 'unknown_csv') {
      const knownFormat = type === 'unknown_csv' ? null : detectFormat(csvHeaders)
      return (
        <CSVImportFlow
          accountId={selectedAccount.id}
          accountName={selectedAccount.name}
          accountType={selectedAccount.type}
          headers={csvHeaders}
          rawRows={csvRows}
          detectedFormat={knownFormat}
          onComplete={handleFlowComplete}
          onBack={handleFlowBack}
          onDoneChange={setFlowDone}
        />
      )
    }

    if (type === 'emakler_portfolio' || type === 'emakler_order_history') {
      const emaklerFiles = importedFiles.map((uf) => ({
        file: uf.file,
        type: uf.format.type === 'emakler_portfolio' ? 'portfolio' as const : 'order_history' as const,
      }))

      return (
        <EMaklerImportFlow
          accountId={selectedAccount.id}
          accountName={selectedAccount.name}
          files={emaklerFiles}
          onComplete={handleFlowComplete}
          onBack={handleFlowBack}
          onDoneChange={setFlowDone}
        />
      )
    }

    if (type === 'xtb_transactions') {
      return (
        <XTBTransactionFlow
          accountId={selectedAccount.id}
          file={importedFiles[0].file}
          onComplete={handleFlowComplete}
          onBack={handleFlowBack}
          onDoneChange={setFlowDone}
        />
      )
    }

    // XTB daily confirmations: several statements can be imported at once, so
    // every confirmation PDF in the upload goes to a single flow.
    if (type === 'xtb_confirmation') {
      return (
        <XTBConfirmationFlow
          accountId={selectedAccount.id}
          files={importedFiles.map((uf) => uf.file)}
          onComplete={handleFlowComplete}
          onBack={handleFlowBack}
          onDoneChange={setFlowDone}
        />
      )
    }

    // Revolut's Crypto Account Statement: one PDF holds every coin.
    if (type === 'revolut_statement') {
      return (
        <RevolutStatementFlow
          accountId={selectedAccount.id}
          file={importedFiles[0].file}
          onComplete={handleFlowComplete}
          onBack={handleFlowBack}
          onDoneChange={setFlowDone}
        />
      )
    }

    return null
  }
}

/** A single uploaded-file row: icon, name, format tag, remove. Unsupported files
 *  get a subtle red gradient wash to flag them at a glance. */
function FileRow({ file: uf, onRemove }: { file: UploadedFile; onRemove: () => void }) {
  const { type } = uf.format
  const unsupported = type === 'unsupported'
  const badgeVariant: BadgeVariant = unsupported ? 'negative' : type === 'unknown_csv' ? 'warning' : 'neutral'

  return (
    <div className="relative flex items-center gap-3 p-3 rounded-lg bg-muted border border-borderLight overflow-hidden">
      {unsupported && (
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-transparent to-negativeForeground" />
      )}
      <Clipboard size={20} className="relative shrink-0 text-foregroundMuted" />
      <div className="relative flex flex-1 items-center gap-2 min-w-0">
        <span className="flex-1 min-w-0 truncate text-sm text-foreground tracking-[-0.35px]">
          {uf.file.name}
        </span>
        <Badge variant={badgeVariant}>{FORMAT_SPECS[type].fileBadge}</Badge>
      </div>
      <button
        type="button"
        onClick={onRemove}
        aria-label={`Remove ${uf.file.name}`}
        className="relative shrink-0 text-accent hover:text-foreground transition-colors cursor-pointer"
      >
        <Cross size={20} />
      </button>
    </div>
  )
}

