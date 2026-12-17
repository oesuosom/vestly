// ─────────────────────────────────────────
// SCHEMA VERSION
// Drives the migration chain in storage/migrations.ts (currently at 5.0.0).
// ─────────────────────────────────────────

export type SchemaVersion = {
  version: string
  createdAt: string
  updatedAt: string
}

// ─────────────────────────────────────────
// ACCOUNTS
// ─────────────────────────────────────────

export type AccountType =
  | 'brokerage'
  | 'ikze'
  | 'ike'
  | 'crypto'
  | 'savings'

export type Account = {
  id: string
  name: string
  type: AccountType
  iconId?: string
  notes?: string
  createdAt: string
  lastUpdated: string
  /** Open holdings. Everything that values the portfolio reads only these. */
  holdings: Holding[]
  /**
   * Holdings marked as sold with Close position, newest last. Kept apart from
   * `holdings` so totals, allocation, price refresh, imports and the AI summary
   * never see them; only the chart's history and Account detail read them.
   * Absent on accounts that never closed anything.
   */
  closedHoldings?: Holding[]
}

// ─────────────────────────────────────────
// HOLDINGS
// ─────────────────────────────────────────

export type AssetCategory =
  | 'stock'
  | 'etf'
  | 'bond'
  | 'crypto'
  | 'cash'

export type BondSubType = 'government' | 'corporate'

/** Where a holding's price currency was learned: an XTB statement, an eMakler file, or Yahoo's price data. */
export type CurrencySource = 'xtb' | 'emakler' | 'yahoo'

export type Holding = {
  id: string
  accountId: string
  name: string
  ticker?: string
  exchange?: string        // e.g. 'US', 'PL', 'XETRA', 'NL' — used for price fetching
  /**
   * The currency the price is quoted in as Vestly learned it: an ISO code, or
   * 'GBX' for pence. From the broker's statement or the price data; absent
   * when unknown. A hand choice (`chosenCurrency`) wins over it, and the
   * market's default applies when both are absent (see domain/priceCurrency.ts).
   */
  currency?: string
  /**
   * Where `currency` was learned. Absent on holdings saved before it was
   * recorded: the currency was then found automatically, source unknown.
   */
  currencySource?: CurrencySource
  /**
   * The price currency the person chose in the holding form. Wins over
   * `currency`; imports and price data never change it. Absent until chosen,
   * and cleared by the form's reset.
   */
  chosenCurrency?: string
  category: AssetCategory
  bondSubType?: BondSubType // only relevant when category === 'bond'
  quantity: number
  purchasePrice: number
  currentPrice: number
  purchaseDate: string
  createdAt: string
  updatedAt: string
  isSynthetic?: boolean   // true = auto-managed, never manually edited
                          // used for XTB Cash holding derived from transactions
  closedAt?: string       // 'yyyy-MM-dd' — set while the holding is in Account.closedHoldings
}

// ─────────────────────────────────────────
// PORTFOLIO SNAPSHOTS
// ─────────────────────────────────────────

export type Snapshot = {
  id: string
  date: string
  totalValue: number
  allocation: {
    bonds: number
    stocks: number
    cash: number
    crypto: number
  }
  accountValues: {
    [accountId: string]: number
  }
  createdAt: string
}

// ─────────────────────────────────────────
// SETTINGS
// ─────────────────────────────────────────

/**
 * The fixed four-bucket allocation shape. Still current: it is what
 * `getCurrentAllocation` returns and what `Snapshot.allocation` stores.
 *
 * Only *settings targets* moved to the user-definable `AllocationGroup[]` —
 * `SettingsContext` migrates the old `allocationTargets` field on load.
 */
export type AllocationTargets = {
  bonds: number
  stocks: number
  cash: number
  crypto: number
}

export type AllocationGroup = {
  id: string
  name: string
  categories: AssetCategory[]
  target: number
}

export type CategoryAllocation = Record<AssetCategory, number>

export type PriceProviderId = 'eodhd'
export type ExchangeRateProviderId = 'yahoo'

export type InstrumentAlias = {
  ticker: string
  exchange: string
}

export type ThemeMode = 'light' | 'dark' | 'system'

export type Settings = {
  allocationGroups: AllocationGroup[]
  rebalancingThreshold: number
  coinGeckoApiKey: string
  claudeApiKey: string
  anthropicEnabled: boolean
  priceProvider: {
    id: PriceProviderId
    apiKey: string
    enabled: boolean
  }
  exchangeRateProvider: {
    id: ExchangeRateProviderId
    apiKey?: string
    enabled: boolean
  }
  nbpEnabled: boolean
  coinGeckoEnabled: boolean
  /** Map of XTB instrument names → { ticker, exchange } for import resolution */
  instrumentAliases: Record<string, InstrumentAlias>
  userName?: string
  userAvatar?: string
  theme: ThemeMode
  createdAt: string
  updatedAt: string
}

export const DEFAULT_ALLOCATION_GROUPS: AllocationGroup[] = [
  { id: 'bonds',  name: 'Bonds',  categories: ['bond'],          target: 50 },
  { id: 'equity', name: 'Equity', categories: ['stock', 'etf'],  target: 40 },
  { id: 'cash',   name: 'Cash',   categories: ['cash'],          target: 5  },
  { id: 'crypto', name: 'Crypto', categories: ['crypto'],        target: 5  },
]

export const DEFAULT_SETTINGS: Settings = {
  allocationGroups: DEFAULT_ALLOCATION_GROUPS,
  rebalancingThreshold: 5,
  coinGeckoApiKey: '',
  claudeApiKey: '',
  anthropicEnabled: false,
  priceProvider: {
    id: 'eodhd',
    apiKey: '',
    enabled: false,
  },
  // Providers that need no key start on; Anthropic and EODHD stay off until switched on.
  exchangeRateProvider: {
    id: 'yahoo',
    apiKey: undefined,
    enabled: true,
  },
  nbpEnabled: true,
  coinGeckoEnabled: true,
  instrumentAliases: {},
  userName: undefined,
  userAvatar: undefined,
  theme: 'light',
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
}

// ─────────────────────────────────────────
// HISTORICAL PRICE CACHE
// ─────────────────────────────────────────

export type HoldingPricePoint = {
  date: string      // yyyy-MM-dd
  pricePLN: number
}

/** Where a stock or ETF's price history came from. Each cached history comes from one source only. */
export type HistorySource = 'eodhd' | 'yahoo'

/**
 * A stock split: from `date` (the first day traded in the new count) each
 * share is `ratio` shares, e.g. 2 for a 2-for-1 split, 0.1 for a 1-for-10
 * reverse split.
 */
export type StockSplit = { date: string; ratio: number }

export type HoldingPriceHistory = {
  holdingId: string
  prices: HoldingPricePoint[]   // sorted ascending by date
  /**
   * The provider a stock or ETF's prices came from, all of them: a history is
   * fetched again in full rather than joined from two sources (#119). Absent on
   * caches built before it was stored, which are fetched again; and on bonds
   * and crypto, which have one source each.
   */
  source?: HistorySource
  /**
   * A stock or ETF's splits after its purchase date, oldest first; empty when
   * it had none. Its prices are in today's share count (split-adjusted), and
   * the chart counts earlier buys and sales in it too (#123). Absent on caches
   * built before it was stored, which are fetched again; and on bonds and crypto.
   */
  splits?: StockSplit[]
  /** The currency the prices were converted to PLN from. Absent on caches built before it was stored. */
  currency?: string
  /**
   * The currency the price data itself reported (Yahoo's chart response), when
   * it did. Saved on a holding that has no currency yet.
   */
  reportedCurrency?: string
  /**
   * Yahoo refused the request (HTTP 429) with EODHD off, so there are no
   * prices: the chart says so and points to an EODHD key (#126). Set only on
   * an empty history; the next fetch that answers drops it.
   */
  refusedBy?: 'yahoo'
  /**
   * When a provider was last asked for the prices. One that answered isn't
   * asked again that day, even when the prices stop short of today (a delisted
   * stock, say) (#183). Absent on bonds, and on caches built before it was stored.
   */
  askedAt?: string
  /** That request was refused or failed, so it can be tried again after an hour. */
  failed?: true
  /**
   * Which stock the prices are for (`stockKey`, e.g. "AAA.WAR"), or for
   * crypto which coin ("coin:" and its CoinGecko id). A history for another
   * (the holding's ticker or exchange was changed since) is dropped and
   * fetched again in full (#188). Absent on bonds, and on caches built before
   * it was stored, which are used until they expire.
   */
  stock?: string
  /**
   * The purchase date a stock's full history was asked from. When the
   * purchase date is moved earlier, the history is fetched again in full, so
   * the added days get prices (#188). Absent on bonds and crypto, and on
   * caches built before it was stored.
   */
  askedFrom?: string
}

export type HistoricalPricesCache = {
  histories: HoldingPriceHistory[]
  fetchedAt: string
  expiresAt: string
  /** History providers that were on when it was built, e.g. "yahoo,nbp,coingecko". */
  providers?: string
}

// ─────────────────────────────────────────
// CONTRIBUTION TRACKING
// ─────────────────────────────────────────

/**
 * A year's IKE/IKZE limit. How much of it is used is worked out from the
 * accounts (domain/contributions.ts), never stored; older data and backups may
 * still have a `contributed` field, which is ignored (#117).
 */
export type ContributionYear = {
  year: number
  limit: number
}

export type ContributionTracking = {
  ikze: ContributionYear[]
  ike: ContributionYear[]
  updatedAt: string
}

// ─────────────────────────────────────────
// IMPORT UNDO
// ─────────────────────────────────────────

export type ImportUndoData = {
  updates: { holdingId: string; oldQuantity: number; oldCurrentPrice: number }[]
  adds: string[] // holding IDs that were added
  accountId: string
}

// ─────────────────────────────────────────
// TRANSACTIONS
// ─────────────────────────────────────────

export type TransactionType =
  | 'buy'
  | 'sell'              // realized P&L uses average cost; FIFO is not implemented
  | 'deposit'
  | 'withdrawal'
  | 'dividend'
  | 'withholding_tax'   // always paired with a dividend, always negative
  | 'interest'
  | 'interest_tax'      // always paired with interest, always negative
  | 'fee'               // Revolut trade fees are separate rows, paired to their trade by externalId (domain/tradeFees.ts)
  | 'send'              // outbound crypto transfer — amountPLN: 0 (no fiat proceeds)
  | 'receive'           // inbound crypto transfer — amountPLN: +(cost basis PLN) or 0 if unknown

export type Transaction = {
  id: string                    // uuid, generated on import
  accountId: string             // which account this belongs to

  type: TransactionType
  date: string                  // full ISO datetime ("2026-02-10T10:59:02.277Z"); XTB rows imported before #29 are date-only

  // Cash impact — always PLN, always signed
  // negative = money out (buy, tax, fee)
  // positive = money in (deposit, dividend, interest)
  amountPLN: number

  // Buy/sell fields (undefined for non-trade transactions)
  instrument?: string           // XTB instrument name ("Fortinet", "AGNC Investment")
  ticker?: string               // parsed: "AGNC" from "AGNC.US"
  exchange?: string             // parsed: "US" | "PL" — stored for future use
  quantity?: number             // parsed from Comment ("OPEN BUY 0.1724 @ 79.98" → 0.1724; "CLOSE BUY 6/12 @ 55.00" → 6)
  pricePerUnitPLN?: number      // Math.abs(amountPLN) / quantity — stored for convenience

  // Original currency metadata — display only, never used in calculations
  originalCurrency?: string     // "USD" for US stocks, "PLN" for Polish
  pricePerUnitOriginal?: number // the raw price from Comment ("@ 79.98" → 79.98)

  // For dividend/withholding_tax/interest transactions
  relatedInstrument?: string    // instrument name from Comment ("AGNC Investment")
  relatedTicker?: string        // parsed from Comment ("AGNC.US" → "AGNC")

  // Linking — resolved after import by matching ticker to holdings
  relatedHoldingId?: string     // nullable; set when a matching holding is found

  // Deduplication — XTB's own transaction ID
  // On import: skip any row whose externalId already exists in ft_transactions
  externalId: string            // the "ID" column from XTB CSV

  /**
   * Fee charged on this trade, in PLN (positive), for display only: it is
   * already taken out of `amountPLN`. Set on sales recorded by Close position.
   */
  feePLN?: number
  /**
   * Whether this row moves the account's Cash. Set on rows Close position
   * creates; absent everywhere else, where the source decides (see `affectsCash`).
   */
  affectsCash?: boolean

  comment?: string              // raw XTB comment, preserved for debugging
  source: 'xtb_import' | 'xtb_confirmation' | 'manual' | 'revolut_crypto' | 'emakler_import' | 'bond_holding'
  createdAt: string             // ISO datetime — when added to app
}

// ─────────────────────────────────────────
// ROOT STORE SHAPE
// ─────────────────────────────────────────

export type PortfolioStore = {
  version: SchemaVersion
  accounts: Account[]
  snapshots: Snapshot[]
  settings: Settings
  contributions: ContributionTracking
  transactions: Transaction[]
}

// ─────────────────────────────────────────
// UI TYPES
// ─────────────────────────────────────────

export const DATE_RANGES = ['1M', '3M', '6M', '1Y', 'ALL'] as const
export type DateRange = typeof DATE_RANGES[number]
