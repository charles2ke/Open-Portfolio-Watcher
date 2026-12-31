# Portfolio Watcher

[![Sponsor](https://img.shields.io/badge/Sponsor-charles2ke-ea4aaa?logo=githubsponsors)](https://github.com/sponsors/charles2ke)

[![CI](https://github.com/charles2ke/Open-Portfolio-Watcher/actions/workflows/ci.yml/badge.svg)](https://github.com/charles2ke/Open-Portfolio-Watcher/actions/workflows/ci.yml)
[![Security](https://github.com/charles2ke/Open-Portfolio-Watcher/actions/workflows/security.yml/badge.svg)](https://github.com/charles2ke/Open-Portfolio-Watcher/actions/workflows/security.yml)
[![Deploy to GitHub Pages](https://github.com/charles2ke/Open-Portfolio-Watcher/actions/workflows/pages.yml/badge.svg)](https://github.com/charles2ke/Open-Portfolio-Watcher/actions/workflows/pages.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

An investment research and portfolio intelligence workspace. Discover securities with an
institutional screener, research a company across ten analysis tabs, value it with an editable DCF,
construct and stress-test a portfolio, map macro exposure, and save every analysis as a frozen
report — plus the original price-alert watchlist with email, SMS and WhatsApp alerts. Import your own
transactions for tax lots, tax reports, returns and net worth.

🔗 **Live app:** https://charles2ke.github.io/Open-Portfolio-Watcher/

## Contents

- [Features](#features)
- [Research platform](#research-platform)
- [Data honesty](#data-honesty)
- [Getting started](#getting-started)
- [Configuration](#configuration)
- [How it works](#how-it-works)
- [Project structure](#project-structure)
- [Security and privacy](#security-and-privacy)
- [Integrations](#integrations)
- [Testing](#testing)
- [Automation](#automation)
- [Scripts](#scripts)
- [Dependencies](#dependencies)
- [License](#license)

## Features

- **Research workspace** — discover, research, value, stress-test, allocate and report in one flow.
- **Sign in your way** — Microsoft (Entra ID), Google or a local guest session, with one-click logout.
- **Ticker watchlist** — add any symbol, set an independent dip % and rise % alert threshold.
- **Ticker suggestions** — type a symbol or company name to pick from popular stocks and ETFs
  (mouse or keyboard); any other valid symbol can still be entered.
- **Alert channels** — email, SMS and WhatsApp, with per-channel destination validation.
- **Google-style movement chart** — sparkline with price, currency and percentage change, refreshed
  every 15 seconds.
- **Alert hygiene** — each threshold is sent once, then waits for the price to return inside it and for
  a cooldown (60 minutes by default). Each ticker can also have quiet hours and absolute price targets.
- **Your own transactions** — import broker CSV files with a preview, and record splits, mergers, ticker
  changes and spin-offs.
- **Tax lots and returns** — FIFO and average-cost gains, dividends, and time- and money-weighted returns.
- **Encrypted backup** — move everything you created to another browser with one passphrase-protected file.
- **Installable** — opens offline after the first visit, with last-known prices labelled as stale.
- **Dark theme toggle** — respects your system preference and remembers your choice.
- **Mobile first** — responsive layout, 44px touch targets and no horizontal overflow at 360px:
  wide research tables scroll inside their own panel and the module bar scrolls with snapping.
- **Predictable navigation** — opening a module or a company returns you to the top of the page
  instead of dropping you into the middle of the new view.

## Research platform

The workspace shell keeps portfolio and research context while you move between modules, and a
global security search (name, ticker or exchange) is available from every screen.

| Module | What it does |
| --- | --- |
| Dashboard | Portfolio value, watchlists, market overview, upcoming earnings, macro calendar, risk alerts, recent research, saved screens and analysis shortcuts. |
| Discover | Institutional screener over market cap, sector, geography, growth, valuation, quality, leverage, income, momentum and volatility, with sorting, saved screens, comparison mode, watchlist add and CSV/XLSX export. |
| Company Research | Overview, Financials, Valuation, Earnings, Technicals, Quant, Competition, Dividends, Ownership and News tabs for a single security. |
| Valuation | Five-year unlevered free-cash-flow DCF with editable assumptions, perpetuity-growth and exit-multiple terminal values, base/bull/bear scenarios and two sensitivity matrices. |
| Earnings | Consensus versus reported EPS and revenue, surprises, historical price reaction, company KPIs, management guidance and an options-implied move when options data exists. |
| Technicals | Daily/weekly/monthly SMA, EMA, RSI, MACD, Bollinger Bands, ATR, volume averages, relative strength, support/resistance, signal detection, Fibonacci retracement and a trade planner. |
| Quant | Monthly and day-of-week seasonality with sample size and statistical significance, drawdowns, return distribution, autocorrelation and earnings/macro event studies. |
| Competition | Peer metric comparison, moat dimensions, market-share trends where available, innovation, capital allocation, threats, risks and catalysts. |
| Dividends | Yield, payout and FCF payout ratios, growth streaks, CAGRs, cuts, an explainable safety breakdown and a DRIP simulator over 5/10/20 years. |
| Portfolio | Positions, transactions, cash, benchmark, risk metrics (volatility, beta, drawdown, VaR, expected shortfall, liquidity, rate sensitivity), exposures, correlation matrix, stress scenarios, risk heat map, investor profile, target allocation, rebalancing and dividend income. Cash and totals use the account currency; incomplete holdings are identified and portfolio-wide risk metrics are withheld rather than presented as a complete portfolio. |
| Accounts & Tax | CSV import, corporate actions, tax report (CSV/PDF), time- and money-weighted returns, net worth across accounts with other assets and liabilities, expected dividends and a what-if trade preview. |
| Macro | Policy rates, yield curve, inflation, growth, labour, spreads, dollar, oil and index series, a macro-to-portfolio exposure map and scenario estimates. |
| Watchlists | Multiple lists with price movement, valuation, earnings date and triggered alerts. |
| Reports | Saved analyses with the frozen snapshot, assumptions, model and calculation versions, exportable to CSV or PDF. |
| Price Alerts | The original dip/rise watchlist with email, SMS and WhatsApp alert channels. |
| Settings | Encrypted backup and restore, alert rules, triggered alerts and full data provenance. |

### Importing transactions

Open **Accounts & Tax → Import** and choose a CSV file. Nothing changes until you confirm the preview,
which marks each row as new, duplicate or error. Importing the same file again adds nothing. The column
mapping is remembered for each account.

Reversed or cancelled trades (rows with an unexpected negative amount) are reported as errors rather than
imported as new trades, so correct those by hand.

A mapped total amount on a buy or sale must match quantity × price, with or without the fee, or the row
is reported as an error. Rows that would sell more shares than were held are also rejected, together
with that security's other trades in the file; add the earlier purchases or the opening position first.

| Layout | Expected columns |
| --- | --- |
| Generic CSV | Date, Type, Ticker, Quantity, Price, Amount, Fee, Currency, FX rate, Ratio, New ticker (common synonyms are recognised) |
| Ghostfolio-style | Date, Code, Quantity, Action, Price, Fee, Currency |
| Wealthfolio-style | Date, Symbol, Quantity, Activity type, Unit price, Amount, Fee, Currency |
| US broker history | Date, Action, Symbol, Quantity, Price, Fees & Comm, Amount |

The named layouts follow commonly published column names and have not been checked against a live export
from each product. Map the columns by hand if yours differs.

### How gains and returns are calculated

- **Lots** — FIFO or average cost. Buy fees are added to the cost and sell fees are taken off the
  proceeds. Foreign trades use the exchange rate recorded on each transaction; without one, the gain is
  "not available". A partial FIFO disposal from same-day purchases with different per-share costs has
  unavailable basis because acquisition times are not retained; selling the intact cohort retains its
  known aggregate basis.
- **Not covered** — wash sales, short sales, and country-specific tax rules. Mergers are stock-for-stock;
  record a cash merger as a sale. The report is a working paper for you or your accountant, not tax advice.
- **Returns** — cover investments, not the cash balance. The time-weighted return needs a daily price
  history, which only the sample securities have. For real securities the app shows the money-weighted
  (IRR) and Modified Dietz returns when all active holdings have prices dated on the valuation date;
  stale, undated or future-dated endpoint prices make performance returns unavailable. A fetched quote
  keeps the provider's observation date. Accounts holding only sample securities, with no later
  activity, are measured up to the last sample close. IRR is withheld when net cash flows change
  direction more than once, because a unique rate cannot be assured.
  Sample prices do not reflect recorded corporate actions, so affected holdings require an
  action-consistent manual endpoint price before gain and returns are available. Enter or refresh
  that price for any holding, including sample securities, in the Net worth tab. Valuations also
  withhold affected holdings when the price is undated or predates the latest recorded action.
- **Trade previews** — weights and risk estimates require positive net portfolio value; previews are
  rejected when cash liabilities leave the portfolio with zero or negative equity.

## Data honesty

This build ships with a bundled, **explicitly synthetic** dataset so that every calculation is
reproducible offline. It contains no real company financials, and the securities in it are
fictional. The application is deliberately built so that:

- calculations are performed by pure analytics functions, never by a language model;
- unavailable data (options, dividends, market share, qualitative commentary) is rendered as
  "not available" rather than being invented;
- every externally sourced metric carries its provider, source and as-of timestamp;
- scenario, stress-test and seasonality output is labelled as an estimate, with sample sizes and
  statistical significance shown so historical noise is not presented as an edge;
- saved reports keep the values calculated at generation time, so historical research does not
  silently change when the data is refreshed.
- portfolio totals and risk reports are marked unavailable when any holding lacks a supported
  account-currency price; negative cash is retained as a liability and cash uses the account currency.
- when net portfolio value is zero or negative, the dashboard and portfolio withhold weights and
  risk metrics (including saved risk metrics), rather than treating zero weights as meaningful.
- dashboard and portfolio valuation include manual prices in the account currency, taking precedence
  over sample prices. Complete price coverage permits a total even when sample histories do not support
  risk metrics; dividend income is withheld when holdings are omitted from its calculation.

### Real securities

Set `VITE_FUNDAMENTALS_PROVIDER` to look up real tickers from the search box. The Financials, Valuation
and Dividends tabs then show what the provider reports, each value with its source, as-of date and
retrieval time, and "not available" for anything missing. Real and synthetic data are never mixed.
Earnings estimates, ownership, technicals and news still cover the sample securities only.

## Getting started

**Prerequisites:** Node.js 22 (the version used by CI) and npm.

```bash
npm install
npm run dev          # http://localhost:5173
```

Useful during development:

```bash
npm run lint         # oxlint
npm run typecheck    # tsc -b
npm run build        # production bundle in dist/
npm run preview      # serve the production bundle on http://localhost:4173
```

The app is a fully static single-page app: your session, watchlist and theme live in
`localStorage`, so it can be hosted on GitHub Pages without a backend. Clearing site data deletes them,
so export a backup from **Settings** first.

## Configuration

All configuration is optional. Without it the app runs in demo mode: identity providers create a
local demo session and quotes come from a deterministic offline price series.

| Environment variable | Purpose |
| --- | --- |
| `VITE_GOOGLE_CLIENT_ID` | Enables the real Google OpenID Connect sign-in flow. |
| `VITE_MICROSOFT_CLIENT_ID` | Enables the real Microsoft Entra ID sign-in flow. |
| `VITE_MICROSOFT_TENANT_ID` | Microsoft tenant to authenticate against (defaults to `common`). |
| `VITE_QUOTE_API_URL` | Self-hosted quote API prefix; the ticker symbol is appended to the URL. Takes precedence over `VITE_MARKET_PROVIDER`. |
| `VITE_MARKET_PROVIDER` | Market data vendor: `finnhub` or `alphavantage`. |
| `VITE_MARKET_API_KEY` | API key for the selected market data vendor. |
| `VITE_FUNDAMENTALS_PROVIDER` | Fundamentals vendor for real securities: `alphavantage`. Not needed when `VITE_MARKET_PROVIDER` is already `alphavantage`. |
| `VITE_FUNDAMENTALS_API_KEY` | API key for the fundamentals vendor. Defaults to `VITE_MARKET_API_KEY` when both use the same vendor. |
| `VITE_ALERT_WEBHOOK_URL` | Relay endpoint that delivers triggered alerts over email, SMS and WhatsApp. |

Add them to a `.env.local` file for local development, or as repository variables consumed by the
Pages workflow for production.

> **Every `VITE_` value is public.** It is inlined into the JavaScript bundle that anyone can read,
> so `VITE_MARKET_API_KEY` and `VITE_FUNDAMENTALS_API_KEY` must be read-only data keys you are happy to expose (or, better, keep
> the quote key in a proxy behind `VITE_QUOTE_API_URL`). `VITE_QUOTE_API_URL` and `VITE_ALERT_WEBHOOK_URL`
> are ignored unless they are HTTPS or a same-origin path.

## How it works

1. You sign in with Microsoft, Google or as a guest; the session is stored in `localStorage`.
2. You add ticker symbols and set an independent dip % and rise % threshold plus the alert
   channels and destinations for each one.
3. Quotes refresh every 15 seconds from the configured provider (or a deterministic offline series
   in demo mode) and feed the sparkline on each ticker card.
4. When a movement crosses a threshold the alert is shown in the alerts panel and, when configured,
   POSTed once to your relay, which is responsible for the actual email, SMS or WhatsApp delivery.
5. The same threshold is sent again only after the price has returned inside it *and* the cooldown has
   passed. The return can occur during cooldown; if the price crosses again and remains outside, the
   alert becomes eligible at the first refresh after cooldown ends. This survives a reload. Quiet hours
   delay an alert: it is sent when they end if the threshold is still crossed. A failed delivery is not
   retried until the threshold re-arms. Previously an alert was sent once per page session, so a reload
   sent it again and a second crossing never did.

## Project structure

```
src/
  App.tsx              top-level state, routing and quote refresh loop
  components/          Header, LoginScreen, SetupPage, WatchForm, TickerCard, Sparkline, AlertsPanel, ThemeToggle
  lib/                 auth, market + quoteProviders, alerts, notifications, watchlist, storage, theme, endpoints, navigation helpers
  research/            dataset (universe), analytics engines (screener, dcf, risk, builder, earnings,
                       technicals, quant, dividends, competition, macro, alerts, reports) and the
                       orchestrator that hands calculated results to the interpretation layer
  research/ui/         the workspace shell, global search and every module view
  test/setup.ts        Vitest/Testing Library setup
e2e/                   Playwright specs (desktop + mobile projects)
scripts/               update-readme.mjs, which regenerates the auto-managed README sections
```

Unit tests sit next to the code they cover (`*.test.ts`/`*.test.tsx`).

## Security and privacy

- **Your data stays on your device.** The session, watchlist and theme live in `localStorage`; there
  is no Portfolio Watcher backend and nothing is analytics-tracked.
- **Signing out wipes it.** Logging out removes the session *and* the watchlist, because the
  watchlist holds the email addresses and phone numbers used for alerts — they must not outlive the
  session on a shared device.
- **Research data stays until you clear it.** Portfolios, transactions, screens and reports are kept after
  logging out, so do not enter them on a shared device.
- **Backups are encrypted.** The export uses AES-256-GCM with a key derived from your passphrase. It holds
  your alert destinations but no sign-in details or API keys. A lost passphrase cannot be recovered.
- **What leaves the browser.** Ticker symbols go to the configured quote and fundamentals APIs; a triggered alert
  POSTs the symbol, the movement and the destinations you entered to your own relay. All must be
  HTTPS. In demo mode nothing leaves the browser at all.
- **Sign-in.** OpenID Connect redirects use a `state` and `nonce` generated from
  `crypto.getRandomValues`, and the returned token is checked for issuer, audience and expiry before
  a session is created. The signature cannot be verified client-side, so the session is only
  trusted on this device — see [SECURITY.md](SECURITY.md).
- **Hardened page.** The published build ships a Content-Security-Policy meta tag (no inline
  scripts, an allow-list of the hosts it may call, `frame-ancestors 'none'`) and a
  `strict-origin-when-cross-origin` referrer policy.

Vulnerability reports are welcome — see [SECURITY.md](SECURITY.md).

## Integrations

| Integration | Configuration | Behaviour |
| --- | --- | --- |
| Microsoft Entra ID / Google | `VITE_MICROSOFT_CLIENT_ID`, `VITE_MICROSOFT_TENANT_ID`, `VITE_GOOGLE_CLIENT_ID` | Real OpenID Connect redirect sign-in; falls back to a local demo session. |
| Finnhub | `VITE_MARKET_PROVIDER=finnhub`, `VITE_MARKET_API_KEY` | Live price and previous close from `/quote`; the sparkline uses the day's open, low, high and current price. The trading date is unknown because the quote lacks an exchange timezone. |
| Alpha Vantage | `VITE_MARKET_PROVIDER=alphavantage`, `VITE_MARKET_API_KEY` | Live price and previous close from `GLOBAL_QUOTE`; the sparkline uses the day's open, low, high and current price. |
| Alpha Vantage fundamentals | `VITE_FUNDAMENTALS_PROVIDER=alphavantage`, `VITE_FUNDAMENTALS_API_KEY` | Company overview and annual statements for a real ticker: four requests per lookup, cached for 24 hours. |
| Self-hosted quote API | `VITE_QUOTE_API_URL` | The app's own contract: `{ price, previousClose?, currency?, series[], asOf? }` (`asOf` is `YYYY-MM-DD`). |
| Alert relay (email / SMS / WhatsApp) | `VITE_ALERT_WEBHOOK_URL` | Every newly triggered threshold is POSTed once, then again only after it re-arms and the cooldown has passed; the alerts panel shows `Sent`, `Failed` or `In-app only`. |

Any failing or missing integration degrades gracefully. When a configured quote provider fails, the card
shows the last known price labelled as stale, or a simulated price labelled as such, and pauses alerts for
that ticker until a live quote arrives.

### Alert relay contract

The browser POSTs a JSON body to `VITE_ALERT_WEBHOOK_URL`:

```json
{
  "symbol": "MSFT",
  "direction": "dip",
  "changePercent": -6.1,
  "threshold": 5,
  "channels": ["email", "whatsapp"],
  "destinations": ["trader@example.com", "+15551234567"],
  "message": "MSFT dropped 6.10% (threshold 5%) — notifying …",
  "sentAt": "2024-01-02T15:04:05.000Z"
}
```

Absolute price targets add `"target": { "price", "currency" }` with the current price; `threshold` is then the
target price instead of a percentage. When the provider does not report a currency, `currency` is an empty
string and `currencyAssumed: true` is included so the payload does not present a default as reported.

Point it at a small serverless function that forwards the payload to your providers (for example
SendGrid for email and Twilio for SMS and WhatsApp). Because this is a static site, provider
credentials must live in that relay — never in the frontend bundle. Anything in a `VITE_` variable
is public, so scope market data keys to read-only quote access. Authenticate and rate-limit the
relay itself (for example an origin allow-list or a secret known only to the relay) — a browser
cannot hold a credential that stays secret.

## Testing

```bash
npm run test       # unit + component tests (Vitest)
npm run test:watch # the same tests in watch mode
npm run coverage   # unit + component tests, enforced at 100% coverage
npm run test:e2e   # Playwright end-to-end tests (desktop + mobile projects)
```

Playwright runs against the production preview server, so run `npx playwright install --with-deps`
once before the first end-to-end run. The suite checks every research module for horizontal
overflow at 360px and asserts that switching modules scrolls back to the top. CI runs lint,
typecheck, build, coverage and Playwright on every push and pull request, so run the same commands
locally before opening one.

### Coverage

<!-- coverage:start -->
| Metric | Coverage |
| --- | --- |
| statements | 100% |
| branches | 100% |
| functions | 100% |
| lines | 100% |
<!-- coverage:end -->

## Automation

| Workflow | What it does |
| --- | --- |
| `ci.yml` | Lint, typecheck, build, 100%-coverage unit tests and Playwright tests on every push and PR. |
| `security.yml` | CodeQL analysis, `npm audit` dependency scanning and a scheduled auto-fix pull request. |
| `readme.yml` | Regenerates the auto-managed README sections whenever the project metadata changes. |
| `pages.yml` | Builds and publishes the site to GitHub Pages on every push to `main`. |

Publishing requires a one-time repository setup: open **Settings → Pages** and set
**Source** to **GitHub Actions**. The workflow token cannot enable Pages by itself.

While **Source** is still **Deploy from a branch**, GitHub also runs its built-in
`pages build and deployment` job on every push. That job builds the repository root with Jekyll
and, because it usually finishes after `pages.yml`, it replaces the Vite bundle with the unbuilt
source `index.html` — the live site then loads `/src/main.tsx`, which the browser cannot execute,
and renders a blank page. Switching **Source** to **GitHub Actions** stops that job from running.
`public/.nojekyll` is published alongside the bundle so the output is never Jekyll-processed.

GitHub serves a project site from `/<repository>/` and does not redirect that URL when the
repository is renamed, so a bundle that hard-codes the repository name in its asset URLs renders a
blank page after a rename. The build therefore uses relative asset URLs (`base: './'` in
`vite.config.ts`), and the same files work under any repository name or on a custom domain. A
side effect is that the `404.html` fallback only renders the app for unknown paths one level below
the site root, such as `/<repository>/unknown`; the app itself never links to deeper paths.

## Scripts

The table below is regenerated from `package.json` by `npm run readme` — edit the scripts there,
not here.

<!-- scripts:start -->
| Script | Description |
| --- | --- |
| `npm run dev` | `vite` |
| `npm run build` | `tsc -b && vite build` |
| `npm run lint` | `oxlint` |
| `npm run preview` | `vite preview --port 4173` |
| `npm run test` | `vitest run` |
| `npm run test:watch` | `vitest` |
| `npm run coverage` | `vitest run --coverage` |
| `npm run test:e2e` | `playwright test` |
| `npm run typecheck` | `tsc -b` |
| `npm run readme` | `node scripts/update-readme.mjs` |
<!-- scripts:end -->

## Dependencies

<!-- dependencies:start -->
| Package | Version |
| --- | --- |
| @playwright/test | ^1.62.1 |
| @testing-library/jest-dom | ^7.0.1 |
| @testing-library/react | ^16.3.2 |
| @testing-library/user-event | ^14.6.5 |
| @types/node | ^24.13.3 |
| @types/react | ^19.2.17 |
| @types/react-dom | ^19.2.3 |
| @vitejs/plugin-react | ^6.0.4 |
| @vitest/coverage-v8 | ^4.1.12 |
| jsdom | ^30.0.1 |
| oxlint | ^1.75.0 |
| react | ^19.2.8 |
| react-dom | ^19.2.8 |
| typescript | ~6.0.2 |
| vite | ^8.2.0 |
| vitest | ^4.1.12 |
<!-- dependencies:end -->

## License

[MIT](LICENSE)
