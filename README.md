# Vestly

A client-only personal portfolio tracker built for Polish investors. Track stocks, ETFs, treasury bonds (Obligacje Skarbowe), crypto, and retirement accounts (IKE / IKZE) in one dashboard — with **all data stored locally in your browser**. No backend, no sign-up, no telemetry.

## Why

Polish investors juggle accounts across XTB, eMakler, PKO (IKE bonds), Revolut, and banks — with no unified view. Tools that do aggregate either don't understand Polish investment vehicles (IKZE limits, Obligacje Skarbowe) or want your money in their cloud. Vestly keeps everything on your machine.

## Features

- **Multi-account dashboard** — brokerage, IKE, IKZE, crypto, and savings accounts with per-account and total portfolio views
- **Broker imports**
  - XTB: portfolio CSV (holdings) and Cash Operations CSV (full transaction history)
  - PKO IKE: Obligacje Skarbowe CSV, with bond purchase dates derived from series tickers (EDO/COI/TOS/…)
  - eMakler: portfolio and order-history CSVs, with automatic PLN cost basis via historical NBP exchange rates
  - Revolut: crypto statement PDFs (parsed in-browser with pdf.js)
- **Transactions** — dividends, withholding tax, interest, deposits; realized and unrealized P&L; income summaries per year
- **Allocation & rebalancing** — custom allocation groups with drift alerts
- **IKE / IKZE contribution tracking** against the official annual limits, or your own
- **Market data** — live prices and history from Yahoo Finance (no key needed), with EODHD as a backup, and CoinGecko for crypto; FX via NBP (no key needed)
- **AI insights** *(optional)* — short portfolio and account summaries generated with your own Anthropic API key
- **Backup / restore** — export everything as a plain JSON file (API keys are never included)

## Getting started

```bash
npm install
npm run dev
```

Then open http://localhost:5175.

> **Note:** Vestly is designed to run locally via `npm run dev`. Market-data and AI requests are routed through the Vite dev server's proxy (see `vite.config.ts`) to avoid browser CORS restrictions — a static production build has no proxy, so price refresh and AI insights won't work there without hosting your own equivalent.

### API keys (all optional)

The app is fully usable without any keys — prices can be entered or imported manually. To enable live data, add keys in **Settings**:

| Provider | Used for | Free tier |
|----------|----------|-----------|
| [EODHD](https://eodhd.com) | Backup for stock/ETF prices and history, dividend calendar | yes (20 requests a day) |
| [CoinGecko](https://www.coingecko.com/en/api) | Crypto prices & history | yes (keyless works too) |
| [Anthropic](https://console.anthropic.com) | AI portfolio insights | pay-as-you-go |

Yahoo Finance (stock/ETF prices, history and US news, asked first) and NBP (exchange rates) require no keys. Neither does the Polish parliament's API, asked only for a year's IKE/IKZE limits when Vestly doesn't have them yet. All keys are stored in your browser's localStorage and sent only to the respective provider — never to any third party.

## Privacy model

- All portfolio data lives in `localStorage` — nothing is uploaded anywhere
- Price/AI providers are called directly from your browser, with your own keys, and only while
  their switch is on in Settings — a provider that's off is never contacted, even with a key saved
- Out of the box, Yahoo Finance, NBP and CoinGecko (no key needed) are on; Anthropic and EODHD
  stay off until you switch them on. With Anthropic on, a summary of your holdings (names,
  tickers, values, weights and returns) is sent to Anthropic to write the AI insights
- While AI insights are on, the tickers of your Polish holdings are also sent to Bankier
  to fetch recent news for the insight. Bankier needs no key and has no switch of its own; it's
  only contacted while Anthropic is on
- Backups are plain JSON files you control; API keys are excluded from them

## Project structure

```
src/
├── app/          Composition root — App, main, ErrorBoundary, index.css
├── assets/       Static files imported by URL (logo, provider marks, theme previews)
├── generated/    Codegen output from `npm run icons` — never edited by hand
│   ├── icons/    Monochrome UI icons      → @/generated/icons
│   └── logos/    Full-colour brand marks  → @/generated/logos
├── components/   Presentation only — ui/ (primitives), charts/, layout/
├── features/     Feature modules — accounts/, dashboard/, import/, settings/
├── pages/        Routed screens
├── domain/       Pure portfolio logic (calculations, holdings, transactions, snapshots)
├── importers/    Broker file parsing (XTB, eMakler, PKO, Revolut) + format detection
├── services/     External I/O — market-data/, news/, nbp, claude
├── storage/      localStorage persistence and schema migrations
├── context/      React context providers
├── hooks/  utils/  types/
└── dev/          Dev-only component showcase and fixtures (excluded from the bundle)
```

Two conventions worth knowing: every internal import uses the `@/` alias
(no `../../..` chains), and unit tests sit next to the code they cover
(`domain/calculations.test.ts`).

## Tech stack

React 19 · TypeScript · Vite · Tailwind CSS 4 · Recharts · TanStack Table · pdf.js · SheetJS

```bash
npm run check        # lint, types, build and all tests, side by side
npm run check:quick  # lint, types and only the tests your changes affect
npm run shot -- /portfolio --theme dark  # screenshot a page with made-up data
npm test             # vitest unit tests
npm run lint         # eslint
npm run typecheck    # tsc
npm run build        # type-check + production build
```

## License

MIT — see [LICENSE](LICENSE). Not covered by it: the data-provider logos and the company, broker and ETF logos shown for holdings, which are trademarks of their owners, and the UI icons taken from [Lucide](https://lucide.dev) and [Heroicons](https://heroicons.com), which keep their own licenses. [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) lists them, with both icon licenses in full.

## Disclaimer

Vestly is a personal tracking tool, not financial advice. Figures it computes (P&L, cost basis, contribution limits) may contain errors — always verify against your broker's statements.
