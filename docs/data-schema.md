# Vestly — Data Schema

*Last updated: December 2026 · Schema version: 5.0.0*

> **Type definitions live in [`src/types/index.ts`](../src/types/index.ts)** — that file is the source of truth and is compiler-enforced. This document deliberately does not restate it. What lives here is the knowledge the types can't carry: which localStorage keys exist and how long they live, why the migrations exist, and how derived values are calculated.

---

## Design decisions

- **All monetary values in PLN** — convert at entry, never store foreign currency. Original-currency fields on `Transaction` are metadata only, never used in math.
- **Purchase date only** — a holding stores its cost basis and purchase date, not a price series. Historical prices are fetched and cached separately, keyed by holding.
- **Holdings are the source of truth for value; transactions are an audit log.** Imports populate `ft_transactions`, but portfolio value is always computed from `Holding.quantity × currentPrice`.
- **Daily snapshots** — upserted on app open and on every holding change, one per calendar day. Past days are never modified.
- **localStorage only**, apart from the filters (sessionStorage) — no server, no sync. Everything is per-browser.
- **IKE/IKZE contribution tracking** — annual limits per Polish tax law: the official ones, unless another is typed in (#232).

---

## localStorage keys

Vestly owns **every key prefixed `ft_`**. That prefix is the authoritative definition, enumerated at runtime by `listAppKeys()` in [`src/utils/appStorage.ts`](../src/utils/appStorage.ts) — the crash-recovery path in `ErrorBoundary` depends on it. Prefer that function over the table below; a hand-maintained list has already gone stale once.

### Core data

| Key | Holds | Defined in |
|-----|-------|-----------|
| `ft_version` | `SchemaVersion` — drives the migration chain | `storage/portfolioStore.ts` |
| `ft_accounts` | `Account[]`, each with its nested `holdings` | `storage/portfolioStore.ts` |
| `ft_snapshots` | `Snapshot[]` — one per calendar day | `storage/portfolioStore.ts` |
| `ft_settings` | `Settings` | `storage/portfolioStore.ts` |
| `ft_contribution` | `ContributionTracking` — IKE/IKZE limits typed in by hand, per year, and whether the higher IKZE limit for the self-employed applies (`selfEmployed`). The official limits aren't stored here (`domain/contributionLimits.ts`); the amount used is worked out from deposits (or purchases), never stored (`domain/contributions.ts`) | `storage/portfolioStore.ts` |
| `ft_transactions` | `Transaction[]` — the import audit log | `storage/portfolioStore.ts` |

### Caches (all expendable — deleting any of them costs only a refetch)

| Key | Holds | TTL | Defined in |
|-----|-------|-----|-----------|
| `ft_price_cache_v3` | live prices, PLN, and which couldn't be fetched | **23 h** per holding; a failed one is tried again after 1 h | `services/market-data/priceFetcher.ts` |
| `ft_historical_prices_v7` | per-holding daily price series, stored compactly (see [Storage footprint](#storage-footprint)), and when each was last asked for, and which stock and purchase date it's for (#188) | **7 d**; extended once a day, a failed one after 1 h | `storage/historicalPriceStorage.ts` |
| `ft_stock_splits` | splits looked up for stocks no price history covers, by ticker | none (one lookup per stock) | `storage/splitStorage.ts` |
| `ft_insight_cache` | portfolio-level AI summary, one per chart range | until the end of the **day** | `hooks/usePortfolioInsight.ts` |
| `ft_account_insight_<accountId>` | per-account AI summary | until the end of the **week** | `hooks/useAccountInsight.ts` |
| `ft_dividend_calendar_cache` | upcoming ex-dividend dates | **24 h**, or 1 h when some couldn't be fetched | `hooks/usePortfolioInsight.ts` |
| `ft_news_cache` | headlines for held tickers | **1 h** | `hooks/usePortfolioInsight.ts` |
| `ft_no_div_cache` | negative cache: tickers known to pay no dividend | **7 d** | `services/market-data/eodhdDividends.ts` |
| `ft_official_limits` | official IKE/IKZE limits looked up for years Vestly doesn't ship with, and when a lookup last failed | none (one lookup per year); a failed one is tried again after **24 h** | `services/contributionLimits.ts` |

> **A cache's key carries a version** (`_v3`, `_v7`) when a stored copy can't be read the new way: changing the version makes every browser download it again instead of misreading it. Keys of earlier versions are removed on start (see below).

AI-insight caches also keep the numbers each answer was written for: an answer is no longer used once the total or the change next to it has moved by more than 1% of the total, even while still inside its TTL.

### Filters (sessionStorage)

`ft_filters_portfolio` and `ft_filters_activity` hold the filters picked on each page, defined in `storage/filterStorage.ts`. They are the only keys in **sessionStorage**: they last through a refresh and a visit to another page, and go when the tab closes. An account or instrument that no longer exists is dropped when they are read. They aren't part of a backup, and Restore Backup, Clear All Data and the recovery screen's reset remove them.

---

## Migrations

`ft_version` holds the schema version (`5.0.0`, `SCHEMA_VERSION` in [`src/storage/portfolioStore.ts`](../src/storage/portfolioStore.ts)). It is stamped when there is none, and copied into every backup. No version of Vestly in this repository wrote an older one, so there are no steps from earlier versions; a change that needs one would add it and raise the number.

These run on every app open, whatever the version:

- **`removeOldKeys()`** ([`storage/portfolioStore.ts`](../src/storage/portfolioStore.ts)) — removes keys earlier versions wrote that nothing reads any more: `ft_price_cache_v2`, `ft_emakler_order_keys` (#105), and every `ft_historical_prices*` key except the current one.
- **`migrateSnapshots()`** ([`storage/portfolioStore.ts`](../src/storage/portfolioStore.ts)) — drops empty snapshots (`totalValue === 0` with no `accountValues`).
- **`migrateLegacyExchangeCodes()`** ([`storage/migrations.ts`](../src/storage/migrations.ts)) — rewrites exchange codes older imports stored (`DE` and `DEU-XETRA` become `XETRA`).
- **`SettingsContext` load** ([`context/SettingsContext.tsx`](../src/context/SettingsContext.tsx)) — fills in missing settings with their defaults, and drops the old `timezone` setting and a photo that isn't an image.

Allocation targets are **user-definable groups** (`{id, name, categories[], target}`), not four hardcoded buckets; a group maps one or more `AssetCategory` values to a single target percentage.

---

## Snapshot upsert

`upsertTodaySnapshot()` in [`src/domain/snapshots.ts`](../src/domain/snapshots.ts):

1. Look in `ft_snapshots` for an entry matching today's `YYYY-MM-DD`.
2. Found → replace its values, keeping the same `id`.
3. Not found → append a new entry with a fresh uuid.

Past-day snapshots are never rewritten, so the history is append-only in practice.

---

## Calculation reference

All derived — never stored, always computed.

```
// Single holding
value        = quantity × currentPrice
costBasis    = quantity × purchasePrice
pnl          = value − costBasis
pnlPercent   = pnl / costBasis × 100

// Aggregates
accountValue = Σ holding.value
totalValue   = Σ accountValue
categoryValue(c) = Σ value where category === c    // 'stocks' spans 'stock' + 'etf'
allocationPct(c) = categoryValue(c) / totalValue × 100

// Rebalancing — evaluated per allocation GROUP, not per category
groupValue(g)  = Σ categoryValue(c) for c in g.categories
drift(g)       = groupPct(g) − g.target
// Portfolio suggests rebalancing for every group where |drift(g)| > settings.rebalancingThreshold

// XTB synthetic cash holding (computeAccountCashBalance — also the chart's cash on a past day)
cashBalance  = Σ amountPLN over the account's transactions where affectsCash(t)
// deposits/dividends/interest are positive; buys/taxes/fees negative.
// affectsCash(t) = t.affectsCash when set (rows made by Close position),
//                  otherwise source is not 'bond_holding' or 'emakler_import'.
// Crypto accounts are excluded — they get no synthetic cash holding.

// Ticker resolution (resolveTransactionTicker)
ticker = t.ticker ?? staticLookupInstrument(t.instrument)?.ticker

// Position — one ticker in one account, walked in date order (walkPosition)
buy           : qty += quantity;  cost += |amountPLN| + fee
receive       : qty += quantity;  cost += |amountPLN|                // 0 when the cost is unknown
sell / send   : cost −= (cost / qty) × quantity;  qty −= quantity   // average unchanged
sell          : realized += (amountPLN − fee) − (cost / qty) × quantity
qty reaches 0 : cost = 0          // a later buy starts a new pool at its own price
avgCost(account, ticker) = cost / qty
// Same day, time unknown (date-only rows): buys and receives run before sells and sends.
// fee: Revolut stores a trade's fee as a separate row; pairTradeFees matches it to its
// trade through the two externalIds (the fee's is the trade's plus "-fee"). XTB Cash Operations also has separate fee rows
// (Commission, SEC fee, Tax IFTT), but nothing links them to a trade, so they move Cash
// and are not part of cost or realized profit. Other sources have the fee in amountPLN, or none.
// Selling or sending more than is held (a buy is missing from the log): only the held units
// count, with the same share of the proceeds; the rest add to position.unexplainedQuantity.

// Realized profit, whole portfolio (getRealizedPnL)
realizedPnL = Σ position.realizedProfitPLN over every account and ticker (getPositions)
// Positions are keyed by positionKey(t): `#relatedHoldingId` for a bond lot's own rows
// (source 'bond_holding' — each lot is costed on its own, even when lots share a ticker);
// otherwise the resolved ticker; otherwise `#relatedHoldingId` for a trade linked to a holding.

// Close position (domain/closePosition.ts) — whole holding, one sale
sale.amountPLN = saleAmount − fee          // fee also kept in sale.feePLN, for display only
sale.amountPLN = amountReceived            // bonds: PKO pays out after the fee; the fee is recorded only
filledInBuy    = holding.quantity − units the log holds at the sale date
                 + units sold since purchaseDate that the log can't explain, at purchasePrice,
                 dated purchaseDate, affectsCash: false     // only when the log is short
sale.affectsCash = account is not crypto ∧ no buy was filled in
                 ∧ every buy/receive since the position last stood empty, up to the sale, has affectsCash
                 // an earlier round, already sold out, doesn't count
closedRow.profit = the sale's own entry in the position walk (walkSales) — the same number
                   it adds to realizedPnL; closedRow.% = profit / cost of the units it removed

// Closed by an import's sales (planCloseFromSales) — no sale of its own
filledInBuy    = units the walk can't explain since the buy's day (unexplainedQuantity), at purchasePrice
closes only if  units held before the first upload sale ≥ holding.quantity
                ∧ nothing is held after the last one
closedAt       = day of the last upload sale
closedRow.profit = every sale since the position last opened, summed (walkClosingSales)

// Chart, closed holdings
value(h, d) counts only while d < h.closedAt; without cached prices it is interpolated
from purchasePrice at purchaseDate to currentPrice at closedAt (crypto included).
// A holding whose cached prices start after its purchase, open or closed, is interpolated
// to the first of them on the days before.
// A position the log shows sold out that no holding stands for (a stock sold before the first
// XTB import) counts the same way, from its cost to its sale price (domain/soldPositions.ts, not saved).

// Crypto quantity
netQty(ticker)  = Σ(buy + receive qty) − Σ(sell + send qty)

// Income, per calendar year — the tax legs are already negative
dividendsNet = Σ(dividend amountPLN) + Σ(withholding_tax amountPLN)
interestNet  = Σ(interest amountPLN)  + Σ(interest_tax amountPLN)

// Total return
totalReturn  = pnl + dividendsNet(holding.id)
totalPct     = totalReturn / costBasis × 100
// An account's is the sum over its holdings (getAccountReturn), on Overview's card and its own page

// Historical quantity, for chart reconstruction
qtyAtDate(h, d) = Σ(buy + receive qty on or before d) − Σ(sell + send qty on or before d)
// Falls back to h.quantity when there are no such rows yet: dividends alone don't count.
```

---

## Notes on specific types

Details worth knowing that aren't obvious from reading the type alone:

- **`Holding.isSynthetic`** — auto-managed, never manually edited. Currently only the XTB Cash holding, derived from transaction history.
- **`Account.closedHoldings`** — optional. Holdings marked as sold with Close position, kept apart from `holdings` so totals, allocation, snapshots, price refresh, imports, the Portfolio page and AI summaries never see them. Only Account detail (Closed positions), the chart's history, IKE/IKZE contribution totals and holding deletion read them. Absent until an account closes something; no migration.
- **`Holding.closedAt`** — optional `yyyy-MM-dd`, set on every holding in `closedHoldings` and removed by Reopen.
- **`Transaction.feePLN`** — optional, positive. The fee on a sale recorded by Close position, already out of `amountPLN` (subtracted by the app for stocks, ETFs and crypto; for a bond, taken by PKO before paying out); Activity shows it, and nothing subtracts it again (`walkPosition` reads only `pairTradeFees`).
- **`Transaction.affectsCash`** — optional. Set on the rows Close position creates, saying whether they move Cash (see the calculation reference). Absent on every other row, where the source decides.
- **Close position rows** — `source: 'manual'` (`'bond_holding'` for a bond lot, so the lot stays its own position), `relatedHoldingId` set, `externalId` `close-sell-<holdingId>` for the sale and `close-buy-<holdingId>` for a filled-in buy. Reopen removes exactly the rows with those ids. A holding an import closed with its own sales has no `close-sell` row: its Closed positions row reads the position's last sale on or before `closedAt`, and Reopen leaves those imported sales in place.
- **`Transaction.externalId`** — the deduplication key. On import, any row whose `externalId` already exists is skipped. XTB supplies its own ID column; Revolut and eMakler rows get one generated. Revolut statement rows: `revolut-stmt-{coin}-{type}-{utcISO}-{quantity}-{n}`, their fee rows the same plus `-fee`, and the holdings check's adjustments `revolut-stmt-adjust-{coin}-{end date}-{difference}` (see [transaction-system.md](transaction-system.md#revolut)).
- **`Transaction.source`** — `'xtb_import' | 'xtb_confirmation' | 'manual' | 'revolut_crypto' | 'emakler_import' | 'bond_holding'`. `bond_holding` marks the rows the app makes for one bond lot: its buy, and its sale once closed. XTB has two distinct sources because the Cash Operations CSV and the daily-confirmation PDF overlap and must be deduped against each other.
- **`send` / `receive`** — crypto transfers. `send` carries `amountPLN: 0` (no fiat proceeds); `receive` carries the cost basis in PLN, or 0 when unknown. The Revolut statement's holdings check also adds one 0 PLN `receive` or `send` per coin to bring it to the statement's closing amount: an ordinary transfer row with `affectsCash: false` and the note "Adjustment to match Revolut statement" in `comment`, told apart by its `externalId`. Activity labels these rows "Adjustment". No new field or type, so the schema version and backup validation are unchanged.
- **`sell`** — `amountPLN` is the proceeds, positive: after fees where the source includes them (confirmations, Close position), the gross proceeds from XTB Cash Operations, whose fees are separate `fee` rows. Realized profit uses the average-cost method (see the calculation reference); there is no FIFO logic.
- **`fee`** — Revolut crypto imports store each trade's fee as its own `fee` row, with the coin in `relatedInstrument`/`relatedTicker` (statement rows) or nothing (rows of the retired per-transaction import). Its `externalId` is the only link to the trade; `pairTradeFees` ([`domain/tradeFees.ts`](../src/domain/tradeFees.ts)) documents the id scheme. XTB Cash Operations fee rows (`Commission`, `SEC fee`, `Tax IFTT`) are `fee` too, negative, with the instrument in `relatedInstrument`/`relatedTicker`; they are never paired with a trade.

---

## Storage footprint

localStorage holds about 5 MB per site, and Vestly keeps everything there. Measured with made-up portfolios in the app's own storage shapes (#150):

| Portfolio | Price history | Transactions | Snapshots | Total |
|---|---|---|---|---|
| 20 holdings bought 2 years ago, 300 transactions, 1 year of snapshots | 120 KB | 149 KB | 161 KB | about 0.5 MB |
| 20 holdings bought 8 years ago, 1,500 transactions, 2 years of snapshots | 448 KB | 744 KB | 322 KB | about 1.5 MB |
| 60 holdings over 10 years, 5,000 transactions, 3 years of snapshots | 1.6 MB | 2.4 MB | 636 KB | about 4.8 MB |

Accounts, settings and the other caches add little (the news cache, the next largest, is about 35–115 KB).

**Price history is stored compactly.** It's one price per day for each holding since its purchase, and it used to be about 65% of the total. `historicalPriceStorage.ts` stores each holding's first date, the number of days between each price and the one before (weekends and holidays leave gaps), and the prices rounded: 4 decimals from 1 PLN up, 6 significant digits below, so cheap coins keep their digits. That's about 4.7× smaller than writing `{ "date", "pricePLN" }` for every day. Only `loadHistoricalPricesCache` and `saveHistoricalPricesCache` see the stored form.

**Transactions are now the largest part**, and they're the user's own data, so they're never trimmed.

**When storage is full:**

- **Core data** (`writeKey`): the write throws `StorageQuotaError`, the red storage banner appears, and the change is lost when the tab closes. Exporting a backup, then clearing cached data in Settings → Data Management, makes room.
- **Price history**: it isn't saved, and the console logs its size. The chart still works from what it downloaded, and downloads it again next time.
- **Other caches** (`writeCacheKey`): not saved; the next read is a cache miss.
