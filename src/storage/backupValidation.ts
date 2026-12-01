/**
 * Shape validation for restored backups.
 *
 * A backup file is arbitrary user-supplied JSON. Writing it into localStorage
 * unchecked has three failure modes, in rising order of nastiness:
 *
 *   1. A wrong *type* (`{"accounts": "hello"}`) crashes the app on the reload
 *      that follows the restore, because the store expects an array.
 *   2. A wrong *shape* — array members missing required fields — does not
 *      crash. It propagates: a holding with no `quantity` makes value and P&L
 *      `NaN`, which spreads silently into totals, allocation and charts.
 *   3. A *partial* write leaves the store internally inconsistent — accounts
 *      from the backup, transactions from before it.
 *
 * `validateBackup` addresses 1 and 2; `applyBackup` addresses 3 by rolling
 * back every key it touched if any single write fails.
 */
import type { AccountType, AssetCategory, CurrencySource, TransactionType } from '@/types'
import { APP_KEY_PREFIX, listAppKeys } from '@/utils/appStorage'
import { KEYS } from './portfolioStore'

/** Keys a backup may carry, mapped to the localStorage key each restores to. */
export const BACKUP_KEY_MAP = {
  accounts: KEYS.ACCOUNTS,
  snapshots: KEYS.SNAPSHOTS,
  settings: KEYS.SETTINGS,
  contributions: KEYS.CONTRIBUTIONS,
  version: KEYS.VERSION,
  transactions: KEYS.TRANSACTIONS,
} as const

export type BackupField = keyof typeof BACKUP_KEY_MAP

export type ValidationResult =
  /**
   * `backup` is the file in export format, ready for `applyBackup`: the parsed
   * object itself for a normal backup, its mapped fields for a recovery file.
   */
  | { ok: true; fields: BackupField[]; backup: Record<string, unknown> }
  | { ok: false; error: string }

/** Each field as the user would name it, for error messages. */
const FIELD_LABELS: Record<BackupField, string> = {
  accounts: 'accounts',
  snapshots: 'snapshots',
  settings: 'settings',
  contributions: 'IKE/IKZE contributions',
  version: 'version',
  transactions: 'transactions',
}

/**
 * Turn a recovery file into the export format, or explain why it can't be.
 *
 * The recovery screen (`components/layout/RecoveryScreen.tsx`) saves every
 * `ft_*` localStorage key as-is, so its top-level keys are storage keys, and
 * it includes caches and other keys that are not part of a backup. Only the
 * keys `BACKUP_KEY_MAP` covers are taken; the rest are ignored.
 *
 * A value the recovery screen could not parse is in the file as the raw text
 * that was stored. Every backup field is an object or a list, so a string
 * means that part was already damaged when the file was saved; it is refused
 * by name rather than reported as a type error, since the user can fix it in
 * the file by hand.
 */
function fromRecoveryFile(
  file: Record<string, unknown>,
): { ok: true; backup: Record<string, unknown> } | { ok: false; error: string } {
  const backup: Record<string, unknown> = {}
  for (const [field, storageKey] of Object.entries(BACKUP_KEY_MAP) as [BackupField, string][]) {
    const value = file[storageKey]
    if (typeof value === 'string') {
      return {
        ok: false,
        error:
          `The ${FIELD_LABELS[field]} entry (\u201c${storageKey}\u201d) was already unreadable when this recovery file was saved. ` +
          'Fix that entry in the file, or restore an earlier backup.',
      }
    }
    if (value !== undefined) backup[field] = value
  }
  return { ok: true, backup }
}

/** A recovery file has storage keys at the top level and no export fields. */
function isRecoveryFile(parsed: Record<string, unknown>): boolean {
  const keys = Object.keys(parsed)
  return keys.some((k) => k.startsWith(APP_KEY_PREFIX)) && !keys.some((k) => Object.hasOwn(BACKUP_KEY_MAP, k))
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function isText(v: unknown): v is string {
  return typeof v === 'string'
}

/** JSON has no NaN or Infinity, but `null` and numeric strings do turn up. */
function isAmount(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v)
}

/** `yyyy-MM-dd`, alone or as the start of a full ISO datetime — what every importer writes. */
const DATE_PREFIX = /^\d{4}-\d{2}-\d{2}/

function isDate(v: unknown): v is string {
  return isText(v) && DATE_PREFIX.test(v)
}

/*
 * The values the app looks up in tables keyed by these unions (account
 * colours and icons, holding icons, Activity labels); anything else crashes
 * the page that renders it. Typed as records so adding a member to a union
 * without listing it here is a compile error, not a backup that won't restore.
 */
const ACCOUNT_TYPES: Record<AccountType, true> = {
  brokerage: true,
  ikze: true,
  ike: true,
  crypto: true,
  savings: true,
}

const ASSET_CATEGORIES: Record<AssetCategory, true> = {
  stock: true,
  etf: true,
  bond: true,
  crypto: true,
  cash: true,
}

const TRANSACTION_TYPES: Record<TransactionType, true> = {
  buy: true,
  sell: true,
  deposit: true,
  withdrawal: true,
  dividend: true,
  withholding_tax: true,
  interest: true,
  interest_tax: true,
  fee: true,
  send: true,
  receive: true,
}

const CURRENCY_SOURCES: Record<CurrencySource, true> = {
  xtb: true,
  emakler: true,
  yahoo: true,
}

function oneOf(known: Record<string, true>): (v: unknown) => boolean {
  return (v) => isText(v) && Object.hasOwn(known, v)
}

/**
 * A field the app reads without a guard, with the plain-language name used in
 * error messages. `'unknown'` marks a field limited to a fixed set of values:
 * a failure then quotes the value ("has an unknown type “pension”"). Optional
 * fields (`ticker`, `notes`, `isSynthetic`…) are deliberately not listed:
 * older backups legitimately lack them.
 */
type FieldRule = readonly [
  key: string,
  label: string,
  check: (v: unknown) => boolean,
  failure?: 'unknown',
]

const ACCOUNT_RULES: FieldRule[] = [
  ['id', 'ID', isText],
  ['name', 'name', isText],
  ['type', 'type', oneOf(ACCOUNT_TYPES), 'unknown'],
]

// `purchaseDate` only has to be text: an empty or odd one shows no visible
// problem, and backups from manual entry may carry either.
const HOLDING_RULES: FieldRule[] = [
  ['id', 'ID', isText],
  ['name', 'name', isText],
  ['category', 'category', oneOf(ASSET_CATEGORIES), 'unknown'],
  ['purchaseDate', 'purchase date', isText],
  ['quantity', 'quantity', isAmount],
  ['purchasePrice', 'purchase price', isAmount],
  ['currentPrice', 'current price', isAmount],
]

// A closed holding is also read for its close date (Closed positions, chart).
const CLOSED_HOLDING_RULES: FieldRule[] = [...HOLDING_RULES, ['closedAt', 'close date', isText]]

// Optional: a holding's price currency, where it was learned, and the one
// chosen by hand. Older backups lack them; when present they must be usable,
// since prices are converted from them.
const OPTIONAL_HOLDING_RULES: FieldRule[] = [
  ['currency', 'price currency', isText],
  ['currencySource', 'price currency source', oneOf(CURRENCY_SOURCES), 'unknown'],
  ['chosenCurrency', 'chosen price currency', isText],
]

// `id` is not required: snapshots are looked up by date, and older stores
// carry legacy `yyyy-MM` dates and a `realEstate` allocation key that startup
// migrates, so only the containers and the total are checked.
const SNAPSHOT_RULES: FieldRule[] = [
  ['date', 'date', isText],
  ['totalValue', 'total value', isAmount],
  ['allocation', 'allocation breakdown', isPlainObject],
  ['accountValues', 'per-account values', isPlainObject],
]

const TRANSACTION_RULES: FieldRule[] = [
  ['id', 'ID', isText],
  ['accountId', 'account', isText],
  ['type', 'type', oneOf(TRANSACTION_TYPES), 'unknown'],
  ['date', 'date', isDate],
  ['amountPLN', 'amount', isAmount],
]

/**
 * First rule `record` breaks, phrased to follow its name ("… has no quantity.").
 * With `optional`, a missing field passes and only a present one is checked.
 */
function findProblem(record: Record<string, unknown>, rules: FieldRule[], optional = false): string | null {
  for (const [key, label, check, failure] of rules) {
    const value = record[key]
    if (value === undefined || value === null) {
      if (optional) continue
      return `has no ${label}`
    }
    if (check(value)) continue
    if (failure === 'unknown') return `has an unknown ${label}${isText(value) ? ` “${value}”` : ''}`
    return `has an invalid ${label}`
  }
  return null
}

/** " (“Broker”)" when the record has a usable name, otherwise nothing. */
function quoted(v: unknown): string {
  return isText(v) && v.trim() !== '' ? ` (“${v}”)` : ''
}

/** " (2026-02-10)" or, for a legacy snapshot, " (2025-09)"; nothing for a non-date. */
function dateLabel(v: unknown): string {
  const match = isText(v) ? /^\d{4}-\d{2}(-\d{2})?/.exec(v) : null
  return match ? ` (${match[0]})` : ''
}

function checkAccounts(accounts: unknown[]): string | null {
  for (const [i, account] of accounts.entries()) {
    if (!isPlainObject(account)) return `Account ${i + 1} is not a valid account.`
    const accountLabel = `Account ${i + 1}${quoted(account.name)}`

    const problem = findProblem(account, ACCOUNT_RULES)
    if (problem) return `${accountLabel} ${problem}.`
    if (!Array.isArray(account.holdings)) return `${accountLabel} has no list of holdings.`

    for (const [j, holding] of account.holdings.entries()) {
      if (!isPlainObject(holding)) return `Holding ${j + 1} in “${account.name}” is not a valid holding.`
      const holdingLabel = `Holding ${j + 1}${quoted(holding.name)} in “${account.name}”`
      const holdingProblem = findProblem(holding, HOLDING_RULES) ?? findProblem(holding, OPTIONAL_HOLDING_RULES, true)
      if (holdingProblem) return `${holdingLabel} ${holdingProblem}.`
    }

    // Optional: only accounts that closed a position have it. Its holdings are
    // read by the chart and Account detail, so they meet the same rules.
    if (account.closedHoldings === undefined) continue
    if (!Array.isArray(account.closedHoldings)) return `${accountLabel} has an invalid list of closed positions.`
    for (const [j, holding] of account.closedHoldings.entries()) {
      if (!isPlainObject(holding)) return `Closed position ${j + 1} in “${account.name}” is not a valid holding.`
      const holdingLabel = `Closed position ${j + 1}${quoted(holding.name)} in “${account.name}”`
      const holdingProblem = findProblem(holding, CLOSED_HOLDING_RULES) ?? findProblem(holding, OPTIONAL_HOLDING_RULES, true)
      if (holdingProblem) return `${holdingLabel} ${holdingProblem}.`
    }
  }
  return null
}

function checkSnapshots(snapshots: unknown[]): string | null {
  for (const [i, snapshot] of snapshots.entries()) {
    if (!isPlainObject(snapshot)) return `Snapshot ${i + 1} is not a valid snapshot.`
    const problem = findProblem(snapshot, SNAPSHOT_RULES)
    if (problem) return `Snapshot ${i + 1}${dateLabel(snapshot.date)} ${problem}.`
  }
  return null
}

function checkTransactions(transactions: unknown[]): string | null {
  for (const [i, transaction] of transactions.entries()) {
    if (!isPlainObject(transaction)) return `Transaction ${i + 1} is not a valid transaction.`
    const problem = findProblem(transaction, TRANSACTION_RULES)
    if (problem) return `Transaction ${i + 1}${dateLabel(transaction.date)} ${problem}.`
  }
  return null
}

/**
 * Check a parsed backup before any of it is written.
 *
 * Checks each record for the fields the app reads without a guard — the ones
 * whose absence crashes a page or turns totals into `NaN` — and names the
 * first bad record in the error, since the message is shown to the user.
 * Optional fields stay optional, and legacy shapes that startup migrates
 * (`yyyy-MM` snapshot dates, a `realEstate` allocation key, `allocationTargets`
 * in settings) are accepted. It is not a full schema: a backup that passes can
 * still be semantically odd, and migrations remain responsible for version
 * drift.
 *
 * Also accepts a recovery file from the crash-recovery screen, mapping its
 * storage keys back through `BACKUP_KEY_MAP` and holding it to the same
 * rules. Restore from `result.backup`, not the file, so both formats write
 * the same way.
 */
export function validateBackup(file: unknown): ValidationResult {
  if (!isPlainObject(file)) {
    return { ok: false, error: 'Not a Vestly backup — expected a JSON object.' }
  }

  let parsed = file
  if (isRecoveryFile(file)) {
    const converted = fromRecoveryFile(file)
    if (!converted.ok) return converted
    parsed = converted.backup
  }

  const present = (Object.keys(BACKUP_KEY_MAP) as BackupField[]).filter(
    (k) => parsed[k] !== undefined && parsed[k] !== null,
  )

  if (present.length === 0) {
    return {
      ok: false,
      error: 'Not a Vestly backup — no recognised data (accounts, transactions, settings…).',
    }
  }

  for (const field of present) {
    const value = parsed[field]

    switch (field) {
      case 'accounts': {
        if (!Array.isArray(value)) return { ok: false, error: '`accounts` must be a list.' }
        const error = checkAccounts(value)
        if (error) return { ok: false, error }
        break
      }

      case 'transactions': {
        if (!Array.isArray(value)) return { ok: false, error: '`transactions` must be a list.' }
        const error = checkTransactions(value)
        if (error) return { ok: false, error }
        break
      }

      case 'snapshots': {
        if (!Array.isArray(value)) return { ok: false, error: '`snapshots` must be a list.' }
        const error = checkSnapshots(value)
        if (error) return { ok: false, error }
        break
      }

      case 'settings':
        if (!isPlainObject(value)) return { ok: false, error: '`settings` must be an object.' }
        break

      case 'contributions':
        if (!isPlainObject(value)) return { ok: false, error: '`contributions` must be an object.' }
        break

      case 'version':
        if (!isPlainObject(value) || typeof value.version !== 'string') {
          return { ok: false, error: '`version` must be an object with a version string.' }
        }
        break
    }
  }

  return { ok: true, fields: present, backup: parsed }
}

/** `emptyField`'s answer for a part that stays as it is. */
const KEEP = Symbol('keep')

/**
 * What a part missing from the backup is restored as: empty, so no portfolio
 * data from before the restore survives. `undefined` removes the key — a
 * backup with no version is stamped and migrated on the next start, like any
 * unversioned data. Settings are kept: they are preferences and API keys, not
 * portfolio data, and the recovery screen leaves out settings it can't read
 * precisely so the current ones survive the restore.
 */
function emptyField(field: BackupField): unknown {
  switch (field) {
    case 'accounts':
    case 'transactions':
    case 'snapshots':
      return []
    case 'contributions':
      return { ike: [], ikze: [], updatedAt: new Date().toISOString() }
    case 'settings':
      return KEEP
    case 'version':
      return undefined
  }
}

/**
 * Replace everything Vestly stores with the backup, rolling back if any write fails.
 *
 * Each part of the store is written: from the backup when it has that part,
 * otherwise empty (see `emptyField`), so a backup without transactions leaves
 * none behind. Every other `ft_` key — prices, price history, AI insights,
 * dividends, news, eMakler order keys — is removed, since it describes the
 * data being replaced.
 *
 * localStorage has no transactions, so this snapshots the previous value of
 * every key it is about to touch and restores them on failure. Without this a
 * quota error partway through leaves a half-restored store, which is worse
 * than not restoring at all. Removals run first, which also frees space for
 * the writes.
 */
export function applyBackup(
  parsed: Record<string, unknown>,
  fields: BackupField[],
  transform?: Partial<Record<BackupField, (value: unknown) => unknown>>,
): void {
  const present = new Set(fields)
  const writes: (readonly [string, string])[] = []
  const removals: string[] = []
  for (const field of Object.keys(BACKUP_KEY_MAP) as BackupField[]) {
    const value = present.has(field) ? parsed[field] : emptyField(field)
    if (value === KEEP) continue
    if (value === undefined) {
      removals.push(BACKUP_KEY_MAP[field])
      continue
    }
    const raw = transform?.[field] ? transform[field]!(value) : value
    writes.push([BACKUP_KEY_MAP[field], JSON.stringify(raw)])
  }

  const storeKeys = new Set<string>(Object.values(BACKUP_KEY_MAP))
  for (const key of listAppKeys()) if (!storeKeys.has(key)) removals.push(key)

  const previous = [...removals, ...writes.map(([key]) => key)].map(
    (key) => [key, localStorage.getItem(key)] as const,
  )

  try {
    for (const key of removals) localStorage.removeItem(key)
    for (const [key, value] of writes) localStorage.setItem(key, value)
  } catch (err) {
    for (const [key, value] of previous) {
      if (value === null) localStorage.removeItem(key)
      else localStorage.setItem(key, value)
    }
    throw err
  }
}
