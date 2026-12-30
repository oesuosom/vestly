# Changelog

All notable changes to Vestly are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- **IKE and IKZE limits fill in by themselves** — the yearly limits had to be looked up and typed into
  Settings → Contributions again every January. The official limits for 2026 and 2027 now come with
  Vestly, and later years are looked up once in the official notices from Monitor Polski. A limit you
  typed in stays, marked "Your limit", and "Use official" goes back. A new "Self-employed" switch uses
  the higher IKZE limit. If a limit can't be read with certainty, the page says so and you can type
  it in (#232).
- **Bonds of the same series, together** — when an account holds a series you bought more than once,
  a bond's Purchase History lists every purchase of it, marks the one you're looking at and adds up the
  series. Click another purchase to open it.
- **Filters stay where you left them** — the filters on Portfolio and Activity, dates included, were
  cleared when you refreshed or opened another page. They now last until you close the tab. "View all"
  in the Cash panel still shows all of that account's activity.

### Changed

- **Import into any account** — once an account fitted the file, the import window hid the others, so
  an XTB file for an IKE at XTB could only be imported from that IKE's own page. Every account is now
  listed: the ones that fit come first, and one of them is still suggested.
- **Import previews and tax labels match** — the XTB previews now look like the Revolut one, and the
  tax on a dividend is called "Dividend tax" in the Cash panel too, as in the holding panel.
- **Allocation follows the account filter** — with Portfolio filtered to one account, the allocation
  card still showed the whole portfolio. It now shows that account's total and split, adding up to
  100%, and dims the groups it doesn't hold. Targets and the rebalancing warning are for the whole
  portfolio, so they show under All Accounts only.
- **Overview's AI insight looks like the rest of the app** — it has the same card and label as the figures
  above it and the larger text of the insight on an account's page, and explains an error the same way,
  with buttons to try again and to open the AI settings.

### Fixed

- **Prices no longer come from the wrong stock or coin** — a coin whose exchange wasn't set to Crypto
  got the price of a stock with the same ticker, and a stock on a market Vestly doesn't know was looked
  up in New York. Coins are now always priced as coins, and a stock on an unknown market keeps its price
  until you set its exchange. Changing a holding's ticker or exchange also drops the price currency
  learned for the old one.
- **Price history isn't lost when it can't be fetched again** — the weekly refresh, Rebuild in
  Settings → Market Data and a new CoinGecko key all threw the saved history away first. What can't be
  fetched now stays as it was and is tried again the next day, including holdings you've closed and
  coin prices older than a year.
- **Closing a holding shows the right profit** — when part of it was sold earlier and its buys were
  never imported, closing the rest counted too few units and showed too little profit.
- **Deleting one buy no longer deletes the whole holding** — a holding is now removed with a buy only
  when no other buy or received transfer belongs to it.
- **eMakler sales are no longer saved as 0 PLN** — when an exchange rate couldn't be found, a sale was
  saved with no value and read as a total loss. That instrument's orders are now left out with a
  warning, and importing the file again later adds them.
- **XTB import stops offering holdings you already added** — one saved without a ticker was offered
  again on every import, and could be added twice.
- **The chart's change is right when a holding is missing from it** — buying more of a stock without
  price history, or receiving a coin Vestly can't price, showed up as a loss or a gain.
- **Stocks sold before your first XTB import no longer look like a loss** — the chart dropped when they
  were bought and jumped when they were sold. They now count from what they cost to what they sold for.
- **Long lists stay on screen** — a list opened near the bottom of the window ran off it. It now opens
  upwards when that fits better, scrolls when it's too long, and follows its field when you scroll.
- **A holding that gets a ticker later gets its price history at once** — the chart could keep the
  straight line from before it had one until the next day.
- **Activity's cards show the minus sign** — when you sold for more than you bought, "Invested" showed
  the amount as if you had put it in. The same went for "Dividends earned" with only tax in view.
- **Deleting a holding also takes rows saved under its ticker** — a transaction that only said "KGH", not
  "KGHM", stayed behind in Activity and in the Cash balance.
- **The dates next to Overview's chart match it** — on ALL they left out holdings you've closed, so they
  could start years later than the chart.
- **The change next to the charts counts every stock split** — selling a holding after a split Vestly had
  looked up, but had no price history for, could show a loss instead of a gain.
- **A bond's line in the charts follows its price at once** — after you changed a bond's price, the chart
  kept the old line until the next day.
- **Overview's AI insight matches the period you picked** — switching periods while Claude was writing
  could leave another period's text next to the new numbers. It now shows as loading until the right one
  is ready.
- **The AI insight is no longer blank when there's nothing to write about** — with AI on, an empty account
  showed an empty box, and Overview a card with only its title. Both now say when a summary will appear.
  An insight also no longer stays after you remove the last holding it was about.
- **Filter on Activity opens on the full list of filters** — after you edited a filter from its chip, the
  Filter button kept opening that filter's list.
- **A holdings file without purchase dates can be imported** — leaving Purchase Date as "None" is
  allowed, but every row was then refused. New holdings now get today's date, and ones you already have
  are found by their ticker and keep theirs.
- **Prices like "1.234,56" are read right** — in a holdings file, and in the purchase price typed in the
  eMakler preview, it was read as 1.234. "1,234.56" works too, and "1.000" counts as a thousand when the
  file's other numbers use a decimal comma.
- **Dates in a holdings file are checked** — "12/31/2025" was saved as a date that doesn't exist, and so
  was 31 February. American dates are now read right when the file shows that's what they are, and a day
  that doesn't exist is an error on its row.
- **Excel holdings files with real dates can be imported** — a date typed into Excel is stored as a
  number, and every row with one was refused.
- **Polish letters in a holdings CSV stay readable** — a CSV saved by a Polish Excel turned "Spółka" into
  "Sp□ka", both in the column list and in the saved holding.
- **A damaged or password-protected Excel file no longer hides the others** — when one was dropped
  together with good files, none of them were listed and no message appeared. It's now marked as
  unsupported and the rest can be imported.
- **XTB amounts with a decimal comma are read whole** — in a comma-separated Cash Operations file saved
  by another app, "-1234,56" was imported as −1234 and "2 000,00" as 2.
- **Buying the same amount two days in a row counts twice** — when XTB files were imported each day, the
  second day's trade was left out as already imported. Trades are now compared only between Cash
  Operations and daily confirmations, never within one of them.
- **An XTB statement with nothing new still checks your holdings** — importing the same .xlsx again
  showed "Import 0 transactions", switched off, so the comparison with what XTB holds couldn't be
  reached. You can now continue to it.
- **Prices no longer go back when you confirm an import step** — prices fetched while one of the steps
  after an XTB or Revolut import was open were replaced by the older ones, in every account.
- **Closing the import window cancels the import** — closed while it still said "Importing…", an XTB or
  eMakler import went on in the background and saved its transactions without a word.
- **The import window says which files it leaves out** — with two XTB statements, or a statement and a
  daily confirmation dropped together, only the first was imported and nothing said so. The others are
  now named, so you can import them next.
- **The eMakler preview no longer asks for values it ignores** — on a holding you already have, a
  purchase price you typed or a category you picked did nothing, and an ETF was shown as a stock. Those
  rows now show the price and category the holding keeps.
- **The eMakler import says what it recorded** — after an order history that only added transactions, it
  said "No changes were made."
- **An eMakler order history of finished trades can be imported** — when everything in it had been bought
  and sold again, Confirm Import stayed switched off.
- **An account's return is the same on every screen** — the account page left dividends out of Total
  return, at the top and in its table, so it could show a loss where Overview and Portfolio showed a gain.
  It now counts dividends after tax, as they do, and so does the account's AI insight.
- **A dividend no longer takes a holding off the chart** — a holding with a dividend but no recorded buy,
  such as one added by hand, was missing from the value chart from the day of its first dividend, and the
  gain above the chart was too high by what the holding cost.
- **Old dividends stay with the shares that earned them** — after selling a stock and buying it again, its
  earlier dividends moved to the new holding, which could show a large return on its first day. Each
  dividend now stays with the holding you had when it was paid. Holdings already affected are put right
  when Vestly opens.
- **Closing a stock you bought again adds the sale to Cash** — if you had once added the stock by hand and
  closed it, a later sale of shares bought through XTB never reached Cash, which stayed too low by the
  whole amount. Only what paid for the shares you're selling counts now. For a sale already recorded,
  reopen the position and close it again.
- **Filtering Activity by an instrument shows everything about it** — the filter left out its dividends,
  taxes and fees, so "Dividends earned" said 0 PLN. They now stay in the list and in the cards above it.
- **Contribution Limits show the current numbers** — after an import, reopening Settings on that page still
  showed the old amounts paid in. It now reads them each time Settings opens. Changing a limit also no
  longer undoes one you changed in another tab.
- **IKE and IKZE limits change with the year** — if Vestly stayed open over New Year, Contribution Limits
  could show the new year's dates with last year's limit, and an account's AI insight could use that limit.
- **Purchase History adds up** — its Total row now adds up the purchases listed. After selling some, it showed
  the units left next to the cost of everything bought. Purchases before a stock split are counted in
  today's shares.
- **Two dividends on one day share that day's tax** — in Dividend History each showed all of it, so the
  rows added up to less than the total below them. The tax is now split by the size of each dividend.
- **No warning about cash at exactly zero** — the Cash panel could show "−0,00 PLN" in red and say deposits
  were missing, when the amounts simply added up to nothing.
- **Small crypto amounts are no longer rounded so roughly** — Portfolio and Activity showed 0,0015 as 0,002.
  Both now show up to four decimal places, like the account page and the holding's panel.
- **Long quantities stay on one line** — in Portfolio, Activity and the account page, the bigger a quantity
  is, the fewer decimals it shows, and millions are written like 1,23M. Hover over it for the exact number.
- **Closing a position on a day before a stock split** — the sale was saved with today's share count, so its
  profit came out wrong. It's now saved with the shares you had on that day. To correct one you've already
  recorded, reopen the position and close it again.
- **No false jump where a stock's prices start** — when price history starts later than your purchase, the
  estimated part of the chart now leads to the first known price for stocks and ETFs too, not just crypto.
- **Closing one of two holdings with the same name** — when they had no ticker, the chart counted the sale
  against both, so the one you still have went missing. It now counts only against the one you closed.
- **Changing a ticker on the account page gets the new price** — an edit from the table's menu kept the old
  stock's price until the next refresh. It now asks for the new one right away, like the holding's panel.
- **The account page says when prices couldn't be updated** — refreshing them there stopped without a word,
  so old prices looked new. It now shows the same message as Settings, with Retry, or says which price
  providers are off. The same goes for a price that's asked for after an edit in the table.

## [0.0.9] — 2026-12-24

Free prices from Yahoo, a readable dark mode, and more you can do from the keyboard. Yahoo Finance
answers again and is now the main source for stock prices, charts and splits, so most stocks get
their prices without an EODHD key. Dark mode has readable text and clear layers. Dialogs, filter
chips, holding rows and allocation targets work with the keyboard and screen readers, and Vestly
loads less when it starts.

### Added

- **See how much is left to assign** — allocation targets can add up to less than 100%, and nothing
  said so. Settings → Portfolio now shows, for example, "10% not assigned" next to Allocation Groups
  while something is missing, and keeps it up to date as you change a target (#224).

### Changed

- **Yahoo Finance is now the main source for stock prices** — EODHD's free plan allows 20
  requests a day and one year of history, so it ran out quickly. Prices, chart history and stock
  splits now come from Yahoo Finance first, which is free and has no daily limit, converted to PLN
  at Yahoo's own exchange rate. EODHD is only asked for stocks Yahoo can't price, or for all of
  them when Yahoo is switched off. Overview and the holding panel's Refresh Price now work with
  Yahoo alone, and the Market data descriptions in Settings say what each source is used for
  (#212).

### Fixed

- **Empty screens no longer keep the processor busy** — the animated logo on empty screens redrew
  itself on every frame, about 60 times a second, even when nothing moved: roughly 5% of one
  processor core for as long as it was in view. It now draws once, then only while it follows the
  mouse and settles back, and again when the theme changes. Opening or closing Settings also no
  longer redraws the page behind it (#201).
- **Vestly starts faster** — opening the app loaded about 2.2 MB of code, including the crypto icon
  list and the import window, which most visits never use. They now load the first time a crypto
  holding is shown or the import window opens, so start-up loads about 1.6 MB. The animated Add
  button in the sidebar also stopped redrawing itself 60 times a second; it spins as before (#205).
- **Dialogs work with the keyboard and screen readers** — most dialogs (the import window, every
  "Are you sure?" dialog, Close position, the account and holding forms) and the holding panel
  weren't announced as dialogs, and keyboard focus stayed on the page behind them, so Tab walked
  through the dimmed page. They are now announced by their title, take focus when they open, keep
  Tab inside, and give focus back to what opened them when they close, including a dialog opened
  from another or from a menu. The account page's ⋯ menu now also closes with Escape and keeps Tab
  inside it, like the other menus. Screen readers now also read the short messages at the bottom
  right, such as "Transaction deleted" (#207).
- **Yahoo Finance answers again** — Yahoo refused every request from Vestly with "Too Many
  Requests", so with EODHD off charts had no price history and US stocks had no news for AI
  insights. Vestly now connects to Yahoo the way Chrome does, and Yahoo answers (#211).
- **Share classes like BRK.B get prices** — a ticker with a dot, such as BRK.B or BT.A, got no
  price, chart or splits, because Yahoo Finance and EODHD write share classes with a dash (BRK-B).
  Vestly now asks both with a dash, and charts saved before still count as the same stock (#213,
  #214).
- **Filter chips work with the keyboard** — the active filter chips on Activity and Portfolio
  (such as "Account · Demo Broker") could only be used with a mouse. Tab now reaches each chip's
  edit and remove actions, Enter and Space use them, and screen readers name them, for example
  "Remove Account filter". After a chip is removed, focus moves to the Filter button. They look
  and work the same with a mouse (#57).
- **Holdings on an account's page open with the keyboard** — a holding's row, or the Cash row,
  could only be opened with a mouse. Tab now reaches each row, Enter and Space open its panel, and
  closing the panel returns focus to the row (#218).
- **The AI insight on an account's page matches the page** — when prices changed while Claude was
  writing, the insight about the old total stayed on the page. Vestly now asks again for the new
  numbers and keeps the card loading until that answer arrives. A move of less than 1% of the total
  no longer asks Claude again; before, 1 PLN was enough (#222).
- **Allocation targets can be changed with the keyboard** — in Settings → Portfolio the targets
  could only be dragged or clicked. Tab now reaches each one and shows an outline around it, the up
  and down arrows change it by 1%, and Enter lets you type a number. Screen readers hear the
  group's name, its target and how high it can go (#219).
- **Dark mode is easier to read** — grey text such as labels, dates and table headers was close to
  invisible on cards, and rows, panels and hover highlights had the same colour as the card under
  them. The greys are now light enough to read, each layer is a step lighter than the one below, and
  outlined buttons and the selected Settings page stand out. Losses are a slightly lighter red, and
  the purple notes in Settings are dark like the rest. The page now also dims behind Settings,
  dialogs and the holding panel, borders are quieter, and the colour at the top of the account
  dialog fades out smoothly. Light mode looks the same (#198).

## [0.0.8] — 2026-12-18

Lighter on EODHD, steadier imports. Each stock's price and chart are asked for once, a refresh
that failed or covered only some holdings no longer stops prices updating, and the chart follows a
holding's new ticker. XTB imports show trades already imported, keep a foreign unit price in its
own currency and always show the account they import into. After updating, press Rebuild once in
Settings → Market Data so saved chart prices are loaded again with what this release keeps.

### Fixed

- **The chart follows a holding's new ticker** — after you changed a holding's ticker or exchange,
  the chart kept the old stock's prices and splits, and from the next day added the new stock's
  prices after them, so the line could jump. Moving the purchase date earlier left the added days
  without prices. It lasted up to a week, or until Rebuild in Settings. The chart now loads that
  holding's prices again as soon as you save, and shows none rather than the old stock's when they
  can't be loaded. The same goes for a crypto holding changed to another coin (#188).
- **EODHD is asked for each price once** — one stock whose prices had stopped (a delisted one, say)
  made Vestly ask for the other stocks' chart prices again every time you opened Overview or an
  account. A stock's chart prices are now asked for once a day, or again after an hour when the
  request was refused or failed. A stock held in several accounts is asked for once, for its price,
  chart, splits and dividends, and its upcoming dividend is listed once, for all its shares.
  Changing a holding's ticker or currency asks for that holding's price only. This makes EODHD's
  free plan (20 requests a day) last longer (#183).
- **Prices keep updating after a refresh that failed or covered only some holdings** — Vestly kept
  one "last updated" time for the whole portfolio. When EODHD refused every price (its daily limit
  was used up, say), or you refreshed one holding or one account, everything counted as up to date
  and Overview didn't ask for the other prices for 23 hours. Each holding now has its own time, and
  Overview asks only for prices that are missing or old. One that couldn't be fetched is tried again
  after an hour, or the next day if there's no price for it. Upcoming dividends that couldn't be
  fetched are no longer saved as "none" for a day (#184).
- **The import window always shows the account it imports into** — the account list could be blank
  while Continue still worked, so an import could go into an account you couldn't see. It happened
  when you opened the window from an account whose type doesn't fit the file (an XTB file for an
  IKZE account, say), and when you went back and swapped in a different kind of file. The account
  you came from is now always listed and chosen, and after a swap the first account that fits the
  new file is. An account you pick yourself is also kept when you go back (#173).
- **Importing an XTB order confirmation again shows which trades you already have** — the preview
  said "2 of 2 trades to import", then "No changes were made". Trades already imported are now
  greyed, marked "Imported" and left out of the count, and Import is off when nothing is new. If
  they were imported into another account, the preview names it. A file with both new and already
  imported trades no longer counts both on the last screen (#176).
- **ETF is written "ETF" in every import** — the category picker in XTB's create-holdings step
  and the eMakler preview's category for a holding already held wrote it "Etf". Every screen now
  takes its category names from one shared list (#175).
- **XTB order confirmations show a foreign unit price in its own currency** — the preview showed
  each trade's unit price in the trade's currency but labelled it PLN and rounded it, so 2 shares
  at 10,25 USD read "2 @ 10 PLN". It now reads "2 @ 10,25 USD", with two decimals as on the
  statement. The amount saved was always right (#174).
- **Settings → Portfolio shows targets changed in another tab** — with the page open in two tabs,
  a target saved in one kept showing its old number in the other, and dragging it started from
  that old number. The page now always shows the saved targets. Screen readers also name the
  field for typing a target ("Bonds target (%)") and hear which alert threshold is chosen (#167).
- **Screen readers name the tick boxes in XTB imports** — in the order-confirmation preview and
  the step that creates missing holdings, each tick box now says which trade or stock it's for
  ("Import KRU, order …", "Create holding: …"), the two "select all" boxes say which table they
  tick, and the ticker field says which instrument it's for. Before, each was read out only as
  "checkbox" (#164).

## [0.0.7] — 2026-12-13

Safer and lighter. A Content-Security-Policy stops the page from running or reaching anything
but Vestly itself, NBP and Google Fonts, packages with known security advisories are updated and
CI now checks for new ones, and price history takes about 4.7× less of the browser's storage. XTB
order confirmations fill in buy/sell again.

### Fixed

- **Price history takes up much less of the browser's storage** — Vestly keeps everything in the
  browser, which allows about 5 MB per site, and the daily price history for the chart used most
  of it. It's now stored about 4.7× smaller, with every day and every price kept (to 4 decimals):
  a portfolio of 20 holdings bought 8 years ago goes from about 3.2 MB to 1.5 MB in total. The
  chart downloads its price history once more after the update, and the old copy is removed. If
  the price history ever doesn't fit, the browser console now says so instead of staying silent
  (#150).
- **XTB order confirmations fill in buy/sell again** — XTB draws "Kupno"/"Sprzedaż" as a small
  coloured picture, and Vestly reads buy or sell from its colour. In the browser, pdf.js hands
  that picture over in a format the importer didn't read, so every trade came in with no
  direction and had to be set by hand. The importer now reads that format too (#156).

### Security

- **A Content-Security-Policy limits what the page can run and reach** — the dev server and
  `vite preview` now tell the browser to run only Vestly's own scripts and to connect only to
  Vestly itself and NBP (every other API already goes through Vestly's own proxies), plus Google
  Fonts for the font. If a bad script ever got in, for example through a compromised package, it
  couldn't send your API keys anywhere else. The Add button's gradient border rules now come from a
  stylesheet, since the policy blocks styles added by script (#141).
- **Packages with known security advisories are updated** — `npm audit` found 16 advisories (1
  critical, 5 high, 10 moderate), mostly in dev tools such as Vite, Vitest and typescript-eslint,
  plus React Router. All are fixed by minor and patch updates, and `package.json` now asks for at
  least the fixed versions. CI now runs `npm audit` and fails on any high or critical advisory,
  dev tools included, since Vestly runs on the Vite dev server. Dependabot checks npm packages
  and GitHub Actions weekly, with minor and patch updates grouped into one PR (#142).

## [0.0.6] — 2026-12-10

Stock splits, price history and AI insights you can trust. A split no longer halves the chart or
breaks average cost, realized gains, the holdings check or an eMakler import, and price history
comes from one provider at a time instead of mixing two kinds of price. IKE/IKZE contributions
count what you paid in. AI insights use Claude Haiku 5.5, wait for Overview's numbers, get Polish
news again without claiming it moved a price, and show that they're being generated. A missing
exchange rate is no longer made up, and the chart says when Yahoo Finance refuses requests.

### Changed

- **The AI insight shows that it's being generated** — Claude takes a few seconds to answer, and
  the account page's grey bars didn't move, so they looked like an empty card; in dark mode they
  couldn't be seen at all. Overview showed a small spinner instead. Both cards now show the same
  grey bars with a soft light band sweeping across them, and a new insight generated over an
  older one shows a "Generating a new insight…" line above the old text, faded. With reduce
  motion turned on, nothing moves (#113).
- **AI insights use Claude Haiku 5.5** — the Overview and account insights now ask Claude Haiku
  5.5 instead of Haiku 4.5, at about a tenth of the cost per request. The model thinks briefly
  before it answers, so its reply is read after that thinking instead of being taken as an empty
  answer, and if Anthropic declines to write an insight the card says so. Amounts the new model
  wraps in braces, like {2 000 PLN}, show as plain text (#111).

### Fixed

- **The AI insight waits for Overview's numbers before asking Claude** — it used to ask as soon
  as the total was known, before the chart had finished loading price history, and ignored a
  change that arrived while Claude was writing. The insight could quote a different change than
  the page, and the next load asked again. It now waits until the chart and the price refresh
  are done, asks once with the final numbers, and asks again if they move while Claude writes.
  Each chart range keeps its own answer for the day, so switching back to a range asks nothing,
  and a move under 1% of the total no longer asks again (#136).
- **The AI insight no longer says news caused a price move** — Claude was asked to use the
  headlines to explain why holdings moved, though it isn't told when the news came out or when
  prices moved, and each holding's change is since purchase. It could write that a stock fell
  "after" an analyst's downgrade as if that were known. Headlines are now context only: Claude
  may mention them, but not as the reason for a move, and keeps their meaning as written (#132).
- **The AI insight gets news headlines for Polish stocks again** — Vestly read the list next to
  the "Najnowsze informacje" heading on a stock's Bankier.pl page, which turned out to be the
  heading's own "Więcej" link, so no Polish stock got any headlines. It now reads the company's
  own news page on Bankier, which dates each headline and is about 270 KB instead of 2.2 MB, and
  keeps the latest 3 from the last 7 days, the same rule as Yahoo's headlines. Labels like "PB"
  are left out, and a page without its list of articles gives no headlines, instead of whatever
  long links it has, like the site's menu (#131).
- **The chart says when Yahoo Finance refuses price history** — Yahoo answers every request
  from Vestly with "429 Too Many Requests", because it turns away anything that doesn't connect
  like a browser. With EODHD off, the chart said only "Couldn't load price history", and Try
  again couldn't help. It now says Yahoo Finance is refusing requests and that an EODHD key in
  Market data gets around it, with a button that opens Market data; the pill over a chart that
  leaves holdings out names Yahoo too. A refused request no longer waits 3 seconds and asks
  again (#126).
- **eMakler imports count stock splits in a new holding's cost** — the cost was worked out from
  the order history before the ticker was typed, and splits are looked up by ticker. A stock
  bought as 10 shares for 1,000 PLN before a 2-for-1 split was saved as 20 shares at 100 PLN with
  the portfolio file, or 10 at 100 PLN with the order history alone. The preview now looks the
  split up once the ticker is filled in, shows 20 shares at 50 PLN, and saves that. The orders are
  kept as eMakler recorded them (#128).
- **Stock splits no longer break average cost, realized gains or the holdings check** — buys
  and sales from before a split were counted in the old share count everywhere but the chart. An
  XTB import of 10 shares bought before a 2-for-1 split created a holding of 10 at twice the
  price instead of 20, the holdings check said XTB held 10 more, and selling all 20 showed a
  loss. Every position is now worked out in today's share count: average cost, realized gains,
  Closed positions, Close position, holding updates after an import, and the holdings check. A
  stock's splits come from its price history; for a stock without one (bought in an import, or
  closed) they are looked up once, from EODHD first and Yahoo second, and saved. The rows
  themselves are kept as the broker recorded them (#124).
- **Stock splits no longer halve the chart's value** — no import records a split, so a stock's
  past share count stayed in the old count after one: with Yahoo's prices the value before the
  split was too low, with EODHD's the value after it. Prices from both providers are now in
  today's share count, and buys and sales dated before a split are counted in it too. Each
  history stores its splits, and one that happens between two daily catch-ups fetches the history
  again in full. Yahoo sends the splits with the prices; EODHD needs one more request on a full
  fetch only, so a daily catch-up still costs one request (#123).
- **Price history no longer mixes two kinds of price** — with EODHD on, past prices on the charts
  were EODHD's dividend-adjusted ones, so each dividend counted twice in the change over a range:
  once in the price and again as cash received. Both providers now give the actual close. A
  holding's history now comes from one provider only: it's fetched again in full, instead of
  joined, when the daily catch-up comes from the other provider, when its provider is switched
  off, or when EODHD is switched on. Yahoo now reaches back to the purchase date, so a holding
  bought more than 5 years ago keeps its early history. Histories saved before this update are
  fetched again once (#119).
- **IKE/IKZE contributions count what you paid in** — Settings → Contributions (and the AI
  insight) now count this year's deposits into each IKE or IKZE account, including transfers in
  from another XTB account, instead of what was bought. Cash not yet invested now counts, and
  selling then buying again or reinvesting a dividend no longer adds to it; taking money out
  doesn't give any of the limit back. An account with no deposits recorded (added by hand, or
  from eMakler) still counts what was bought this year, and a note under the card names it (#118).
- **The AI insight knows how much of the IKE/IKZE limit is used** — on an IKE or IKZE account
  page, the insight was told nothing had been paid in this year, so it called the whole limit
  free. It now gets the same amount Settings → Contributions shows, across all accounts of that
  type, and an insight saved with the old figure is written again (#117).
- **EODHD requests can't be broken by the key or a ticker** — the API key and tickers in EODHD
  requests (live prices, exchange rates, price history, dividends and eMakler rates) are now
  encoded, so a character like `&`, `#`, `/`, `?` or a space can't break a request or change what
  it asks for. Normal tickers and keys give the same requests as before (#112).
- **A missing exchange rate no longer turns into a made-up one** — if NBP can't be reached while
  price history loads, a foreign holding's history is left out and the chart says so, instead of
  counting its prices as złoty at a rate of 1; nothing wrong is saved, so the next load or Try
  again fetches it. A day with no NBP rate in the two weeks before it is left out too. Upcoming
  dividends are converted from their own currency (EUR, GBP, pence, …) at that currency's rate,
  not all at the USD rate or a fixed 4.0, and one whose rate can't be fetched is left out. An
  eMakler buy whose rate can't be found shows the missing-rate warning, instead of quietly using
  today's rate (#109).

## [0.0.5] — 2026-12-05

Choose a holding's price currency, and a round of fixes for data that went missing or came out
wrong. Add and Edit Holding now have a Price currency field that says where the currency came
from, and a currency you pick stays. Restoring a backup replaces everything, a price refresh no
longer undoes edits made while it runs, and renaming an account keeps you on its page. eMakler
imports cost the average of your buys and import again after an account is deleted, two lots of
the same stock aren't counted twice, and a large profile photo no longer crashes the app.

### Added

- **Choose a holding's price currency** — Add and Edit Holding have a "Price currency" field next to
  the exchange: USD, EUR, GBP, GBX (pence) or PLN. A badge says where the currency comes from:
  Default (the exchange's market, e.g. USD for London), XTB or eMakler (from your statement or
  file), Yahoo (from price data), Auto (found before Vestly recorded where from) or You. A
  currency you pick wins: later statements and price data still note what they found, but don't
  change it, and the menu offers it back ("Use GBX (pence) from XTB"). Prices and the chart follow
  the change straight away, without a reload; switching between GBP and pence needs no request.
  Holdings you never set a currency for are valued as before, and backups keep the new fields.

### Changed

- **Holding form layout** — the fields sit two to a row (Name and Ticker, Category and Quantity,
  Exchange and Price currency, Avg. Cost and Current Price, then the purchase date), and
  exchanges read "Exchange (City)", e.g. "LSE (London)".

### Fixed

- **A large profile photo no longer crashes the app** — the photo in Settings → Account is now
  cropped to a square and saved as a small 192 × 192 JPEG (about 10–30 KB) instead of the file as
  picked, which could fill the browser's storage. A file that isn't an image leaves your photo as
  it was and says so under it. If storage is full anyway, a failed settings save shows the red
  "Browser storage is full" banner instead of the crash screen. A photo saved by an older version
  that isn't an image (it showed as a broken picture) is removed when the app starts.
- **Restoring a backup replaces everything** — Restore Backup used to overwrite only the parts the
  file contained, so a backup without transactions kept your current ones next to the restored
  accounts, and cached prices, price history, AI insights, dividends and news from before stayed.
  Now anything the backup lacks is restored as empty and every cache is cleared, so you see only
  what the backup holds. Settings the file doesn't include are kept, as before.
- **A price refresh no longer undoes changes made while it runs** — a refresh (on opening
  Overview, Update in Market Data, or a holding's or account's refresh) used to save the accounts
  as they were when it started, so a holding added, edited or deleted, or an account edited, while
  prices were loading was lost. Now only the new prices are written, onto the accounts as they are
  when the prices arrive. A holding whose ticker, exchange, price currency or price you changed in
  the meantime keeps what you set.
- **Renaming an account keeps you on its page** — an account's page address comes from its name,
  so renaming it on its page used to leave you on the old address with "Account not found". Now the
  page moves to the new address. A name another account already has (ignoring case, spaces and
  punctuation, so "IKE PKO" and "ike-pko" count as the same) can't be used when adding or renaming
  an account. Letters like "ł", "ß" and "æ" now become "l", "ss" and "ae" in the address instead of
  being dropped ("Złote" → "zlote"), and accounts that already share a name, e.g. from a restored
  backup, each open their own page.
- **eMakler imports use the average of your buys as the cost** — a holding added from eMakler
  files used to get the price and date of its most recent buy only, so 10 shares at 100 USD and
  10 at 150 USD cost 150 USD each instead of 125. Now the cost is the average of the buys, each
  converted to PLN at its own day's NBP rate, the same way as for XTB and Revolut: a sale doesn't
  change it, a position sold out and bought again starts from the new buy, and the purchase date
  is the first buy of the shares you hold. Importing the same file again gives the same cost. In
  the preview, a holding bought more than once shows "avg 125,00 USD from 2 buys since …" when you
  point at its price. Numbers written with a space between thousands ("1 234,50") are read in
  full instead of as 1.
- **Clearer warning when Cash is below zero** — the Cash panel's warning now looks like its other
  note (a title row with the icon on the right, then the explanation) in warning colours, and
  says what to import: XTB's Cash Operations export, starting from your first deposit.
- **eMakler orders import again after their account is deleted** — eMakler kept its own list of
  orders already imported, shared by every account and kept when an account was deleted, so
  importing the same order history into another account skipped every order. Imported orders are
  now read from the transactions, so deleting an account (or holding) lets its orders come in
  again, and importing the same file twice still skips them the second time. The old list is
  removed on start, and so is the preview's "Reimport All" button, which was only there to get
  around it.
- **Two holdings of the same stock in one account aren't counted twice** — when an account had
  two open holdings with the same ticker (for example two lots added by hand at different prices)
  and that stock's trades were imported, the chart counted every trade towards each holding, so
  that part of the history showed twice its value, and "+X PLN (Y%) since …" was off with it. Now
  the trades are counted once and the units they say you held are split between the holdings in
  proportion to their quantities, each at its own purchase price; a holding gets no share before
  its purchase date. One holding per ticker, bonds and holdings without trades are valued as
  before. Adding a holding whose ticker the account already holds now says so under the ticker.

## [0.0.4] — 2026-11-30

One statement for all your Revolut crypto, and a change figure that shows only how prices moved.
Revolut's Crypto Account Statement imports every coin's trades, fees and transfers from one PDF,
and replaces the per-transaction import. "+X PLN (Y%) since …" now follows the chart's range and
leaves out money paid in or taken out, coins bought in a crypto account and holdings added without
cash leaving. Crypto before its price history is estimated and drawn lighter instead of jumping.
Dates agree everywhere, ALL draws a line as soon as 1M does, and import dialogs scroll instead of
growing past the screen.

### Added

- **Import Revolut's Crypto Account Statement** — one PDF from Revolut now imports the buys,
  sells, sends and receives of every coin for the period you chose, with each trade's fee as its
  own row and each transaction at its real time. Whether Revolut took a fee out of the amount or
  added it on top is worked out per coin from the statement's own totals, so coins and costs come
  out right either way, and rounding differences from the statement's fees are absorbed into its
  own rows: a coin you sold out closes on the day of its last sale, with that sale's result. The
  preview counts the transactions per coin, lets you change what received coins cost you
  (Revolut's value on the day is filled in), and lists any row it couldn't read. Staking rewards
  are left out for now. Afterwards, each coin is compared with what the statement says you held
  on its last day; where there is a real gap (coins held before the period, staking rewards, a
  row that couldn't be read), a 0 PLN adjustment, ticked and shown in Activity as "Adjustment",
  brings it in line without changing what you paid. New coins become crypto holdings, and coins
  sold out during the period are kept as closed positions. Importing the same or an overlapping
  period again adds nothing. Prices for The Graph (GRT) and Orchid (OXT) now come from CoinGecko.

### Changed

- **Import dialogs scroll instead of growing past the screen** — every import step is now at
  most 576 px tall (less on short screens). The title and the buttons stay in place and only
  the middle scrolls, with a soft fade where there is more to see.

### Removed

- **The per-transaction Revolut PDF import** — one statement per buy or sell and one transfer
  confirmation per send or receive, for BTC and ETH only. Use the Crypto Account Statement
  instead. Transactions it imported still show; their fees are no longer added to the trade's
  cost.
- **The time zone setting in Settings → General** — it was saved but nothing used it. Vestly
  always uses your device's time zone for dates. Settings and backups that still contain it load
  and restore as before.

### Fixed

- **A holding added without cash leaving isn't counted as a gain** — in an account with cash,
  "+X PLN (Y%) since …" only took out deposits and withdrawals, so a bond or stock you added by
  hand, or the holdings from an eMakler file, showed their whole value as profit on the day they
  appeared. Now a buy or sale that didn't go through the account's cash (a bond's purchase, eMakler
  trades, a closed bond's payout) counts as money put in or taken out, and a holding with no
  transactions behind it counts as money put in on its purchase date, at its purchase price. A
  holding whose transactions were imported is counted once, by those transactions. Price moves
  still show as before, and so do deposits, withdrawals, transfers and crypto accounts.
- **Buying coins in a crypto account isn't counted as a gain** — "+X PLN (Y%) since …" took
  out deposits and withdrawals, but a crypto account has no cash, so money spent on coins was
  never counted as money put in, and every coin bought in the range showed as profit. Now, in an
  account without cash, what you paid for a buy (its fee included) counts as money in and what a
  sale brought (less its fee) as money out, so the change shows only how prices moved, and the
  fees. Accounts with cash work as before, and coins sent or received, and the 0 PLN adjustments
  from a Revolut statement, still count as gains or losses.
- **No fake jump where crypto prices start** — CoinGecko's price history only goes back a year,
  so on 1Y and ALL the first days of the chart often had no price for a coin you held. Those days
  used to be drawn as your portfolio without that coin, a jump that never happened, and "+X PLN
  (Y%) since …" was measured from there. Now the coin's value before its first price is estimated
  as a straight line from what you paid to that first price, so the chart keeps your whole history
  with no jump. Estimated stretches of the line are drawn in a lighter colour, the tooltip shows
  "≈" and when price data starts, and when the change starts on an estimated day it reads
  "≈ +X PLN (Y%) since … · estimated start". Stocks and ETFs whose price history is missing or
  starts later than your purchase are shown the same way. Bonds and holdings without a ticker are
  valued as before and aren't marked, and accounts whose holdings all have price data look as
  before.
- **A transaction shows the same day everywhere** — a transaction close to midnight now shows
  on the same day on every screen: the day it is counted on, which for XTB is the day in XTB's
  file. Before, the screen-reader label of Activity's delete button, the XTB confirmation
  import, the Revolut BTC import and the date range on the XTB and Revolut import screens could
  show the day before or after. West of UTC, you can now close a position, or mark it as sold
  during an import, when its last purchase late in the evening is counted on the next day. Before,
  every date was rejected until midnight.
- **Deposits and withdrawals don't count as gains or losses** — on Overview and the account
  page, "+X PLN (Y%) since …" now leaves out money paid in or taken out over the range, so a
  10,000 PLN deposit with no price move shows no change instead of +10,000 PLN. On Overview a
  transfer between two of your accounts cancels out; on an account page it counts as money moved
  in or out of that account. The percentage is the change divided by the value at the start plus
  what was paid in (less what was taken out). The chart itself still shows your total value.
- **The change under the value matches the chart's range** — on Overview and the account page,
  "+X PLN (Y%) since …" is now the change over the selected range, from where the chart's line
  starts to today, and its date is that first day. Before, Overview compared with the oldest
  snapshot it could find, so right after importing history it said "since" today or "since
  inception". The account page now follows the range picker too: it used to show the gain on
  the holdings you still hold since their oldest purchase, whatever the range. That gain is
  still in the Total return figure on the account page. Deposits and withdrawals are left out
  of the change (see above).
- **Dates around midnight agree everywhere** — for an hour or two around midnight (in Poland,
  just after midnight; west of UTC, in the evening), some places used the next or previous day:
  a holding imported from eMakler without a matching order could get a different purchase date
  than today's snapshot and the chart, and the backup file name could be off by a day. "Today"
  is now your device's local date everywhere.
- **The ALL range draws a line as soon as the shorter ranges do** — early in a portfolio's
  history, ALL said "Not enough history yet" while 1M and 1Y already drew a line, on Overview and
  on the account page. ALL only plotted the 1st of each month, and the 1st of the month the
  history started in came before the first transaction. Now ALL always starts on the first day
  with data and ends today, with the 1st of each month in between, so long histories still look
  as clean as before.

## [0.0.3] — 2026-11-24

Imports that work as downloaded, and switches that mean what they say. XTB's original .xlsx
statement imports without editing, and its holdings are checked against XTB's own list, free
shares included. The Cash row explains its balance. A provider that's switched off is never
contacted, so nothing reaches Anthropic while AI is off. London, German and Dutch listings are
priced in their own currency and market, for XTB and eMakler imports alike. Primary buttons are
readable in the dark theme, icon-only controls and the sidebar are named for screen readers, and
the history chart no longer mixes up instruments with similar names.

### Added

- **An XTB .xlsx import checks your holdings against XTB's Open Positions** — the statement's
  Open Positions sheet says what XTB held for you on the day the report was made, and Vestly
  ignored it. Now, after the other review steps, each stock and ETF is compared with what Vestly
  holds in the account after the import, per instrument (so lots XTB merged into one never show
  as a difference). When something differs, a last step lists it, one card per holding, with
  both quantities and the change Apply makes:
  - **Free shares or a spin-off** (held at XTB with an open price of about 0, and no purchase):
    "Add at cost 0", checked by default. It records the shares as received at 0 PLN and creates
    the holding.
  - **XTB holds more than Vestly** (a purchase the file doesn't have): "Add N shares at XTB's open
    price", off by default. It records a purchase for each missing lot at its open price and open
    date, converted to PLN with NBP's rate from the business day before. It needs NBP: while NBP
    is off in Settings › Market Data, the box is disabled and NBP is never contacted.
  - **XTB shows none held**: "Close position", off by default. It opens the Close position
    dialog, starting on the statement's day.
  - **Vestly holds more than XTB**: shown, with nothing to apply.

  Rows added this way don't change the Cash row. In Activity they carry a small info badge on the
  instrument's icon; hovering or focusing it says where they came from ("Added from XTB's Open
  Positions: 2 @ 2,4 USD"). When everything matches there is no extra step:
  the success message says "All 5 holdings match XTB's statement of 20 Nov 2026". Either way,
  the holdings that match take the statement's current price (as their last known price) and
  its category, stock or ETF.
- **XTB's original .xlsx statement imports as it is** — XTB exports one Excel file with Closed
  Positions, Cash Operations and Open Positions sheets. Vestly read only the first sheet, so the
  file showed as an unknown CSV and you had to copy Cash Operations into its own CSV by hand.
  Now the Cash Operations sheet is found by its name and header row, wherever it is in the file,
  and read cell by cell: times are read as UTC to the millisecond, amounts as numbers and ids as
  text. The import shows the statement's period ("1 Jan 2006 – 20 Nov 2026"); the row below it,
  the span of the transactions themselves, is now called "Transactions" instead of "Date range".
  The rows are still checked against the file's Total row. The account number in the file is never read,
  stored or shown. SheetJS's "Bad uncompressed size" messages about XTB's zip no longer appear
  in the console; the file was always read correctly.
  - **A statement in another currency is refused.** Vestly keeps amounts in PLN, so when the
    file says its account is in another currency (Open Positions' summary, or a name starting
    with "USD_" and the like), the import stops with "This is a USD statement. Vestly imports
    PLN accounts only, so nothing was imported." When the file doesn't say, it imports as before.
  - **A Cash Operations CSV saved by hand still imports**, now also when the spreadsheet app saved
    it with `;` between fields, decimal commas, spaces between thousands, a byte-order mark,
    windows-1250 encoding, or times without seconds.
  - Other Excel files are read as before.

- **The Cash panel explains the balance** — clicking an account's Cash row used to open the same
  panel as a stock, with a quantity of 1, a price, "Not yet refreshed" and empty returns. It now
  shows the available cash with the account's name above it, a short table of how it adds up
  (deposits, withdrawals, buys, sales, income, taxes and fees, each with a count and a total),
  and the ten latest changes, with a link to the account's transactions in Activity. Trades
  that didn't come out of the account's cash, such as eMakler imports, are counted and explained
  in a note. A balance below zero comes with a hint that deposits may be missing, and an account
  with no cash transactions yet points to Activity. Activity can now open filtered to one account.

### Removed

- **The "XTB Portfolio" holdings CSV format** — it expected the columns Symbol, Quantity, Open
  Price, Current Price and Open Date, which XTB's export doesn't have, so no real file ever
  matched it. What XTB holds is now read from the .xlsx statement's Open Positions sheet (see
  Added). A CSV with those columns still imports as an unknown CSV, with its columns mapped by hand.

### Fixed

- **London, German and Dutch listings are priced in the right currency and market** — Vestly
  took a holding's currency from its market alone, and every market but Warsaw and XETRA meant
  USD. A London share quoted in pounds was converted at the USD rate (off by about a quarter),
  and one quoted in pence was off by about 100×. XTB's ".DE" and ".NL" suffixes were stored as
  they were, so those holdings' history was looked up on the US market and their prices were
  converted at the USD rate too. Now:
  - Each holding can know its own price currency (GBX for pence). An XTB .xlsx import takes it
    from Open Positions (Value ÷ (Volume × Current price), matched with NBP's table for the
    report date). Otherwise it comes from the price data (Yahoo reports it). If neither says,
    the market's usual currency is used, as before. A statement's currency is never overridden
    by price data.
  - Price refresh and price history convert from that currency: pence at the GBP rate ÷ 100,
    pounds and euros at their own rates. With a rate's provider off, nothing falls back to
    another currency's rate, and no provider that's off is contacted.
  - XTB imports translate ".DE" to XETRA, and ".NL" to Euronext Amsterdam, a new market
    (`.AS` on Yahoo and EODHD, EUR by default). An XTB suffix Vestly doesn't know is kept as it
    is, and the import preview warns about it once.
  - eMakler imports translate "DEU-XETRA" to XETRA (it was kept as it was, so those holdings
    were looked up on the US market and converted at the USD rate). A market eMakler writes that
    Vestly doesn't know is kept, and the preview warns about it once. Holdings an eMakler
    portfolio file adds or updates take its price currency (the first "Waluta" column), which
    replaces what price data reported. The order history's currency column is found by its name
    ("Walute"), not only by its position.
  - **Migration:** on start, holdings (open and closed), transactions and instrument aliases
    stored with the exchange `DE` (XTB) or `DEU-XETRA` (eMakler) are rewritten to `XETRA`, and
    so are eMakler's stored order keys, so the same order file is still recognised as already
    imported. The cached price history of those holdings is dropped so it's fetched again, and
    cached prices are refreshed once. Backups made before this change still restore, and are
    migrated the same way, with or without a version.
  - Price history converted from another currency than the holding's is fetched again in full,
    so old points converted at the wrong rate aren't mixed with new ones.

- **The account card's empty chart fits the card** — when an account's chart had nothing to draw
  yet ("No chart data yet" or "Not enough history yet"), the Vestly logo covered the range picker
  and the title and text fell below the card, cut off. In the account card the message now takes
  the chart's and range picker's place, centred and without the logo, like "No price history".
  When only the selected range is empty (ALL early in the month), the message sits in the chart's
  place and the range picker stays, so you can switch back. Overview's empty state is unchanged.

- **Icon-only buttons have names** — buttons that show only an icon were read out by screen
  readers as just "button": the holding panel's close button (Cash included), dialog and toast
  close buttons, the account page's menu and price refresh, each holding's row menu, the
  Portfolio allocation switch between amounts and percentages, the photo buttons in Settings ›
  Account, and the provider settings and API key buttons in Settings › Market Data and AI
  Providers (the Anthropic switch had no name either). Each now has a short name, like "Close",
  "Dismiss", "Refresh prices" or "Show EODHD API key", and the per-row buttons name their row,
  like "Actions for Demo Equity Fund" or "Delete Buy, Demo Equity Fund, 2 Jan 2026". Their icons
  are hidden from assistive technology. An icon-only button without a name now fails the type
  check. Nothing looks different.

- **Provider switches are respected; nothing goes to Anthropic while AI is off** — the on/off
  switches in Settings › Market Data and AI Providers were saved but mostly ignored, so with AI
  off and a Claude key saved, Overview and the account pages still sent a summary of the
  portfolio to Anthropic, and EODHD, Yahoo Finance, CoinGecko and NBP were called whatever their
  switch said. Now a provider that's off is never contacted, key or not — prices, price history,
  dividends, news for AI insights and eMakler imports included — and switching one back on works
  without a reload.
  - **AI insights stay off until you switch Anthropic on, even if a key is saved.** On Overview
    the insight card is hidden while AI is off or has no key. On an account page the card says
    AI is off (and that nothing is sent), asks for a key when one is missing, shows a skeleton
    while it loads, and explains an error in plain words with a way to try again.
  - **New defaults:** a new install starts with Yahoo Finance, NBP and CoinGecko (free tier, no
    key needed) on, and Anthropic and EODHD off. Saved switches keep their values; only missing
    ones take these defaults. Installs that saved every switch off keep them off: switch the
    providers you want on in Settings › Market Data. The charts say which switch is off.
  - **History charts** leave out holdings without price history instead of drawing a straight
    line from purchase to today; the value above the chart still counts them. A note under the
    chart names what's left out and which provider is off, or says their price history couldn't
    be loaded when the provider is on. When nothing has history because providers are off, the
    chart is replaced by a message with a link to Market data; when it all failed to load, by a
    message with a Try again button that fetches it again without a reload.
  - **Holding panel:** when the holding's price provider is off, it says the price isn't
    updated automatically and hides Refresh Price.
  - Market Data now says what each provider is used for, CoinGecko can be switched on without a
    key, and eMakler imports warn before they start when NBP and EODHD are both off.

- **Primary buttons are readable in the dark theme** — their label was always white, so on the
  near-white dark-theme button it couldn't be read (Save, Add Account, Continue and the other main
  actions). The label now follows the theme. In dark mode the hover darkens the button and the
  glossy edge is a dark tint, so both still show. A disabled button's label is faded once instead
  of twice, so it stays readable in both themes.

- **The history chart no longer counts another instrument's shares when names overlap** — for a
  holding with no ticker, the chart matched transactions by part of the name, so a holding
  "Apple" also counted buys of "Apple Hospitality REIT", and the reverse. Names now have to match
  in full; case and extra spaces still don't matter.

- **Screen readers name the sidebar links and the Settings button** — the Overview, Portfolio
  and Activity links and the Settings button held only an icon, so they were announced as an
  unnamed "link" or "button". Each now carries its name and its keyboard shortcut, and the link
  for the page you're on is announced as the current page. The hover label looks the same.

## [0.0.2] — 2026-11-21

Recording sales, and safer data. You can mark a holding as sold, XTB imports now bring in sales
and fees, and imported trades update or close the holdings they belong to. No import deletes a
holding missing from a file any more. Average cost and realized return account for sales and
fees, per account. Backups are checked before they are restored, failed saves and unreadable data
are reported instead of passing silently, and keyboard focus stays in the open dialog or pop-up.

### Added

- **Close position: record that you sold a holding** — "Close position" sits next to Edit and
  Delete, in the holdings table menu and the holding panel. Enter the date, the sale amount and
  an optional fee, and Vestly records one sale, keeps the holding's buys and dividends, and
  moves it to a new Closed positions list under the holdings table on the account page. Before
  you confirm, it shows the proceeds, the realized profit and what happens to Cash. Proceeds go
  to the account's Cash only when the purchases came out of it (XTB trades you imported): sell
  10 shares bought for 1,000 PLN for 1,600 PLN with a 10 PLN fee, and Cash rises by 1,590 PLN
  while Realized return on Overview rises by 590 PLN. Bonds, eMakler and crypto holdings and
  holdings you entered by hand leave Cash unchanged. A closed holding drops out of totals,
  allocation, price refresh, imports and the Portfolio page, but the chart still shows it up to
  the day you sold it. Open one from Closed positions to see its sale and transactions, or
  Reopen it if you closed it by mistake. Delete is still there, for holdings that should never
  have existed. For a bond, enter the amount PKO paid out: it already has the early-redemption
  fee (and any tax) taken out, so the fee you add is recorded but not taken off again. Each bond
  lot closes on its own, at its own cost, even when you hold several lots of one series. And an
  XTB import no longer offers to create a holding for an instrument you have sold: a closed or
  sold-out one isn't proposed, and a partly sold one is proposed at the units you still hold and
  their average cost.

### Changed

- **Faster repeat visits after an update** — React, Recharts, framer-motion and the web3icons
  metadata now ship as separate vendor chunks, so an app update no longer re-downloads them.
  Main bundle 1.90 MB → 761 KB (589 → 238 KB gzip).

### Fixed

- **XTB Cash Operations imports sales, fees and every buy** — the import skipped every sale with
  an "Unknown transaction type" warning, so Cash was short by the proceeds of each sale, sold
  shares still counted in the chart's history, and Realized return never saw them. Sales now
  import with their quantity, ticker and proceeds, and the holding-changes step after the import
  offers to close a holding sold in full, or lower the quantity of one sold in part. Buys whose
  comment names the ticker (`OPEN BUY ACME.US 2 @ 10.00`) or is one fill of a larger order
  (`0.5/2.5`) import too, instead of being skipped with "Could not parse buy comment". Commission,
  SEC fee and Tax IFTT rows import as fees, so they come out of Cash and show in Activity.
  Transfers between XTB accounts import as a deposit or withdrawal, and older spellings of the
  row types are read too. CFD rows are skipped with a warning saying so. Rows now keep their time
  of day (as UTC, as XTB labels it), so a sale and a rebuy on the same day run in the right
  order: sell 10 shares bought for 1,000 PLN, then buy 10 back for 2,000 PLN the same day, and
  the holding costs 200 PLN a share, not 150. Rows you imported before keep their date only.
  The preview warns when the rows don't add up to the file's Total row, so a row the import
  can't read never goes missing silently. A sale you already recorded with Close position is
  shown as a likely duplicate and not imported again. A trade that also came in from a daily
  confirmation is counted once, in either order of import, even when the export splits it into
  fills (`0.5/2.5` and `2/2.5`) or lists its commission as a separate row: the fills and the
  commission are skipped together. Two transfer rows that move money between parts of the same
  XTB account, in and out at the same time, are skipped instead of counting as a deposit and a
  withdrawal. Activity shows each transaction on the day it is counted
  on, in any time zone: a date-only row no longer shows the day before in time zones behind UTC.

- **The last holding's ⋯ menu is no longer cut off** — on an account page, the menu of the
  bottom row in the holdings table opened inside the table's rounded border, which hid Edit,
  Close position and Delete for that holding. The menu now opens on top of the page, below the
  ⋯ button, or above it when there isn't room below, and stays next to the button as the page
  scrolls. Escape closes it and puts focus back on the ⋯ button.

- **The Cash row can't be edited or deleted** — an account's Cash row is calculated from its
  transactions, but the holdings table and the holding panel still offered Edit and Delete. Both
  changed the account total until the next reload, and the day's snapshot was saved with the
  wrong value in between. The row no longer has a menu, and its panel says where the number
  comes from instead.

- **Imported trades now update or close their holdings** — after an XTB import (Cash
  Operations or daily confirmations) a later buy or sale of something you already held was
  recorded in Activity, but the holding kept its old quantity. Now the import shows what the
  trades change before anything is saved: "10 → 15 shares", or "Sold out → close" with the
  sale's date and proceeds. Confirm, and the quantity and average cost are updated, or the
  holding moves to Closed positions. A holding whose transactions don't add up to what you
  hold (for example, bought before your first import) is listed and left as it is. Revolut BTC
  and eMakler order history (uploaded without the portfolio file) use the same step. Selling or sending all your BTC now closes the holding instead of leaving
  the old quantity. After a partial sale the cost per BTC stays the same: buy 2 BTC for
  200,000 PLN and sell 1, and the holding keeps 100,000 PLN per BTC, not 200,000. A new BTC
  holding's cost now includes buy fees, as ETH's already did.
- **Imports no longer delete holdings missing from a file** — an eMakler order-history upload
  removed every holding it had no buy order for: upload one order for one stock and the others
  disappeared, and upload the same file twice and the whole account was emptied. A holding it
  did have orders for was overwritten with just those orders (10 units became 1 unit at 0 PLN).
  A PKO IKE
  (or other holdings CSV) import listed holdings missing from the file as "Remove", ticked by
  default, so a matured bond was deleted with its history instead of closed. Now no import
  deletes a holding. Order history alone keeps the holdings you have as they are and records
  their orders; it only adds holdings for instruments you don't have yet. A full
  holdings file (eMakler portfolio, PKO IKE) lists what it lacks under "Not in this file",
  each set to Keep, so importing as usual changes nothing. Pick Mark as sold to close one: the
  amount starts at its last known value and the date at today, and both can be changed. It
  then moves to Closed positions. Upload an eMakler portfolio with an order history that sells
  a holding the portfolio lacks, and that sale closes it on its own date, with its proceeds.
  If the sale covered only part of it, the rest is listed with what is left (for example 7 of
  10), and Mark as sold sells just those.
  A file that shares no holdings with the account shows a warning that it may be the wrong
  account, and lists nothing as missing.
- **The recovery screen's backup restores, without your API keys** — the file saved by
  Download backup on the "Something went wrong" and "couldn't be read" screens now restores
  through Settings → Data Management → Restore Backup, with the same checks as a normal backup.
  Before, Restore Backup answered "Not a Vestly backup — no recognised data". The file also
  leaves out your Anthropic, EODHD, CoinGecko and exchange-rate keys, as Export Backup always
  has, and leaves out settings it can't read, since they could hold one. If part of your data
  was already unreadable when the file was saved, Restore Backup names it and changes nothing,
  so you can fix that entry in the file and try again. Cached prices and AI summaries in the
  file are skipped; they refill on their own.
- **Realized return counted the wrong costs** — the figure on Overview (also part of Total
  return, and sent to the AI summary) is now worked out separately for each account. Before,
  the same ticker held in two accounts shared one average: buy 10 for 1,000 PLN and sell them
  for 1,500 PLN in one account, hold 10 bought for 3,000 PLN in another, and the sale showed
  a 500 PLN loss instead of a 500 PLN profit. Three more cases are fixed. Selling more units
  than your history records no longer counts the extra proceeds as profit: with 1 unit bought
  for 100 PLN and 10 sold for 1,000 PLN, only that 1 unit is counted. Crypto you sent away no
  longer stays in the average cost of what you buy afterwards. And Revolut fees now count: a
  buy's fee is part of what the coins cost, a sale's fee comes off what it brought in.
  Purchase prices proposed at the end of a Revolut ETH import include the buy fees too.
- **Deleting a holding asks first and keeps other holdings' transactions** — Delete in the
  holdings table now asks before removing anything, like the holding panel already did, and
  both say how many transactions go with it (e.g. "3 transactions (2 buys, 1 dividend)"). The
  Delete Account dialog now counts the account's transactions too. Only transactions that
  clearly belong to the holding are removed: with two holdings of the same ticker, deleting
  either one no longer takes the other's buys or dividends. Cash now updates as soon as a
  holding or transaction is deleted, or a delete is undone, instead of jumping on the next
  reload.
- **Restoring a damaged backup no longer breaks the app** — Restore Backup now checks every
  account, holding, snapshot and transaction for the details the app needs (an account's type, a
  holding's category, quantity and prices, a snapshot's allocation, a transaction's type and
  date) and refuses the file before anything is replaced, naming the record at fault, e.g.
  "Holding 3 (“Apple”) in “Broker” has no quantity." Previously such a file restored, then
  crashed every page, the account page or Portfolio after the reload, or showed "Invalid Date"
  in Activity. Backups from earlier versions still restore, and a stored snapshot missing its
  allocation no longer stops Vestly from starting.
- **Purchase prices after a sale, and across accounts** — the "update purchase prices" step
  at the end of an XTB import now works out the average cost of the units you still hold.
  Units you sold no longer count: buy 10 for 1,000 PLN, sell them all, buy 10 again for
  2,000 PLN, and the holding costs 200 per unit rather than 150. A partial sale leaves the
  average unchanged. The step also changes only the account you are importing into, and
  writes exactly the prices it previewed; before, confirming it blended the same ticker's
  buys from every account and rewrote purchase prices in accounts the preview never showed.
- **Escape closes only the top pop-up** — with a drop-down or date picker open inside a
  dialog (e.g. Category in Add Holding), Escape now closes just that list and puts focus back
  on its button; the dialog stays open and keeps what you typed. Press Escape again to close
  the dialog. The same goes for a dialog opened from a holding's side panel or from Settings:
  Escape closes the dialog and leaves the panel or Settings open.
- **Keyboard focus stays in the other pop-ups and the Settings dialog too** — the Portfolio
  filter panel, the date range picker, drop-down selects (e.g. Category when adding a holding)
  and the Settings dialog now keep Tab and Shift+Tab inside while open, instead of moving
  through the page or form behind them. Opening Settings moves focus into it. Closing any of
  them with Escape or a selection puts focus back on the button that opened it; clicking
  elsewhere still closes them and leaves focus where you clicked.
- **Keyboard focus stays in the Activity filter panel** — Tab and Shift+Tab now cycle through
  the panel's items (in every view, and while searching) instead of jumping to the page behind
  it while it stays open. Closing it with Escape or the F shortcut puts focus back on the
  Filter button.
- **Hidden dialogs no longer catch keyboard focus** — after the Settings dialog or a holding's
  side panel closes, Tab no longer moves onto their invisible buttons and inputs, and screen
  readers no longer announce them. Escape also no longer reaches the Settings dialog while it's
  closed.
- **Unreadable portfolio data no longer looks like an empty portfolio** — if stored accounts,
  snapshots or transactions can't be read, Vestly now shows the recovery screen (download a raw
  backup, reload, or reset) instead of "No portfolio data yet", and nothing is written until you
  choose to reset. Previously, edits made from that empty screen were silently lost.
- **Failed saves are no longer silent** — when browser storage is full, a banner explains that
  changes aren't being saved and what to do. It disappears after the next successful save.
- **Market Data settings** — "Update" and "Rebuild" no longer fail silently. When prices or
  quote history can't be fetched (offline, bad API key, provider down), a toast says so, with
  a Retry button; partial failures report how many holdings were affected.
- **XTB import: missing exchanges** — when creating holdings for instruments the importer
  couldn't identify, the Exchange dropdown now offers UK (LSE) and XETRA alongside US and PL,
  so London- and Frankfurt-listed ETFs get the right price feed.

## [0.0.1] — 2026-09-13

First tagged release. Everything runs client-side; no backend, no sign-up, no telemetry.

### Added

- **Multi-account dashboard** — brokerage, IKE, IKZE, crypto and savings accounts, with
  per-account and whole-portfolio views, plus per-account detail pages.
- **Broker imports**
  - XTB portfolio CSV (holdings), Cash Operations CSV (transaction history) and daily
    confirmation PDFs, with cross-format deduplication.
  - PKO IKE Obligacje Skarbowe CSV, with bond purchase dates derived from series tickers
    (EDO / COI / TOS / …).
  - eMakler portfolio and order-history CSVs, with PLN cost basis reconstructed from
    historical NBP exchange rates.
  - Revolut crypto statement PDFs, parsed in-browser with pdf.js.
- **Transactions** — dividends, withholding tax, interest and deposits; realized and
  unrealized P&L; per-year income summaries.
- **Allocation & rebalancing** — custom allocation groups with drift alerts.
- **IKE / IKZE contribution tracking** against configurable annual limits.
- **Daily snapshots** — upserted once per calendar day so historical trends are preserved
  without a full transaction log.
- **Market data** — live prices via EODHD, Yahoo Finance or CoinGecko; FX via NBP (keyless).
- **AI insights** *(optional)* — short portfolio and account summaries generated with your
  own Anthropic API key.
- **Backup / restore** — export and re-import everything as plain JSON, with validation on
  restore. API keys are never included in backups.

### Notes

- Vestly is built to run locally via `npm run dev`. Market-data and AI requests are routed
  through the Vite dev server proxy to sidestep browser CORS; a plain static build has no
  proxy, so price refresh and AI insights need an equivalent host to work.
- All portfolio data lives in `localStorage` (~47 KB in typical use).

[Unreleased]: https://github.com/oesuosom/vestly/compare/v0.0.9...HEAD
[0.0.9]: https://github.com/oesuosom/vestly/compare/v0.0.8...v0.0.9
[0.0.8]: https://github.com/oesuosom/vestly/compare/v0.0.7...v0.0.8
[0.0.7]: https://github.com/oesuosom/vestly/compare/v0.0.6...v0.0.7
[0.0.6]: https://github.com/oesuosom/vestly/compare/v0.0.5...v0.0.6
[0.0.5]: https://github.com/oesuosom/vestly/compare/v0.0.4...v0.0.5
[0.0.4]: https://github.com/oesuosom/vestly/compare/v0.0.3...v0.0.4
[0.0.3]: https://github.com/oesuosom/vestly/compare/v0.0.2...v0.0.3
[0.0.2]: https://github.com/oesuosom/vestly/compare/v0.0.1...v0.0.2
[0.0.1]: https://github.com/oesuosom/vestly/releases/tag/v0.0.1
