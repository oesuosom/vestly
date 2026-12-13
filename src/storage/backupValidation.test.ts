import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest'
import { validateBackup, applyBackup, BACKUP_KEY_MAP } from './backupValidation'
import { migrateSettings } from '@/context/SettingsContext'
import { contributionStatus } from '@/domain/contributions'
import type { Account } from '@/types'
import { HISTORICAL_PRICES_STORAGE_KEY } from './historicalPriceStorage'

// Tests run in the `node` environment (see vite.config.ts), which has no
// localStorage. A minimal in-memory stub is enough here and avoids adding jsdom
// for two suites — it is a real class so `Storage.prototype` can be spied on,
// which is how the rollback tests force a mid-write failure.
class MemoryStorage {
  #data = new Map<string, string>()
  getItem(key: string): string | null { return this.#data.get(key) ?? null }
  setItem(key: string, value: string): void { this.#data.set(key, String(value)) }
  removeItem(key: string): void { this.#data.delete(key) }
  clear(): void { this.#data.clear() }
  get length(): number { return this.#data.size }
  key(index: number): string | null { return [...this.#data.keys()][index] ?? null }
}
Object.defineProperty(globalThis, 'Storage', { value: MemoryStorage, configurable: true })
Object.defineProperty(globalThis, 'localStorage', { value: new MemoryStorage(), configurable: true })

const holding = {
  id: 'h1', accountId: 'a1', name: 'Example Corp', category: 'stock',
  quantity: 10, purchasePrice: 100, currentPrice: 120, purchaseDate: '2025-03-01',
  createdAt: '2025-03-01T09:00:00.000Z', updatedAt: '2025-03-01T09:00:00.000Z',
}
const account = { id: 'a1', name: 'XTB', type: 'brokerage', holdings: [] }
const transaction = {
  id: 't1', accountId: 'a1', type: 'buy', date: '2026-02-10', amountPLN: -100,
}
const snapshot = {
  id: 's1', date: '2026-02-10', totalValue: 1000,
  allocation: { bonds: 0, stocks: 1000, cash: 0, crypto: 0 },
  accountValues: { a1: 1000 },
}
const goodBackup = {
  version: { version: '5.0.0' },
  accounts: [account],
  transactions: [transaction],
  snapshots: [snapshot],
  settings: { theme: 'dark' },
  contributions: { ike: [], ikze: [] },
}

describe('validateBackup — rejects non-backups', () => {
  it.each([
    ['a string', '"hello"'],
    ['a number', '42'],
    ['an array', '[]'],
    ['null', 'null'],
  ])('rejects %s', (_label, json) => {
    const r = validateBackup(JSON.parse(json))
    expect(r.ok).toBe(false)
  })

  it('rejects a valid JSON object with no recognised fields', () => {
    const r = validateBackup({ hello: 'world', nested: { a: 1 } })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toMatch(/no recognised data/i)
  })

  it('rejects a package.json, whose `version` string collides with ours', () => {
    // `version` is a real backup field, so this gets past the "recognised
    // fields" gate and is caught by the type check instead — either way the
    // wrong file cannot overwrite the store.
    const r = validateBackup({ name: 'vestly', version: '0.0.1', scripts: {} })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toMatch(/version/)
  })
})

describe('validateBackup — rejects wrong types', () => {
  it('rejects a string where accounts should be a list', () => {
    const r = validateBackup({ ...goodBackup, accounts: 'hello' })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toMatch(/accounts/)
  })

  it('rejects an account missing required fields', () => {
    const r = validateBackup({ ...goodBackup, accounts: [{ id: 'a1' }] })
    expect(r.ok).toBe(false)
  })

  it('rejects an account whose holdings is not a list', () => {
    const r = validateBackup({ ...goodBackup, accounts: [{ ...account, holdings: 'none' }] })
    expect(r.ok).toBe(false)
  })

  it('rejects a transaction with a non-numeric amountPLN — the silent-NaN case', () => {
    const r = validateBackup({
      ...goodBackup,
      transactions: [{ ...transaction, amountPLN: 'lots' }],
    })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toBe('Transaction 1 (2026-02-10) has an invalid amount.')
  })

  it('rejects settings sent as an array', () => {
    const r = validateBackup({ ...goodBackup, settings: [] })
    expect(r.ok).toBe(false)
  })
})

/** Validate a backup expected to fail and return its message. */
function errorFor(backup: unknown): string {
  const r = validateBackup(backup)
  if (r.ok) throw new Error('expected the backup to be rejected')
  return r.error
}

describe('validateBackup — rejects records the app cannot read (#15)', () => {
  const withHolding = (h: unknown) => ({
    ...goodBackup,
    accounts: [{ ...account, name: 'Broker', holdings: [holding, holding, h] }],
  })

  it('rejects a holding with only an id, naming it and its account', () => {
    expect(errorFor(withHolding({ id: 'h3' }))).toBe('Holding 3 in “Broker” has no name.')
  })

  it.each<[keyof typeof holding, string]>([
    ['id', 'ID'],
    ['name', 'name'],
    ['category', 'category'],
    ['purchaseDate', 'purchase date'],
    ['quantity', 'quantity'],
    ['purchasePrice', 'purchase price'],
    ['currentPrice', 'current price'],
  ])('rejects a holding with no %s', (key, label) => {
    const { [key]: _omitted, ...rest } = holding
    expect(errorFor(withHolding(rest))).toMatch(new RegExp(`^Holding 3.* in “Broker” has no ${label}\\.$`))
  })

  it.each([
    ['quantity', '10', 'quantity'],
    ['purchasePrice', null, 'purchase price'],
    ['currentPrice', 'n/a', 'current price'],
    ['purchaseDate', 20250301, 'purchase date'],
  ])('rejects a holding whose %s is %j', (key, value, label) => {
    const error = errorFor(withHolding({ ...holding, [key]: value }))
    expect(error).toMatch(new RegExp(`^Holding 3 \\(“Example Corp”\\) in “Broker” has (no|an invalid) ${label}\\.$`))
  })

  it('rejects a holding that is not an object', () => {
    expect(errorFor(withHolding('h3'))).toBe('Holding 3 in “Broker” is not a valid holding.')
  })

  it('rejects an account whose name is not text, which the account page slugifies', () => {
    expect(errorFor({ accounts: [{ ...account, name: 42 }] })).toBe('Account 1 has an invalid name.')
  })

  it('rejects a snapshot without allocation, which stops startup', () => {
    const { allocation: _omitted, ...bad } = snapshot
    expect(errorFor({ snapshots: [snapshot, { ...bad, date: '2026-03-01' }] }))
      .toBe('Snapshot 2 (2026-03-01) has no allocation breakdown.')
  })

  it('rejects a snapshot without accountValues, which crashes the account page', () => {
    const { accountValues: _omitted, ...bad } = snapshot
    expect(errorFor({ snapshots: [bad] })).toBe('Snapshot 1 (2026-02-10) has no per-account values.')
  })

  it.each([
    ['totalValue', '1000', 'an invalid total value'],
    ['date', undefined, 'no date'],
    ['allocation', [], 'an invalid allocation breakdown'],
  ])('rejects a snapshot whose %s is %j', (key, value, problem) => {
    expect(errorFor({ snapshots: [{ ...snapshot, [key]: value }] })).toMatch(new RegExp(`has ${problem}\\.$`))
  })

  it('rejects a transaction with an unknown type, quoting it', () => {
    expect(errorFor({ transactions: [transaction, { ...transaction, type: 'transfer' }] }))
      .toBe('Transaction 2 (2026-02-10) has an unknown type “transfer”.')
  })

  it('rejects a transaction with no type', () => {
    const { type: _omitted, ...bad } = transaction
    expect(errorFor({ transactions: [bad] })).toBe('Transaction 1 (2026-02-10) has no type.')
  })

  it('rejects a transaction whose date is not text', () => {
    expect(errorFor({ transactions: [{ ...transaction, date: 20260210 }] }))
      .toBe('Transaction 1 has an invalid date.')
  })

  it.each(['soon', '', '10.02.2026', '2026-02'])(
    'rejects a transaction dated %j: it must start with yyyy-MM-dd, or Activity shows "Invalid Date"',
    (date) => {
      expect(errorFor({ transactions: [{ ...transaction, date }] })).toMatch(/^Transaction 1( \(2026-02\))? has an invalid date\.$/)
    },
  )

  it('rejects an account with no type, which crashes its icon on every page', () => {
    const { type: _omitted, ...bad } = account
    expect(errorFor({ accounts: [{ ...bad, name: 'Broker' }] })).toBe('Account 1 (“Broker”) has no type.')
  })

  it('rejects an account with an unknown type, quoting it', () => {
    expect(errorFor({ accounts: [account, { ...account, name: 'Pension', type: 'pension' }] }))
      .toBe('Account 2 (“Pension”) has an unknown type “pension”.')
  })

  it('rejects a holding with an unknown category, which crashes the account page and Portfolio', () => {
    expect(errorFor(withHolding({ ...holding, category: 'fund' })))
      .toBe('Holding 3 (“Example Corp”) in “Broker” has an unknown category “fund”.')
  })
})

describe('validateBackup — accepts real backups', () => {
  it('accepts a full backup and reports every field', () => {
    const r = validateBackup(goodBackup)
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.fields.sort()).toEqual(
      ['accounts', 'contributions', 'settings', 'snapshots', 'transactions', 'version'].sort(),
    )
  })

  it('accepts a partial backup, reporting only the fields present', () => {
    const r = validateBackup({ accounts: [account] })
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.fields).toEqual(['accounts'])
  })

  it('accepts records without optional fields', () => {
    // ticker, exchange, notes, iconId, isSynthetic, createdAt… are all optional
    // or not read without a guard; a minimal record must still restore.
    const minimalHolding = {
      id: 'h1', name: 'Bond', category: 'bond',
      quantity: 1, purchasePrice: 100, currentPrice: 100, purchaseDate: '2025-01-01',
    }
    const r = validateBackup({
      accounts: [{ id: 'a1', name: 'Bonds', type: 'savings', holdings: [minimalHolding] }],
      transactions: [{ id: 't1', accountId: 'a1', type: 'deposit', date: '2025-01-01', amountPLN: 100 }],
      snapshots: [{ date: '2025-01-01', totalValue: 0, allocation: {}, accountValues: {} }],
    })
    expect(r.ok).toBe(true)
  })

  it('accepts every account type and holding category', () => {
    const types = ['brokerage', 'ikze', 'ike', 'crypto', 'savings']
    const categories = ['stock', 'etf', 'bond', 'crypto', 'cash']
    const r = validateBackup({
      accounts: types.map((type, i) => ({
        ...account,
        id: `a${i}`,
        type,
        holdings: categories.map((category) => ({ ...holding, category })),
      })),
    })
    expect(r.ok).toBe(true)
  })

  it.each([
    ['a date-only string (XTB cash operations)', '2026-02-10'],
    ['a full ISO datetime (confirmations, eMakler, Revolut, bond buys)', '2026-02-10T09:02:54.000Z'],
  ])('accepts a transaction dated with %s', (_label, date) => {
    expect(validateBackup({ transactions: [{ ...transaction, date }] }).ok).toBe(true)
  })

  it('accepts every transaction type', () => {
    const types = [
      'buy', 'sell', 'deposit', 'withdrawal', 'dividend', 'withholding_tax',
      'interest', 'interest_tax', 'fee', 'send', 'receive',
    ]
    const r = validateBackup({ transactions: types.map((type) => ({ ...transaction, type })) })
    expect(r.ok).toBe(true)
  })

  it('accepts legacy shapes that startup migrates', () => {
    const r = validateBackup({
      accounts: [{ ...account, holdings: [{ ...holding, ticker: 'EXMP', exchange: 'US' }] }],
      // yyyy-MM dates and a realEstate allocation key predate the current schema.
      snapshots: [{
        ...snapshot,
        date: '2025-09',
        allocation: { ...snapshot.allocation, realEstate: 0 },
      }],
      // Fixed-bucket targets, converted into allocationGroups on load.
      settings: { allocationTargets: { bonds: 50, stocks: 40, cash: 5, crypto: 5 } },
    })
    expect(r.ok).toBe(true)
  })

  it('restores a backup whose settings still have the old time zone setting (#71)', () => {
    localStorage.clear()
    const backup = { ...goodBackup, settings: { theme: 'dark', timezone: 'America/New_York' } }
    const r = validateBackup(backup)
    if (!r.ok) throw new Error(r.error)
    applyBackup(r.backup, r.fields)

    // Written as it was; loading it drops the field.
    const raw = localStorage.getItem('ft_settings')!
    const loaded = migrateSettings(raw)
    expect(loaded.theme).toBe('dark')
    expect('timezone' in loaded).toBe(false)
  })

  it('ignores fields explicitly set to null', () => {
    const r = validateBackup({ accounts: [account], transactions: null })
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.fields).toEqual(['accounts'])
  })
})

describe('validateBackup — recovery files (#16)', () => {
  // What the recovery screen saves: every `ft_*` key, caches and all.
  const recoveryFile = {
    ft_version: goodBackup.version,
    ft_accounts: [account],
    ft_transactions: [transaction],
    ft_snapshots: [snapshot],
    ft_settings: goodBackup.settings,
    ft_contribution: goodBackup.contributions,
    ft_news_cache: { items: [], cachedAt: '2026-02-10T09:00:00.000Z' },
    ft_emakler_order_keys: ['k1'],
    ft_account_insight_a1: 'not JSON, and not part of a backup',
  }

  it('maps storage keys back to backup fields', () => {
    const r = validateBackup(recoveryFile)
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.backup).toEqual(goodBackup)
  })

  it('ignores caches and other keys a backup does not carry, even unreadable ones', () => {
    const r = validateBackup(recoveryFile)
    if (!r.ok) throw new Error('recovery file should validate')
    expect(r.fields.sort()).toEqual(Object.keys(goodBackup).sort())
  })

  it('accepts a recovery file holding only some backup keys', () => {
    const r = validateBackup({ ft_accounts: [account], ft_price_cache_v2: {} })
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.backup).toEqual({ accounts: [account] })
  })

  it('rejects a value saved as raw text because it was unreadable, naming it', () => {
    expect(errorFor({ ...recoveryFile, ft_accounts: '[{"id":"a1",' })).toBe(
      'The accounts entry (“ft_accounts”) was already unreadable when this recovery file was saved. '
      + 'Fix that entry in the file, or restore an earlier backup.',
    )
    expect(errorFor({ ...recoveryFile, ft_contribution: '{' })).toMatch(/^The IKE\/IKZE contributions entry \(“ft_contribution”\)/)
  })

  it('holds records to the same rules as a normal backup', () => {
    const badHolding = { ...holding, quantity: undefined }
    const badAccount = { ...account, name: 'Broker', holdings: [badHolding] }
    expect(errorFor({ ...recoveryFile, ft_accounts: [badAccount] }))
      .toBe(errorFor({ ...goodBackup, accounts: [badAccount] }))
    expect(errorFor({ ...recoveryFile, ft_settings: ['dark'] })).toBe('`settings` must be an object.')
  })

  it('rejects a recovery file with nothing a backup carries', () => {
    expect(errorFor({ ft_news_cache: {}, ft_no_div_cache: {} })).toMatch(/no recognised data/)
  })

  it('reads a file with export fields as a normal backup, ignoring any storage keys', () => {
    const r = validateBackup({ accounts: [account], ft_accounts: 'ignored' })
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.fields).toEqual(['accounts'])
  })

  it('returns a normal backup unchanged for restoring', () => {
    const r = validateBackup(goodBackup)
    if (!r.ok) throw new Error('fixture should validate')
    expect(r.backup).toBe(goodBackup)
  })

  it('restores a recovery file through applyBackup, writing only backup keys', () => {
    localStorage.clear()
    const r = validateBackup(recoveryFile)
    if (!r.ok) throw new Error('recovery file should validate')
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    applyBackup(r.backup, r.fields)

    expect(setItem.mock.calls.map(([key]) => key).sort()).toEqual(Object.values(BACKUP_KEY_MAP).sort())
    expect(JSON.parse(localStorage.getItem('ft_accounts')!)).toEqual([account])
    expect(JSON.parse(localStorage.getItem('ft_contribution')!)).toEqual(goodBackup.contributions)
    expect(localStorage.getItem('ft_news_cache')).toBeNull()
    vi.restoreAllMocks()
  })
})

describe('validateBackup — closed positions (#28)', () => {
  // An account after Close position: the sold holding sits in `closedHoldings`,
  // and its sale carries the optional `feePLN` and `affectsCash`.
  const closedHolding = { ...holding, closedAt: '2026-03-10' }
  const closedAccount = { ...account, holdings: [], closedHoldings: [closedHolding] }
  const sale = {
    id: 't2', accountId: 'a1', type: 'sell', date: '2026-03-10', amountPLN: 1190, quantity: 10,
    feePLN: 10, affectsCash: true, relatedHoldingId: 'h1', externalId: 'close-sell-h1', source: 'manual',
  }
  const backup = { ...goodBackup, accounts: [closedAccount], transactions: [transaction, sale] }

  beforeEach(() => localStorage.clear())
  afterEach(() => vi.restoreAllMocks())

  it('validates and restores the new optional fields unchanged', () => {
    const r = validateBackup(backup)
    if (!r.ok) throw new Error(r.error)
    applyBackup(r.backup, r.fields)

    expect(JSON.parse(localStorage.getItem(BACKUP_KEY_MAP.accounts)!)).toEqual([closedAccount])
    expect(JSON.parse(localStorage.getItem(BACKUP_KEY_MAP.transactions)!)).toEqual([transaction, sale])
  })

  it('restores them from a recovery file too', () => {
    const r = validateBackup({ ft_accounts: [closedAccount], ft_transactions: [sale] })
    if (!r.ok) throw new Error(r.error)
    applyBackup(r.backup, r.fields)
    expect(JSON.parse(localStorage.getItem(BACKUP_KEY_MAP.accounts)!)).toEqual([closedAccount])
  })

  it('holds closed positions to the holding rules, plus a close date', () => {
    expect(errorFor({ accounts: [{ ...account, closedHoldings: {} }] }))
      .toBe('Account 1 (“XTB”) has an invalid list of closed positions.')
    expect(errorFor({ accounts: [{ ...account, closedHoldings: [{ ...closedHolding, quantity: 'ten' }] }] }))
      .toBe('Closed position 1 (“Example Corp”) in “XTB” has an invalid quantity.')
    expect(errorFor({ accounts: [{ ...account, closedHoldings: [holding] }] }))
      .toBe('Closed position 1 (“Example Corp”) in “XTB” has no close date.')
  })
})

describe('applyBackup — atomicity', () => {
  beforeEach(() => localStorage.clear())
  afterEach(() => vi.restoreAllMocks())

  it('writes every validated field', () => {
    const r = validateBackup(goodBackup)
    if (!r.ok) throw new Error('fixture should validate')
    applyBackup(goodBackup, r.fields)

    expect(JSON.parse(localStorage.getItem(BACKUP_KEY_MAP.accounts)!)).toEqual([account])
    expect(JSON.parse(localStorage.getItem(BACKUP_KEY_MAP.transactions)!)).toEqual([transaction])
  })

  it('applies the settings transform', () => {
    const r = validateBackup({ settings: { theme: 'dark' } })
    if (!r.ok) throw new Error('fixture should validate')
    applyBackup({ settings: { theme: 'dark' } }, r.fields, {
      settings: () => ({ theme: 'dark', claudeApiKey: 'kept' }),
    })

    expect(JSON.parse(localStorage.getItem(BACKUP_KEY_MAP.settings)!).claudeApiKey).toBe('kept')
  })

  it('rolls back every key when a later write fails', () => {
    localStorage.setItem(BACKUP_KEY_MAP.accounts, JSON.stringify(['ORIGINAL']))
    localStorage.setItem(BACKUP_KEY_MAP.transactions, JSON.stringify(['ORIGINAL_TX']))

    // Fail on the third write, after two have already committed.
    let calls = 0
    const real = Storage.prototype.setItem
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
      if (++calls === 3) throw new DOMException('quota', 'QuotaExceededError')
      return real.call(this, k, v)
    })

    const r = validateBackup(goodBackup)
    if (!r.ok) throw new Error('fixture should validate')
    expect(() => applyBackup(goodBackup, r.fields)).toThrow()

    vi.restoreAllMocks()
    expect(JSON.parse(localStorage.getItem(BACKUP_KEY_MAP.accounts)!)).toEqual(['ORIGINAL'])
    expect(JSON.parse(localStorage.getItem(BACKUP_KEY_MAP.transactions)!)).toEqual(['ORIGINAL_TX'])
  })

  it('removes keys that did not exist before a failed restore', () => {
    let calls = 0
    const real = Storage.prototype.setItem
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
      if (++calls === 3) throw new DOMException('quota', 'QuotaExceededError')
      return real.call(this, k, v)
    })

    const r = validateBackup(goodBackup)
    if (!r.ok) throw new Error('fixture should validate')
    expect(() => applyBackup(goodBackup, r.fields)).toThrow()

    vi.restoreAllMocks()
    expect(localStorage.getItem(BACKUP_KEY_MAP.accounts)).toBeNull()
  })
})

describe('applyBackup — replaces everything (#95)', () => {
  beforeEach(() => localStorage.clear())
  afterEach(() => vi.restoreAllMocks())

  const OLD = 'from before the restore'
  const CACHES = [
    'ft_price_cache_v3',
    HISTORICAL_PRICES_STORAGE_KEY,
    'ft_insight_cache',
    'ft_account_insight_a1',
    'ft_dividend_calendar_cache',
    'ft_news_cache',
    'ft_no_div_cache',
    'ft_emakler_order_keys',
  ]

  /** A store with every part and every cache filled. */
  function seedEverything() {
    for (const key of Object.values(BACKUP_KEY_MAP)) localStorage.setItem(key, JSON.stringify(OLD))
    for (const key of CACHES) localStorage.setItem(key, JSON.stringify(OLD))
    localStorage.setItem('other_app_key', 'kept')
  }

  const read = (key: string) => JSON.parse(localStorage.getItem(key)!)

  it('empties every part a backup with only accounts lacks', () => {
    seedEverything()
    const backup = { accounts: [account] }
    const r = validateBackup(backup)
    if (!r.ok) throw new Error(r.error)
    applyBackup(r.backup, r.fields)

    expect(read(BACKUP_KEY_MAP.accounts)).toEqual([account])
    expect(read(BACKUP_KEY_MAP.transactions)).toEqual([])
    expect(read(BACKUP_KEY_MAP.snapshots)).toEqual([])
    expect(read(BACKUP_KEY_MAP.contributions)).toMatchObject({ ike: [], ikze: [] })
    // No version: the next start stamps and migrates it.
    expect(localStorage.getItem(BACKUP_KEY_MAP.version)).toBeNull()
  })

  it('keeps the current settings when the backup has none', () => {
    seedEverything()
    const r = validateBackup({ accounts: [account] })
    if (!r.ok) throw new Error(r.error)
    applyBackup(r.backup, r.fields)

    expect(read(BACKUP_KEY_MAP.settings)).toBe(OLD)
  })

  it('removes every cache, and leaves keys that aren’t Vestly’s', () => {
    seedEverything()
    const r = validateBackup(goodBackup)
    if (!r.ok) throw new Error(r.error)
    applyBackup(r.backup, r.fields)

    for (const key of CACHES) expect(localStorage.getItem(key), key).toBeNull()
    expect(localStorage.getItem('other_app_key')).toBe('kept')
  })

  it('puts back removed caches and emptied parts when a write fails', () => {
    seedEverything()
    let calls = 0
    const real = Storage.prototype.setItem
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
      if (++calls === 3) throw new DOMException('quota', 'QuotaExceededError')
      return real.call(this, k, v)
    })

    const r = validateBackup({ accounts: [account] })
    if (!r.ok) throw new Error(r.error)
    expect(() => applyBackup(r.backup, r.fields)).toThrow()

    vi.restoreAllMocks()
    for (const key of [...Object.values(BACKUP_KEY_MAP), ...CACHES]) expect(read(key), key).toBe(OLD)
  })
})

describe('validateBackup — a holding’s price currency (#69)', () => {
  const withHolding = (h: unknown) => ({ accounts: [{ ...account, name: 'Broker', holdings: [h] }] })
  const learnedAndChosen = { ...holding, currency: 'GBX', currencySource: 'xtb', chosenCurrency: 'GBP' }

  it('accepts a backup from before the fields existed', () => {
    expect(validateBackup(withHolding(holding)).ok).toBe(true)
    // A currency saved before its source was recorded.
    expect(validateBackup(withHolding({ ...holding, currency: 'GBP' })).ok).toBe(true)
  })

  it('accepts the learned currency, its source and a hand choice, open or closed', () => {
    expect(validateBackup(withHolding(learnedAndChosen)).ok).toBe(true)
    for (const currencySource of ['xtb', 'emakler', 'yahoo']) {
      expect(validateBackup(withHolding({ ...learnedAndChosen, currencySource })).ok).toBe(true)
    }
    const closed = { ...learnedAndChosen, closedAt: '2026-02-01' }
    expect(validateBackup({ accounts: [{ ...account, holdings: [], closedHoldings: [closed] }] }).ok).toBe(true)
  })

  it('rejects an unknown source, or a currency that isn’t text', () => {
    expect(errorFor(withHolding({ ...learnedAndChosen, currencySource: 'broker' })))
      .toBe('Holding 1 (“Example Corp”) in “Broker” has an unknown price currency source “broker”.')
    expect(errorFor(withHolding({ ...learnedAndChosen, chosenCurrency: 100 })))
      .toBe('Holding 1 (“Example Corp”) in “Broker” has an invalid chosen price currency.')
    expect(errorFor(withHolding({ ...holding, currency: 5 })))
      .toBe('Holding 1 (“Example Corp”) in “Broker” has an invalid price currency.')
  })

  it('restores the fields as they were', () => {
    localStorage.clear()
    const r = validateBackup(withHolding(learnedAndChosen))
    if (!r.ok) throw new Error(r.error)
    applyBackup(r.backup, r.fields)
    const restored = JSON.parse(localStorage.getItem('ft_accounts')!)[0].holdings[0]
    expect(restored).toMatchObject({ currency: 'GBX', currencySource: 'xtb', chosenCurrency: 'GBP' })
  })
})

describe('applyBackup — IKE/IKZE limits with and without the old used amount (#117)', () => {
  beforeEach(() => localStorage.clear())

  const ikeAccount = { ...account, type: 'ike', holdings: [{ ...holding, purchaseDate: '2026-03-01' }] }

  it.each([
    ['with', { ike: [{ year: 2026, limit: 20000, contributed: 0 }], ikze: [] }],
    ['without', { ike: [{ year: 2026, limit: 20000 }], ikze: [] }],
  ])('restores a backup %s `contributed`, and the amount used comes from the accounts', (_, contributions) => {
    const r = validateBackup({ ...goodBackup, accounts: [ikeAccount], contributions })
    if (!r.ok) throw new Error(r.error)
    applyBackup(r.backup, r.fields)

    const restored = JSON.parse(localStorage.getItem(BACKUP_KEY_MAP.contributions)!)
    expect(contributionStatus([ikeAccount] as unknown as Account[], [], restored, 'ike', 2026)).toEqual({ limitPLN: 20000, contributedPLN: 1000 })
  })
})
