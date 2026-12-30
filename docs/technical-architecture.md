# Vestly — Technical Architecture

*Last updated: September 2026*

## Tech stack

| Layer | Technology | Notes |
|---|---|---|
| Framework | React 19 + Vite 7 | SPA, no SSR |
| Language | TypeScript 7 | Strict mode. `typescript` in `package.json` is version 6, which typescript-eslint still needs; `tsc` is version 7, from `@typescript/native` |
| Routing | React Router 7 | Declarative routes in `app/App.tsx` |
| Styling | Tailwind CSS 4 | Via `@tailwindcss/vite`; design tokens in `utils/tokens.ts` |
| State | React Context | `PortfolioContext`, `SettingsContext` |
| Storage | localStorage | All data local, no backend of our own |
| Charts | Recharts 3 | Area charts, donut |
| Tables | TanStack Table 8 | Sorting and filtering on holdings/activity |
| Forms | React Hook Form 7 | |
| Animation | Framer Motion 12 | |
| Dates | date-fns 4 + React Day Picker 10 | |
| Icons | Generated set in `src/generated/icons` | Built from Figma by `npm run icons`; `@web3icons/react` for crypto logos |
| PDF parsing | pdfjs-dist 5 | Revolut crypto account statements, XTB daily confirmations |
| Spreadsheets | SheetJS (`xlsx`) | Installed from the SheetJS CDN tarball, not npm |
| Testing | Vitest 5 + Testing Library | jsdom for components; see [Testing](#testing) |
| Package manager | npm | |

---

## Project structure

Directories, not files — `ls` is always more current than a checked-in tree. What matters is which directory a thing belongs in:

| Directory | Holds | Rule |
|---|---|---|
| `src/app/` | `App.tsx` (routes), `main.tsx`, `ErrorBoundary`, global CSS | Entry point only |
| `src/pages/` | One component per route | Route-level composition; no business logic |
| `src/features/` | Feature-scoped UI: `accounts/`, `dashboard/`, `import/`, `settings/` | Used by one feature |
| `src/components/` | `ui/` primitives, `charts/`, `layout/` | Reusable across features; no domain knowledge |
| `src/domain/` | Pure financial math and portfolio logic | **No side effects, no I/O, no React** |
| `src/importers/` | File parsing: format detection, CSV/PDF/XLS parsers, dedup | Input → `Transaction[]` / `Holding[]` |
| `src/services/` | Outbound network calls: `market-data/`, `news/`, `claude.ts`, `nbp.ts` | Everything that leaves the browser |
| `src/storage/` | localStorage read/write and schema migrations | Only place that touches persistence |
| `src/context/` | `PortfolioContext`, `SettingsContext` | App-wide state |
| `src/hooks/` | Shared React hooks | |
| `src/utils/` | Formatting, tokens, icon helpers, `appStorage` | Generic, domain-free |
| `src/types/` | `index.ts` — every shared type | Source of truth for data shapes |
| `src/generated/` | Icon and logo components built by `scripts/build-icons.ts` | **Never hand-edit** |
| `src/dev/` | `DevShowcase` and import fixtures | Dev-only, mounted at `/dev` |

Imports use the `@/` alias throughout — no `../` traversal.

---

## Routes

Defined in [`src/app/App.tsx`](../src/app/App.tsx).

| Path | Page | Notes |
|---|---|---|
| `/` | `Overview` | Total wealth, area chart, allocation, account cards, AI insight card |
| `/portfolio` | `Portfolio` | Holdings across all accounts; allocation groups and drift. Filtered to one account, the allocation is that account's own, without targets and drift |
| `/activity` | `Activity` | Transaction log with filters and summary bar |
| `/accounts/:accountSlug` | `AccountDetail` | Per-account holdings, chart, per-account AI insight |
| `/dev` | `DevShowcase` | Component showcase, dev builds only |

The sidebar exposes three destinations — Overview (`O`), Portfolio (`P`), Activity (`A`) — each with a keyboard shortcut. **Settings is a dialog, not a route**: `SettingsDialog` in `features/settings/` with its own sidebar over seven panes (General, Portfolio, Market Data, AI Providers, Accounts, Contributions, Data Management).

---

## State management

### PortfolioContext

Owns accounts, snapshots, and transactions. Each slice persists to localStorage through its own `useEffect`, written on every change without debouncing.

State: `accounts`, `snapshots`, `transactions` and `saveError`.

Actions: account and holding CRUD, `importHoldings` (diff-based bulk import), `importTransactions` (merge plus post-processing), `deleteTransaction`, `setTransactions`, `replaceAccounts` (after cost-basis recalculation).

**On mount:** `upsertTodaySnapshot` and `resolveDividendLinks`.

**On any holding add/update/delete and account delete:** `upsertTodaySnapshot`, so today's snapshot always reflects current state. Holding add/update also re-runs `resolveDividendLinks` to catch dividends that had no matching holding at import time.

### SettingsContext

A typed wrapper over `Settings`, persisted to `ft_settings` on every change. Missing settings take their defaults on load — see [data-schema.md](data-schema.md).

---

## Import system

`UnifiedImportModal` in `features/import/` is the single entry point. Three steps: **upload** (CSV/XLS/XLSX/PDF, drag-drop or picker, format auto-detected; one import takes one file, all the daily confirmations, or eMakler's portfolio with its order history, and the window names the files it leaves for later), **account** (target account: every account is listed, those whose type suits the detected format first; the account the window was opened from is chosen, else the first that suits, and the import goes into the account shown), then **flow** (delegates to the matching flow component).

### Detected formats

[`src/importers/formatDetector.ts`](../src/importers/formatDetector.ts) — `DetectedFormat` is the authoritative union.

| Format | Description | Produces |
|---|---|---|
| `pko_ike` | PKO IKE Obligacje Skarbowe CSV | Holdings |
| `xtb_transactions` | XTB statement .xlsx (its Cash Operations sheet, then a holdings check against Open Positions) or Cash Operations CSV | Transactions |
| `xtb_confirmation` | XTB daily confirmation PDF | Transactions |
| `emakler_portfolio` | eMakler Portfolio CSV (CP1250) | Holdings |
| `emakler_order_history` | eMakler Order History CSV (CP1250) | Holdings |
| `revolut_statement` | Revolut Crypto Account Statement PDF (recognised by content), then a holdings check against its closing amounts | Transactions |
| `unknown_csv` | Generic CSV — user maps columns manually | Holdings |
| `unsupported` | Unrecognised; carries a `reason` | — |

`detectFileFormats()` handles multi-file selection, which matters for XTB confirmations — they arrive one PDF per day.

### XTB transactions

Parser: `importers/xtbParser.ts`. Post-import steps inside `importTransactions`:

1. Dedup by `externalId` — skip rows already in the store.
2. `resolveDividendLinks` — attach dividends to holdings by ticker.
3. `upsertSyntheticCashHolding` — derive the XTB cash balance and write it as a synthetic holding.

Only some trade rows carry a ticker, so it is resolved through a **five-level fallback chain** — the `Ticker` column, then the comment, then the other rows of the same file, then a static map, then existing holding names. Each level and its failure mode is documented in [transaction-system.md](transaction-system.md#ticker-resolution-for-trade-rows), alongside the numbered comment at the resolution site in `xtbParser.ts`.

### XTB daily confirmations

Parser: `importers/xtbConfirmationParser.ts`. These PDFs are rotated and must be read by geometric layout rather than text order; buy and sell rows are told apart by cell hue. `importers/tradeDedup.ts` reconciles them against Cash Operations rows, since the same trade appears in both formats. `features/import/useXTBReconcile.tsx` drives the reconciliation UI.

### Revolut

`revolutStatement.ts` reads the Crypto Account Statement (every coin's buys, sells, sends and receives, and the closing amounts); `revolutStatementImport.ts` turns its rows into transactions, with fees as their own rows, and checks the holdings against the closing amounts, offering one 0 PLN adjustment per coin. Details in [transaction-system.md](transaction-system.md#revolut).

---

## Market data

### Live prices

Orchestrated by [`services/market-data/priceFetcher.ts`](../src/services/market-data/priceFetcher.ts). Eligible holdings have both `ticker` and `exchange` set and are not synthetic. Results cache to `ft_price_cache_v3` for **23 hours**, holding by holding (#184): each saved price has its own time and what it's for (ticker, exchange and price currency), so a refresh of one holding or account leaves the others' times alone, and a changed ticker or currency makes only that holding's price old. Opening Overview asks only for prices that are missing or old; a manual refresh asks for all it's given, and changing a holding's ticker or price currency asks for that holding only. A stock held in several accounts is one request (`stockKey` in `tickerUtils.ts`), and each holding converts the answer from its own price currency (#183).

A price that couldn't be fetched is saved as missing, with when to ask by itself again: after an hour when a request was refused or failed (Yahoo's 429; EODHD answers 402 when its daily limit is used up, and a refused request doesn't count towards it), or after 23 hours when every provider asked has no price for it, since each such EODHD request does use up the limit. Saving a new key in Settings → Market Data ends the wait. A failed refresh keeps a price saved less than 23 hours ago.

**Stocks and ETFs are priced by Yahoo Finance first, then EODHD** (`fetchStockPrices` in `priceFetcher.ts`). Yahoo is free and has no daily limit; EODHD's free plan has 20 requests a day, so it's asked only for the stocks Yahoo couldn't price (it doesn't have them, refused, or had no rate), and alone when Yahoo is off. Yahoo's price is the latest `regularMarketPrice` from its chart endpoint (`yahooPrices.ts`), converted at Yahoo's own rate (`USDPLN=X`, …), from the holding's price currency, else the one Yahoo reports, else the market's default, as the price history does. EODHD performs its own FX the same way, with its `.FOREX` rates. Either way prices land in the cache already converted. `settings.priceProvider` is EODHD's slot (`PriceProviderId` is `'eodhd'`); Yahoo's switch is `settings.exchangeRateProvider`. Crypto tickers route to CoinGecko instead; CoinGecko returns PLN directly, so no conversion is applied to those.

The cache key carries its own version because the conversion logic is baked into stored values: v1 → v2 fixed the UK→LSE exchange code and added per-exchange EUR conversion, and bumping the key discards prices computed the old way. Change conversion behaviour and you must bump it again.

The official IKE/IKZE limits for 2026 and 2027 are built in (`domain/contributionLimits.ts`). For another year, `services/contributionLimits.ts` finds the ministry's two notices in Monitor Polski through the Polish parliament's ELI API (free, no key, `/api/sejm`) and reads the amounts from their PDFs, once: when Settings → Contributions or an IKE/IKZE account's page is opened. It takes them only when each is stated for that account type and year and the three fit the ratios set in the law; otherwise the limit has to be typed in, and the lookup waits a day (#232). Requests carry nothing about the user. When adding a year to `BUILT_IN_LIMITS`, add its notices to `limitNotices.fixture.ts` too.

NBP (`services/nbp.ts`, free, no key) supplies historical PLN rates by date and is used by the eMakler importer and by `yahooHistorical.ts`.

### Historical prices

Managed by `hooks/useHistoricalPrices.ts`, cached in `ft_historical_prices_v7` (stored compactly, see [data-schema.md](data-schema.md#storage-footprint)) for **7 days**, refetched when the cache goes stale or the set of holding IDs changes.

A full refetch (the weekly one, Rebuild in Settings, or a new CoinGecko key, which only expires the cache) never throws saved prices away first: `buildHistoricalPricesCache` gets the old cache with `refetch`, a history that can't be fetched keeps its old series, and the cache then expires after a day instead of 7. Closed holdings' series and coin days older than CoinGecko's one year are kept too, since they can't be fetched again.

Only a stock on an exchange Vestly knows (`hasListing` in `domain/exchanges.ts`) or a coin has market prices. A coin is priced by its category, whatever its exchange says, and never by a stock provider. A holding on an unknown market (`Other`, or one an import kept as written) is treated like one without a ticker: nothing is requested for it.

In between, each history is extended once a day. It stores when it was last asked for (`askedAt`), and isn't asked for again that day even when its prices stop short of today, so a delisted stock doesn't start new requests on every open, and adding a holding asks only for the new one. When the request was refused or failed (`failed`), it can be asked for again after an hour, or at once after Retry, a provider switched on, or a new key. A history with no prices at all is asked for with every build. A stock held in several accounts is asked for once per build: from the earliest purchase date when any of its holdings needs the whole history, else from the earliest last cached day. Each holding takes its own days, splits and price currency from the answer (#183). Each history also stores which stock or coin it's for (`stock`) and the purchase date it was fetched from (`askedFrom`): when a holding's ticker or exchange no longer matches, or its purchase date was moved earlier, its saved prices and splits are dropped and fetched again in full, at once, since the ticker, exchange and purchase date are part of the key that starts a build (`historyDoesntFit`, #188). Histories saved before these were stored are used until the cache expires.

Stocks and ETFs come from Yahoo Finance when it's on, with EODHD for a stock Yahoo doesn't have (404) or couldn't answer for, and alone when Yahoo is off (`yahooHistorical.ts`); a catch-up Yahoo answers with no new days (a weekend) asks EODHD nothing, so the free plan's 20 requests a day go only where Yahoo can't help. Yahoo answers 429 to clients that don't connect like a browser, whatever their headers or how often they ask (#126), so the dev server's `/api/yahoo` route fetches through impit, which copies Chrome's TLS handshake and headers (`yahooProxy()` in `vite.config.ts`). A 429 that still comes isn't retried; with EODHD off, the empty history is marked `refusedBy: 'yahoo'` and the chart says Yahoo is refusing requests and points to an EODHD key. Both give actual daily closes (not EODHD's dividend-adjusted ones, since dividends already count as cash) from the purchase date. Each cached history records which provider it came from (`source`) and is fetched again in full rather than joined from both — when the daily catch-up comes from the other provider, when its provider is switched off, or when Yahoo is switched on (a history from EODHD moves to Yahoo at its next catch-up Yahoo answers, too). Prices are in today's share count: Yahoo's closes already are, and EODHD's are divided by the splits after each day. Each history stores its splits (`splits`: from Yahoo's `events=split` in the same request, from EODHD's splits endpoint on a full fetch only), and the chart counts buys and sales dated before a split in the new share count too (`domain/splits.ts`), since no import records splits. A split between two daily catch-ups fetches the history again in full: Yahoo reports it in the catch-up, and EODHD's bars show it as a jump in `adjusted_close / close`, so a catch-up costs no extra EODHD request. The position walk (`domain/position.ts`: average cost, realized gains, Close position, holding sync, the holdings check, the XTB import's new holdings) counts rows before a split in today's share count too, from the split book (`buildSplitBook` in `domain/splits.ts`, `splits` in `PortfolioContext`): the histories' splits, joined with splits looked up on their own for stocks no history covers (`services/market-data/splitLookup.ts`, saved in `ft_stock_splits`). Those are a stock bought in an import, looked up before the XTB import works out its holdings (and in the eMakler preview once a new holding's ticker is filled in, since eMakler's files name instruments without tickers: the cost is worked out again with the splits by `withSplits` in `importers/eMaklerImport.ts`), and a closed holding or rows from an earlier round, looked up in the background (`hooks/useSplitLookups.ts`). A lookup asks Yahoo first and EODHD second, once per stock; one that fails is tried again an hour later. Rows are never rewritten: a row Vestly adds with an earlier date (a filled-in buy, a lot from the holdings check) is saved in its own day's share count. Crypto comes from the CoinGecko market-chart endpoint (`coinGecko.ts`).

`PortfolioAreaChart` reconstructs portfolio value at each point by multiplying each holding's price on that date by the quantity held on that date (`domain/historicalQuantity.ts`), falling back to linear interpolation where no market data exists: from `purchasePrice` to the first known price, or to `currentPrice` when there is none.

### News and dividends

`services/news/` pulls headlines for held tickers from Yahoo (US) and Bankier (PL). Bankier's come from the company's news page (`/gielda/notowania/akcje/<ticker>/wiadomosci`, `parseBankierNews`): the dated items in its article list, without their lead or labels like "PB"; a page without the list gives none (#131). Each headline is kept in `ft_news_cache` (1 h) with its title, day, link and source ("Bankier.pl", or the publisher Yahoo names): up to 10 per holding from the last 30 days, newest first, for a news view later. Links are http(s) only, and Bankier's relative ones are made full; news saved as titles only is fetched again (#134). The insight gets only the latest 3 titles per holding from the last 7 days (`insightHeadlines`). The Overview insight's instructions treat headlines as context only: Claude may mention them, but never as the reason a price moved, since the prompt has no dates for the news or the moves (#132). `market-data/eodhdDividends.ts` fetches upcoming ex-dividend dates and keeps a negative cache of tickers known to pay nothing, so they aren't re-queried for a week. A stock held in several accounts is asked for and listed once, with the amount for all its shares (#183). The dates are kept for a day, or for an hour when a request was refused or failed (`incomplete`), so a failure isn't taken for "no dividends".

---

## AI insights

Opt-in, and **the only feature that transmits portfolio data**. Disabled unless the user enables `anthropicEnabled` and supplies their own Anthropic API key, stored in localStorage like every other setting.

[`services/claude.ts`](../src/services/claude.ts) calls the Anthropic Messages API from the browser (`anthropic-dangerous-direct-browser-access`), using Claude Haiku 5.5 (`CLAUDE_MODEL`, `claude-haiku-5-5`) at low effort. Three requests: a portfolio-level insight, a per-account insight, and a retry when the account insight comes back too short. The model thinks before it answers, so the reply's text is read by block type, not position.

**What is sent:** portfolio or account total in PLN, the change over the selected period, and top holdings by weight with their tickers. **What is not sent:** account numbers, transaction-level history, or any personally identifying information.

The Overview insight waits until the page's numbers are final (price history built, the price refresh on load done, then 600 ms without a change) and asks once with them. Its answers are kept in `ft_insight_cache` for the day, one per chart range, with the numbers each was written for (total, change, largest holding); a saved answer is shown again while the total and the change stay within 1% of the total. If the numbers move while Claude writes, the answer is saved for its own numbers but not shown, and Claude is asked again (#136). The account insight follows the same rules (#222), with one answer per account in `ft_account_insight_<accountId>`, kept until the end of the week and matched by the total, the total return and, for IKE/IKZE, this year's limit and the amount used. The shared 1% rule and the wait are in `hooks/insightNumbers.ts`. Replies use a small markup convention — `{+X}` / `{-X}` for signed values, `[TICKER]` for instruments — parsed at render time for styling.

---

## Domain layer

`src/domain/` holds all financial math as pure functions. Anything that needs a number about the portfolio belongs here, not in a component.

- **Values and P&L** — `getHoldingValue`, `getHoldingPnL`, `getAccountValue(s)`, `getTotalValue`, `getTotalCostBasis`, `getUnrealizedPnL`, `getRealizedPnL`, `getTotalReturn`, `getAccountReturn`, `getAllTimeSummary`
- **Allocation** — `getCurrentAllocation`, `getCategoryAllocation`, `getGroupDrift`
- **Positions** — `walkPosition` (`position.ts`): one account's transactions for one ticker, walked in date order with the average-cost method. The single definition of quantity held, its cost and the profit realized on its sales. `getPositions` walks every account and ticker; `pairTradeFees` (`tradeFees.ts`) matches Revolut's separately stored fees to their trades
- **Transactions** — `resolveTransactionTicker`, `calculateAverageCostBasis`, `computeAccountCashBalance`, `resolveDividendLinks`, `getDividendIncomeForHolding`
- **Time series** — `accountQuantitiesAtDate`, `portfolioDayValue`
- **Snapshots and holdings** — `upsertTodaySnapshot`, `upsertSyntheticCashHolding`, `upsertBondBuyTransaction`, `buildBondBuyTransaction`

`calculations.test.ts`, `position.test.ts` and `tradeFees.test.ts` cover this layer; `csvParser`, `tradeDedup`, `xtbConfirmationParser`, and `formatters` have their own suites.

---

## Testing

Tests sit next to the code they cover and run with `npx vitest run`. `npm run check` runs them together with lint, types and the build, and CI runs it too; `npm run check:quick` runs only the tests that changes since `main` can affect, so run the full check before a push. Most test files share worker threads. A test that sets `process.env.TZ` or replaces `window.location` needs its own process: name it `*.warsaw.test.*` or `*.newYork.test.*`, or add it to `ISOLATED_TESTS` in `vite.config.ts`. CI runs in UTC; files named `*.warsaw.test.*` and `*.newYork.test.*` pin their own time zone, and before a PR the whole suite also runs once with `TZ=Europe/Warsaw`. Tests never reach the internet: a test that fetches replaces `fetch` with made-up answers. Checking the real providers (EODHD, Yahoo, NBP) is done by hand, since their answers change daily.

### Test data

`src/test/builders.ts` makes complete, valid records with neutral made-up defaults, so a test passes only the fields it is about:

```ts
makeHolding({ quantity: 0 })               // 'Example Corp', 10 shares bought at 100 on 2 Jan 2026, in account 'acc1'
makeAccount({ type: 'ike', holdings: [h] }) // an empty brokerage account unless told otherwise
makeBuy({ ticker: 'EXMP', quantity: 5 })   // also makeTransaction, makeSell, makeDeposit
```

- A test that depends on a value sets it itself, even when it matches the default.
- A test about a specific real company uses its real public ticker and name, e.g. `makeHolding({ ticker: 'CDR', exchange: 'PL', name: 'CD Projekt' })`.
- Personal data (real amounts, account or order numbers, broker files) never goes in tests.
- A file whose tests share a subject can wrap a builder with it: `const holding = (f: Partial<Holding>) => makeHolding({ name: 'ACME', ticker: 'ACME', ...f })`.

Ids count up per file (`h1`, `t1`…), so records built without one never collide. `src/domain` uses the builders throughout; older tests elsewhere still build their own records and move over when a change touches them.

### Shared setup

- `@/test/portfolioHarness`: `seedStore({ accounts, transactions, settings })` saves a portfolio in the browser storage, `renderInProviders(…)` renders inside the app's real providers, and `portfolio` is what they hold now. Used by the import tests.
- `@/test/pages`: renders Overview and the account page on a mocked portfolio, on a fixed day.
- `@/test/priceHistory`: daily prices and the price history the chart takes.
- `@/test/memoryStorage`: import it to give a test that runs in Node a `localStorage`.

### In a browser

`scripts/browser.mjs` opens Vestly in a real browser with the made-up portfolio in `src/test/samplePortfolio.ts`. It starts its own dev server on a free port, and blocks every request except the font's, so no prices are fetched. It needs Playwright, which cloud sessions have; elsewhere it says how to add it.

- `npm run shot -- /portfolio /activity --theme light,dark --width 1440,1024` saves a screenshot of each, in `node_modules/.cache/screenshots` unless `--out` says otherwise. `--empty` starts with no data.
- To click through a page, import `browse` in a script of your own. `edit` changes the sample portfolio first, with the builders above:

```js
await browse({
  path: '/accounts/example-broker',
  edit: ({ accounts }, { makeHolding }) => accounts[0].holdings.push(makeHolding({ accountId: 'broker', quantity: 0 })),
}, async ({ page, shot, errors }) => { … })
```

A step that can't find its element fails after 3 seconds and saves a screenshot of the page as it was.

### PDF imports

`src/test/pdfs` holds two made-up XTB order confirmations, one upright and one sideways (text turned a quarter turn, as XTB sends most of them), each two pages long: a green buy and a red sale in PLN, then a green buy in USD on page two. Their orders are the made-up ones in `src/importers/xtbConfirmation.fixture.ts`. `xtbConfirmationPdf.ts` writes them; after changing it, run `npm run test-pdfs`, or a test fails while the files differ. Tests that read them with the real pdf.js import `@/test/pdfs/pdfjsWorker` first.

Tests run in Node, where pdf.js hands over pictures differently from a browser: that is how #156 got through with every test passing. So a change to PDF importing (`pdfText.ts`, the XTB confirmation or Revolut statement parsers, or a pdf.js update) also needs a check in the app: in `npm run dev`, import `src/test/pdfs/xtb-confirmation-sideways.pdf` into a brokerage account and check that the preview shows the KRU buy (−99 PLN), the PKN sale (119 PLN) and the AAPL buy (−432 PLN) with Buy and Sell already set.

---

## Security

- **No backend.** Everything runs in the browser; there is no server component and no account system.
- **No telemetry.** No analytics, no error reporting, no tracking of any kind.
- **Market data requests carry only ticker symbols and an API key** — standard public market-data calls that reveal what you hold, but not how much.
- **AI insights transmit portfolio totals and top holdings to Anthropic** when the user explicitly enables the feature and supplies a key. See [AI insights](#ai-insights) for exactly what leaves the browser. This is the single exception to data staying local, and it is off by default.
- **API keys live in localStorage**, since there is no server to hold them and no build-time env vars. Anyone with access to the browser profile can read them.
- **Imported statements are parsed entirely in-browser.** No uploaded file is ever transmitted.
- **A Content-Security-Policy limits what the page can run and reach** (#141). The Vite dev server and `vite preview` send it as a header, built by `contentSecurityPolicy()` in `vite.config.ts`. The browser then runs only Vestly's own scripts and connects only to the hosts below, so a bad script couldn't send the keys in localStorage elsewhere.

### Content-Security-Policy

| Directive | Allows | Why |
|---|---|---|
| `default-src` | `'self'` | Anything not listed below comes from Vestly itself. |
| `script-src` | `'self'` | Vestly's own bundles, including the chunks loaded on demand: xlsx, pdf.js, the import window and the crypto icons. No `eval`. |
| `style-src` | `'self'`, `https://fonts.googleapis.com` | The app stylesheet, and the Google Fonts stylesheet `index.css` imports for TASA Orbiter. Runtime styles must live in a stylesheet: a `<style>` tag added by script is blocked (style props set by React and Motion are fine). |
| `font-src` | `'self'`, `https://fonts.gstatic.com` | The TASA Orbiter font files. |
| `img-src` | `'self'`, `data:` | Vestly's images; `data:` for the profile photo, small inlined assets and the dithered logo, which draws itself from an in-memory SVG. |
| `connect-src` | `'self'`, `https://api.nbp.pl` | Every other API (EODHD, Yahoo Finance, CoinGecko, Anthropic, Bankier, the Polish parliament's legal acts) goes through the `/api/*` proxies in `vite.config.ts`, which count as `'self'`. NBP is called directly; it allows cross-origin requests. |
| `worker-src` | `'self'` | The pdf.js worker. |
| `object-src` | `'none'` | No plugins. |
| `base-uri` | `'self'` | A `<base>` tag can't redirect relative URLs. |
| `form-action` | `'self'` | Forms can't post elsewhere. |
| `frame-ancestors` | `'none'` | Another site can't embed Vestly in a frame. |

The dev server also allows `'unsafe-inline'` scripts and styles, for Vite's React refresh script and the CSS it injects; `vite preview` serves the built app without them. A new provider called from the browser, or a new outside asset, needs adding here and in `contentSecurityPolicy()`, or the browser blocks it and logs a CSP error in the console.

---

## Pending work

- **FIFO cost basis** — `getRealizedPnL` handles sells using a running weighted-average cost. Polish tax reporting requires FIFO, which is not implemented.
- **Tax reporting export** — not built.
- **Mobile layout** — out of scope for the current version; the app assumes a desktop viewport.
- **Additional price providers** — Yahoo Finance and EODHD only. The Alpha Vantage and Tiingo placeholders were removed; another would need its own switch and a place in `fetchStockPrices`.
