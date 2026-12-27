import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react'
import { flushSync } from 'react-dom'
import { v4 as uuidv4 } from 'uuid'
import type { Account, CurrencySource, Holding, Snapshot, Transaction } from '@/types'
import { upsertTodaySnapshot } from '@/domain/snapshots'
import { applyPriceUpdates, type PriceUpdate } from '@/domain/priceUpdates'
import {
  KEYS,
  initializeStore,
  saveAccounts,
  saveSnapshots,
  saveTransactions,
  StorageQuotaError,
} from '@/storage/portfolioStore'
import { buildBondBuyTransaction, resolveDividendLinks, upsertBondBuyTransaction } from '@/domain/transactions'
import { upsertSyntheticCashHolding } from '@/domain/holdings'
import { deleteHoldingFromLog, findAccountTransactions } from '@/domain/holdingDeletion'
import {
  findSharedPositionHolding,
  moveToClosed,
  moveToOpen,
  planClose,
  planCloseFromSales,
  removeCloseTransactions,
  type CloseInput,
  type ClosePlan,
} from '@/domain/closePosition'
import { RecoveryScreen } from '@/components/layout/RecoveryScreen'
import { buildSplitBook, type SplitBook } from '@/domain/splits'
import { HISTORICAL_PRICES_UPDATED_EVENT, loadHistoricalPricesCache } from '@/storage/historicalPriceStorage'
import { loadSplitBook, loadSplitLookups, STOCK_SPLITS_UPDATED_EVENT } from '@/storage/splitStorage'

// No action deletes a holding: an import closes holdings instead (see ImportClose).
export type ImportAction =
  | {
      type: 'update'
      existingId: string
      quantity: number
      /** Left out, the holding keeps its price. */
      currentPrice?: number
      purchasePrice?: number
      /**
       * The file's price currency; replaces what price data reported, as a
       * statement does. A currency chosen by hand stays, and wins.
       */
      currency?: string
      /** Where `currency` comes from. */
      currencySource?: CurrencySource
    }
  | { type: 'add'; holding: Omit<Holding, 'id' | 'accountId' | 'createdAt' | 'updatedAt'> }

/**
 * A holding an import closes (see `closeImportedHoldings`): marked as sold in
 * the preview, with the date and amount entered there, or sold by sales the
 * same upload brought.
 */
export type ImportClose =
  | { holdingId: string; input: CloseInput; priorSales?: Transaction[] }
  | { holdingId: string; sales: Transaction[] }

type PortfolioState = {
  accounts: Account[]
  snapshots: Snapshot[]
  transactions: Transaction[]
  /**
   * The latest failed save (today only a full quota). Cleared once every key
   * that failed has been written successfully again.
   */
  saveError: string | null
}

type PortfolioActions = {
  addAccount: (account: Omit<Account, 'id' | 'createdAt' | 'lastUpdated' | 'holdings'>) => void
  updateAccount: (id: string, data: Partial<Pick<Account, 'name' | 'type' | 'notes'>>) => void
  deleteAccount: (id: string) => void
  addHolding: (accountId: string, holding: Omit<Holding, 'id' | 'accountId' | 'createdAt' | 'updatedAt'>) => void
  updateHolding: (holdingId: string, data: Partial<Omit<Holding, 'id' | 'accountId' | 'createdAt'>>) => void
  /** Delete an open or closed holding, with the transactions that belong to it. */
  deleteHolding: (holdingId: string) => void
  /**
   * Record that a whole holding was sold: add its sale (and a buy, for a
   * holding entered by hand) and move it to the account's closed holdings.
   * Returns what was recorded, or null when the holding can't be closed (not
   * open, the Cash row, or sharing its ticker with another open holding).
   */
  closePosition: (holdingId: string, input: CloseInput) => ClosePlan | null
  /**
   * Undo a close: remove exactly the transactions closing added and move the
   * holding back to the open list. Returns false, changing nothing, while an
   * open holding in the account shares its ticker.
   */
  reopenPosition: (holdingId: string) => boolean
  /**
   * Every stock's splits (#124): pass them to anything that walks a position
   * (average cost, realized gains, Close position), so rows before a split
   * count in today's share count.
   */
  splits: SplitBook
  importHoldings: (accountId: string, actions: ImportAction[]) => { updated: number; added: number }
  /**
   * Close the holdings an import marked as sold or found sold in the upload,
   * against `transactions` — the log as the import left it (pass what
   * `importTransactions` returned when it ran in the same handler). Holdings
   * that can't be closed are skipped. Returns the ids closed.
   */
  closeImportedHoldings: (accountId: string, closes: ImportClose[], transactions: Transaction[]) => string[]
  /** Delete a single transaction by id. */
  deleteTransaction: (id: string) => void
  /** Replace the full transactions array (used by Activity's undo and the XTB reconcile steps). */
  setTransactions: (transactions: Transaction[]) => void
  /**
   * Merge new transactions (from a CSV parse) into the store for a given account,
   * then run post-processing: resolveDividendLinks + upsertSyntheticCashHolding.
   * Returns the merged transaction list, updated accounts, and count added so the
   * caller can compute cost-basis diffs without reading stale context state.
   */
  importTransactions: (newTransactions: Transaction[], accountId: string) => {
    added: number
    mergedTransactions: Transaction[]
    nextAccounts: Account[]
  }
  /**
   * Replace the full accounts array. Used to commit the purchase prices
   * confirmed in the cost-basis step of an XTB import.
   */
  replaceAccounts: (accounts: Account[]) => void
  /**
   * Write fetched prices onto the current accounts (see `applyPriceUpdates`).
   * Use this, not `replaceAccounts`, when prices come back from a request:
   * the accounts may have changed while it ran.
   */
  applyPrices: (updates: PriceUpdate[]) => void
}

type PortfolioContextValue = PortfolioState & PortfolioActions

const PortfolioContext = createContext<PortfolioContextValue | null>(null)

/**
 * Strictly read one of the portfolio arrays. Unlike the store's forgiving
 * `readKey`, which falls back to a default, this throws on anything that isn't
 * a JSON array — an unreadable value must stop the load, not read as empty.
 */
function readStoredArray<T>(key: string): T[] {
  const raw = localStorage.getItem(key)
  if (raw === null) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (err) {
    throw new Error(`Stored "${key}" could not be read: it is not valid JSON.`, { cause: err })
  }
  if (!Array.isArray(parsed)) {
    throw new Error(`Stored "${key}" could not be read: expected a list.`)
  }
  return parsed as T[]
}

/** An open or closed holding by id. */
function findHolding(accounts: Account[], holdingId: string): Holding | undefined {
  return accounts
    .flatMap((a) => [...a.holdings, ...(a.closedHoldings ?? [])])
    .find((h) => h.id === holdingId)
}

/**
 * Update state and return the value that was committed, for work that depends
 * on it (relinking dividends, recalculating Cash). flushSync guarantees the
 * updater runs before this returns: without it React defers the updater when
 * another update is pending, such as one queued earlier in the same handler.
 */
function commit<T>(setState: Dispatch<SetStateAction<T>>, update: (prev: T) => T): T {
  const committed = {} as { value: T }
  flushSync(() => setState((prev) => (committed.value = update(prev))))
  return committed.value
}

export function PortfolioProvider({ children }: { children: ReactNode }) {
  const [accounts, setAccounts] = useState<Account[]>([])
  const [snapshots, setSnapshots] = useState<Snapshot[]>([])
  const [transactions, setTransactionsState] = useState<Transaction[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)

  // Ref mirrors of accounts and transactions so importTransactions can read
  // current state synchronously without closures going stale.
  const accountsRef = useRef<Account[]>([])
  const transactionsRef = useRef<Transaction[]>([])

  // When mount initialization throws (e.g. corrupted JSON in localStorage),
  // state is still the empty defaults. The persist effects must NOT run then —
  // they would overwrite the raw stored data with empty arrays, turning a
  // recoverable parse error into permanent data loss.
  const initFailedRef = useRef(false)

  // Keys whose last write failed, mapped to the failure message. `saveError`
  // clears only when this is empty: a successful snapshot write must not hide
  // an accounts write that is still failing.
  const failedSavesRef = useRef(new Map<string, string>())

  // A full quota is the one write failure `writeKey` rethrows. Surfacing it as
  // `saveError` keeps the app mounted and tells the user what to do; letting it
  // escape a persist effect would unmount the whole tree into the
  // ErrorBoundary, which is the opposite of what a failed background save
  // deserves.
  const persist = useCallback((key: string, write: () => void) => {
    const failed = failedSavesRef.current
    try {
      write()
    } catch (err) {
      if (!(err instanceof StorageQuotaError)) throw err
      failed.set(key, err.message)
      setSaveError(err.message)
      return
    }
    if (failed.delete(key)) {
      setSaveError(failed.size > 0 ? [...failed.values()].at(-1)! : null)
    }
  }, [])

  useEffect(() => {
    try {
      // Validate before `initializeStore`: its migrations re-save keys read
      // through the store's forgiving `getStore()`, which would replace an
      // unreadable value with `[]` before the recovery screen could offer it
      // in a backup.
      readStoredArray(KEYS.ACCOUNTS)
      readStoredArray(KEYS.SNAPSHOTS)
      readStoredArray(KEYS.TRANSACTIONS)

      initializeStore()
      const loadedAccounts = readStoredArray<Account>(KEYS.ACCOUNTS)
      const loadedSnapshots = readStoredArray<Snapshot>(KEYS.SNAPSHOTS)
      const loadedTransactions = readStoredArray<Transaction>(KEYS.TRANSACTIONS)

      // Re-resolve dividend links on startup so any previously imported transactions
      // that weren't linked (e.g. dividends imported before the holding existed) get
      // linked immediately without requiring any user action.
      const relinkedOnInit = resolveDividendLinks(loadedTransactions, loadedAccounts)

      // Backfill bond buy transactions for any bond holdings that don't yet have one.
      // Idempotent: externalId guard means this is a no-op after the first run.
      const existingExternalIds = new Set(relinkedOnInit.map(t => t.externalId))
      const bondBuys = loadedAccounts.flatMap(acc =>
        acc.holdings
          .filter(h => h.category === 'bond' && !h.isSynthetic && !existingExternalIds.has(`bond-buy-${h.id}`))
          .map(h => buildBondBuyTransaction(h))
      )
      const allTransactions = bondBuys.length > 0 ? [...relinkedOnInit, ...bondBuys] : relinkedOnInit

      // Persist immediately — the reactive useEffect may not fire before the tab closes.
      // The data is already read, so a full quota here is a save failure, not a load failure.
      // Runs once on mount, loading from localStorage (an outside system); a
      // failed save sets `saveError`, which doesn't re-run this effect.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      persist(KEYS.TRANSACTIONS, () => saveTransactions(allTransactions))

      // Re-run synthetic cash upsert for every account on startup so the purchaseDate
      // is always derived from transaction history rather than a stale stored value.
      const accountsWithCash = loadedAccounts.reduce(
        (acc, account) => upsertSyntheticCashHolding(acc, allTransactions, account.id),
        loadedAccounts,
      )

      // Upsert today's snapshot from the fully refreshed accounts — computing
      // it from raw loadedAccounts would bake stale synthetic-cash values into
      // the persisted snapshot.
      const updatedSnapshots = upsertTodaySnapshot(loadedSnapshots, accountsWithCash)
      persist(KEYS.SNAPSHOTS, () => saveSnapshots(updatedSnapshots))

      setAccounts(accountsWithCash)
      setSnapshots(updatedSnapshots)
      setTransactionsState(allTransactions)
    } catch (e) {
      initFailedRef.current = true
      setLoadError(e instanceof Error ? e.message : 'Failed to load portfolio data')
    } finally {
      setIsLoading(false)
    }
  }, [persist])

  useEffect(() => {
    if (!isLoading && !initFailedRef.current) {
      persist(KEYS.ACCOUNTS, () => saveAccounts(accounts))
    }
  }, [accounts, isLoading, persist])

  useEffect(() => {
    if (!isLoading && !initFailedRef.current) {
      persist(KEYS.SNAPSHOTS, () => saveSnapshots(snapshots))
    }
  }, [snapshots, isLoading, persist])

  useEffect(() => {
    if (!isLoading && !initFailedRef.current) {
      persist(KEYS.TRANSACTIONS, () => saveTransactions(transactions))
    }
  }, [transactions, isLoading, persist])

  useEffect(() => {
    accountsRef.current = accounts
  }, [accounts])

  useEffect(() => {
    transactionsRef.current = transactions
  }, [transactions])

  // What the split book is built from: read again when either is saved.
  const [splitSources, setSplitSources] = useState(() => ({ history: loadHistoricalPricesCache(), lookups: loadSplitLookups() }))
  useEffect(() => {
    const reload = () => setSplitSources({ history: loadHistoricalPricesCache(), lookups: loadSplitLookups() })
    window.addEventListener(HISTORICAL_PRICES_UPDATED_EVENT, reload)
    window.addEventListener(STOCK_SPLITS_UPDATED_EVENT, reload)
    return () => {
      window.removeEventListener(HISTORICAL_PRICES_UPDATED_EVENT, reload)
      window.removeEventListener(STOCK_SPLITS_UPDATED_EVENT, reload)
    }
  }, [])
  const splits = useMemo(
    () => buildSplitBook(accounts, splitSources.history, splitSources.lookups),
    [accounts, splitSources],
  )

  // Multi-tab sync: adopt writes made by other tabs. Without it two open tabs
  // silently overwrite each other (last write wins). The `storage` event only
  // fires in tabs that did NOT perform the write, but the save effects above
  // write what was adopted straight back, so the other tab can hear an echo.
  useEffect(() => {
    function onStorage(e: StorageEvent) {
      if (e.newValue === null || initFailedRef.current) return
      try {
        if (e.key === KEYS.ACCOUNTS) setAccounts(JSON.parse(e.newValue))
        else if (e.key === KEYS.SNAPSHOTS) setSnapshots(JSON.parse(e.newValue))
        else if (e.key === KEYS.TRANSACTIONS) setTransactionsState(JSON.parse(e.newValue))
      } catch {
        // Malformed payload from another tab — keep current state
      }
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  /** Update today's snapshot from the given accounts. An effect saves it. */
  const refreshSnapshot = useCallback(
    (nextAccounts: Account[]) => {
      setSnapshots((prev) => upsertTodaySnapshot(prev, nextAccounts))
    },
    []
  )

  const addAccount = useCallback(
    (data: Omit<Account, 'id' | 'createdAt' | 'lastUpdated' | 'holdings'>) => {
      const now = new Date().toISOString()
      const newAccount: Account = {
        ...data,
        id: uuidv4(),
        createdAt: now,
        lastUpdated: now,
        holdings: [],
      }
      setAccounts((prev) => {
        const next = [...prev, newAccount]
        refreshSnapshot(next)
        return next
      })
    },
    [refreshSnapshot]
  )

  const updateAccount = useCallback(
    (id: string, data: Partial<Pick<Account, 'name' | 'type' | 'notes'>>) => {
      setAccounts((prev) =>
        prev.map((a) =>
          a.id === id
            ? { ...a, ...data, lastUpdated: new Date().toISOString() }
            : a
        )
      )
      // No snapshot update — name/type/notes don't affect values
    },
    []
  )

  const deleteAccount = useCallback(
    (id: string) => {
      // Cascade to the transaction log. Without this the account's dividends,
      // interest and trades keep a dangling accountId: Activity renders the
      // full log unfiltered, so they stay visible and keep feeding the income
      // summaries under an account that no longer exists — and the account
      // filter can't select them, so there's no way to clear them by hand.
      // Mirrors deleteHolding, which already cascades.
      setTransactionsState((prev) => {
        // Same function the delete dialog counts with, so its number holds.
        const removed = new Set(findAccountTransactions(id, prev))
        const next = prev.filter((t) => !removed.has(t))
        // Returning the same reference lets React bail out: deleting an account
        // with no transactions then costs no re-render and no redundant write
        // of the (largest) transaction log.
        return next.length === prev.length ? prev : next
      })
      setAccounts((prev) => {
        const next = prev.filter((a) => a.id !== id)
        refreshSnapshot(next)
        return next
      })
    },
    [refreshSnapshot]
  )

  const addHolding = useCallback(
    (accountId: string, data: Omit<Holding, 'id' | 'accountId' | 'createdAt' | 'updatedAt'>) => {
      const now = new Date().toISOString()
      const newHolding: Holding = {
        ...data,
        id: uuidv4(),
        accountId,
        createdAt: now,
        updatedAt: now,
      }
      const nextAccounts = commit(setAccounts, (prev) => {
        const next = prev.map((a) =>
          a.id === accountId
            ? {
                ...a,
                holdings: [...a.holdings, newHolding],
                lastUpdated: now,
              }
            : a
        )
        refreshSnapshot(next)
        return next
      })
      // Re-resolve dividend links now that a new holding exists.
      const relinked = resolveDividendLinks(transactionsRef.current, nextAccounts)
      setTransactionsState(
        findHolding(nextAccounts, newHolding.id)?.category === 'bond'
          ? upsertBondBuyTransaction(relinked, newHolding)
          : relinked
      )
    },
    [refreshSnapshot]
  )

  const updateHolding = useCallback(
    (holdingId: string, data: Partial<Omit<Holding, 'id' | 'accountId' | 'createdAt'>>) => {
      // Cash is recalculated from the log; an edit would only last until reload.
      if (findHolding(accountsRef.current, holdingId)?.isSynthetic) return
      const now = new Date().toISOString()
      const nextAccounts = commit(setAccounts, (prev) => {
        const next = prev.map((a) => ({
          ...a,
          holdings: a.holdings.map((h) =>
            h.id === holdingId ? { ...h, ...data, updatedAt: now } : h
          ),
          lastUpdated: a.holdings.some((h) => h.id === holdingId) ? now : a.lastUpdated,
        }))
        refreshSnapshot(next)
        return next
      })
      // Re-resolve dividend links in case the ticker changed and matches unlinked transactions.
      const relinked = resolveDividendLinks(transactionsRef.current, nextAccounts)
      const updatedHolding = nextAccounts.flatMap(a => a.holdings).find(h => h.id === holdingId)
      setTransactionsState(
        updatedHolding?.category === 'bond'
          ? upsertBondBuyTransaction(relinked, updatedHolding)
          : relinked
      )
    },
    [refreshSnapshot]
  )

  const deleteHolding = useCallback(
    (holdingId: string) => {
      const holding = findHolding(accountsRef.current, holdingId)
      // Cash is rebuilt from the log on every load, so it can't be deleted.
      if (holding?.isSynthetic) return
      const now = new Date().toISOString()

      // Remove the transactions that belong to the holding (counted by the
      // confirm dialog with the same matching) and re-link the dividends that
      // stay, against the latest log (including a delete queued earlier in the
      // same handler, as Activity does), so the cash recalculation below sees
      // exactly what was kept.
      const nextTransactions = holding &&
        commit(setTransactionsState, (prev) => deleteHoldingFromLog(holding, accountsRef.current, prev))

      setAccounts((prev) => {
        const withoutHolding = prev.map((a) => {
          if (a.id !== holding?.accountId) return a
          const closedHoldings = a.closedHoldings?.filter((h) => h.id !== holdingId)
          return {
            ...a,
            holdings: a.holdings.filter((h) => h.id !== holdingId),
            ...(closedHoldings && { closedHoldings }),
            lastUpdated: now,
          }
        })
        // Recalculate Cash now, the way imports do, rather than on next load.
        const next = holding && nextTransactions
          ? upsertSyntheticCashHolding(withoutHolding, nextTransactions, holding.accountId)
          : withoutHolding
        refreshSnapshot(next)
        return next
      })
    },
    [refreshSnapshot]
  )

  const closePosition = useCallback(
    (holdingId: string, input: CloseInput): ClosePlan | null => {
      const account = accountsRef.current.find((a) => a.holdings.some((h) => h.id === holdingId))
      const holding = account?.holdings.find((h) => h.id === holdingId)
      if (!account || !holding || holding.isSynthetic || findSharedPositionHolding(holding, account)) return null

      const now = new Date().toISOString()
      // Planned once, outside any updater, so StrictMode's double-run can't
      // mint two sets of ids.
      const plan = planClose(holding, account, transactionsRef.current, input, now, [], loadSplitBook(accountsRef.current))

      const nextTransactions = commit(setTransactionsState, (prev) => [...prev, ...plan.transactions])

      setAccounts((prev) => {
        const closed = moveToClosed(prev, holdingId, input.date, now)
        const next = upsertSyntheticCashHolding(closed, nextTransactions, account.id)
        refreshSnapshot(next)
        return next
      })
      return plan
    },
    [refreshSnapshot]
  )

  const reopenPosition = useCallback(
    (holdingId: string): boolean => {
      const account = accountsRef.current.find((a) => a.closedHoldings?.some((h) => h.id === holdingId))
      const holding = account?.closedHoldings?.find((h) => h.id === holdingId)
      if (!account || !holding || findSharedPositionHolding(holding, account)) return false

      const now = new Date().toISOString()
      const nextTransactions = commit(setTransactionsState, (prev) => removeCloseTransactions(holding, prev))

      setAccounts((prev) => {
        const reopened = moveToOpen(prev, holdingId, now)
        const next = upsertSyntheticCashHolding(reopened, nextTransactions, account.id)
        refreshSnapshot(next)
        return next
      })
      return true
    },
    [refreshSnapshot]
  )

  const importHoldings = useCallback(
    (accountId: string, actions: ImportAction[]): { updated: number; added: number } => {
      const now = new Date().toISOString()

      // Made once, outside the updater, so StrictMode's double-run can't mint
      // two sets of ids.
      const steps = actions.map((action) => ({ action, id: action.type === 'add' ? uuidv4() : action.existingId }))

      const nextAccounts = commit(setAccounts, (prev) => {
        if (!prev.some((a) => a.id === accountId)) return prev
        const next = prev.map((account) => {
          if (account.id !== accountId) return account
          let holdings = account.holdings
          for (const { action, id } of steps) {
            if (action.type === 'add') {
              holdings = [...holdings, { ...action.holding, id, accountId, createdAt: now, updatedAt: now }]
              continue
            }
            holdings = holdings.map((h) => (h.id !== id ? h : {
              ...h,
              quantity: action.quantity,
              ...(action.currentPrice !== undefined && { currentPrice: action.currentPrice }),
              ...(action.purchasePrice !== undefined && { purchasePrice: action.purchasePrice }),
              ...(action.currency && { currency: action.currency, currencySource: action.currencySource }),
              updatedAt: now,
            }))
          }
          return { ...account, holdings, lastUpdated: now }
        })
        refreshSnapshot(next)
        return next
      })

      // What was committed: nothing when the account is gone.
      const saved = nextAccounts.find((a) => a.id === accountId)?.holdings ?? []
      const done = steps.flatMap(({ action, id }) => {
        const holding = saved.find((h) => h.id === id)
        return holding ? [{ type: action.type, holding }] : []
      })
      const bonds = done.filter(({ holding }) => holding.category === 'bond' && !holding.isSynthetic)
      if (bonds.length > 0) {
        setTransactionsState(bonds.reduce((log, { holding }) => upsertBondBuyTransaction(log, holding), transactionsRef.current))
      }

      return {
        updated: done.filter(({ type }) => type === 'update').length,
        added: done.filter(({ type }) => type === 'add').length,
      }
    },
    [refreshSnapshot]
  )

  const closeImportedHoldings = useCallback(
    (accountId: string, closes: ImportClose[], transactions: Transaction[]): string[] => {
      const account = accountsRef.current.find((a) => a.id === accountId)
      if (!account || closes.length === 0) return []
      const now = new Date().toISOString()

      // Planned outside any updater, one after another against the log so far,
      // so StrictMode's double-run can't mint two sets of ids.
      let log = transactions
      const added: Transaction[] = []
      const closed: { id: string; date: string }[] = []
      const splits = loadSplitBook(accountsRef.current)
      for (const close of closes) {
        const holding = account.holdings.find((h) => h.id === close.holdingId)
        if (!holding || holding.isSynthetic || findSharedPositionHolding(holding, account)) continue
        let rows: Transaction[]
        let date: string
        if ('input' in close) {
          const plan = planClose(holding, account, log, close.input, now, close.priorSales, splits)
          rows = plan.transactions
          date = close.input.date
        } else {
          const plan = planCloseFromSales(holding, account, log, close.sales, now, splits)
          if (!plan) continue
          rows = plan.filledInBuy ? [plan.filledInBuy] : []
          date = plan.date
        }
        log = [...log, ...rows]
        added.push(...rows)
        closed.push({ id: holding.id, date })
      }
      if (closed.length === 0) return []

      // Includes what the import queued before.
      const nextTransactions = commit(setTransactionsState, (prev) => (added.length > 0 ? [...prev, ...added] : prev))

      setAccounts((prev) => {
        const moved = closed.reduce((acc, c) => moveToClosed(acc, c.id, c.date, now), prev)
        const next = upsertSyntheticCashHolding(moved, nextTransactions, accountId)
        refreshSnapshot(next)
        return next
      })
      return closed.map((c) => c.id)
    },
    [refreshSnapshot]
  )

  const deleteTransaction = useCallback((id: string) => {
    const removed: { from?: string } = {}
    const nextTransactions = commit(setTransactionsState, (prev) => {
      const target = prev.find((t) => t.id === id)
      removed.from = target?.accountId
      return target ? prev.filter((t) => t.id !== id) : prev
    })
    const accountId = removed.from
    if (!accountId) return

    setAccounts((prev) => {
      const next = upsertSyntheticCashHolding(prev, nextTransactions, accountId)
      refreshSnapshot(next)
      return next
    })
  }, [refreshSnapshot])

  const setTransactions = useCallback((next: Transaction[]) => {
    setTransactionsState(next)
  }, [])

  const importTransactions = useCallback(
    (newTransactions: Transaction[], accountId: string) => {
      // Dedup against current state (belt-and-suspenders — parser already deduped).
      // Transactions without an externalId can't be identified as duplicates — keep them.
      const existingIds = new Set(transactionsRef.current.map((t) => t.externalId))
      const toAdd = newTransactions.filter((t) => t.externalId == null || !existingIds.has(t.externalId))
      const added = toAdd.length

      const merged = toAdd.length > 0
        ? [...transactionsRef.current, ...toAdd]
        : transactionsRef.current

      const linked = resolveDividendLinks(merged, accountsRef.current)

      const nextAccounts = upsertSyntheticCashHolding(accountsRef.current, linked, accountId)

      // Commit both atomically — React batches updates inside one handler.
      setTransactionsState(linked)
      setAccounts(() => {
        refreshSnapshot(nextAccounts)
        return nextAccounts
      })

      return { added, mergedTransactions: linked, nextAccounts }
    },
    [refreshSnapshot]
  )

  const replaceAccounts = useCallback(
    (next: Account[]) => {
      setAccounts(() => {
        refreshSnapshot(next)
        return next
      })
    },
    [refreshSnapshot]
  )

  const applyPrices = useCallback(
    (updates: PriceUpdate[]) => {
      setAccounts((prev) => {
        const next = applyPriceUpdates(prev, updates)
        if (next !== prev) refreshSnapshot(next)
        return next
      })
    },
    [refreshSnapshot]
  )

  // Unreadable data: show only the recovery screen. Children are also held
  // back while loading, so nothing in the tree mounts, renders an empty
  // portfolio or writes to storage before the data is known to be readable.
  if (loadError) {
    return (
      <RecoveryScreen
        title="Your portfolio data couldn't be read"
        description="Vestly found data in this browser that it can't read, so it stopped before showing or changing anything. Download a backup before trying anything else."
        details={loadError}
      />
    )
  }

  return (
    <PortfolioContext.Provider
      value={{
        accounts,
        snapshots,
        transactions,
        saveError,
        addAccount,
        updateAccount,
        deleteAccount,
        addHolding,
        updateHolding,
        deleteHolding,
        closePosition,
        reopenPosition,
        splits,
        importHoldings,
        closeImportedHoldings,
        deleteTransaction,
        setTransactions,
        importTransactions,
        replaceAccounts,
        applyPrices,
      }}
    >
      {isLoading ? null : children}
    </PortfolioContext.Provider>
  )
}

export function usePortfolio(): PortfolioContextValue {
  const context = useContext(PortfolioContext)
  if (!context) {
    throw new Error('usePortfolio must be used within a PortfolioProvider')
  }
  return context
}
