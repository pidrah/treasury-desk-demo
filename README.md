# Treasury Desk

**Public-company crypto exposure, decoded.**

A Solana treasury analytics & media tool for the CoinGecko × Superteam *Long Tail: Analytics, Data & Media* track. It answers one question most trackers ignore: **which public companies hold SOL, what did they pay, and how far can SOL fall before their treasury goes underwater?**

Built for the "insight bar": not just the numbers, but what they mean — break-even headroom rankings, an auto-written daily **Treasury Brief**, and shareable stat cards.

## Screenshots

| Dashboard | Intelligence |
|---|---|
| ![Main dashboard — SOL treasuries, KPIs, company table](docs/screenshots/01-dashboard.png) | ![Treasury Intelligence — concentration ranking and reported changes](docs/screenshots/02-intelligence.png) |

| Stress test | Solana Intelligence |
|---|---|
| ![Stress test — scenario slider and underwater crossings](docs/screenshots/03-stress-test.png) | ![Solana Intelligence — read-only wallet analytics and registry](docs/screenshots/04-solana-intelligence.png) |

## Features

- **Solana-first** treasury analytics, stress testing and wallet intelligence.
- Optional BTC/ETH comparison stays tucked into a secondary menu and collapsed brief appendix.
- **Break-even headroom** per company: the price drop each treasury can absorb before its position hits cost basis.
- **Paper P&L** vs total entry value, per company and in aggregate.
- **Ownership donut**, **corporate balance-sheet history chart** (built from our own recurring snapshots), **headroom ranking bars**.
- **Auto-generated Treasury Brief**: markdown note + structured JSON (for the UI) + an X-thread version, regenerated on every snapshot.
- **Shareable stat cards** (canvas → PNG).
- **Key-safe**: the browser only ever reads pre-generated JSON. The CoinGecko API key lives in `.env` server-side / GitHub Secrets — it never ships to the client.

## Data sources

- CoinGecko API (your premium key): `GET /companies/public_treasury/solana` and `GET /simple/price` power the main product. BTC/ETH endpoints serve optional comparison context.
- Optional: public equity quotes (stooq) for reference; fails soft, never required.

## Run locally

```bash
cd treasury-desk
cp .env.example .env       # then paste your key: CG_API_KEY=...
npm start                  # http://localhost:3000
```

Refresh data (ties to your key's limits — ~5 calls per run):

```bash
npm run snapshot   # pulls treasuries + prices → public/data/latest.json, snapshots.json
npm run brief      # writes the SOL-first Treasury Brief (md + json + thread)
npm run update     # both
```

The dashboard renders the committed JSON, so the first `npm run update` is required before the UI has content.

## Deploy (recommended: GitHub Pages + Actions)

**Repositories:** `github.com/phessophissy/treasury-desk` (public, canonical source) — the same code is mirrored to `github.com/pidrah/treasury-desk-demo` (public demo), which is connected to the Vercel deployment at https://deskfortreasury.vercel.app/ and the GitHub Pages mirror. Both repos are updated together; the demo repo exists because it hosts the working Actions/Pages pipeline.
**Live demo mirror:** `github.com/pidrah/treasury-desk-demo` (public — Pages/CI enabled; hosts `https://pidrah.github.io/treasury-desk-demo/`). The mirror exists because the phessophissy account has a GitHub billing lock (Actions/Pages disabled); once resolved, the home repo takes over with zero code changes.

1. Push to a GitHub repo. `.env` is gitignored — the key never commits.
2. Add repo secret `CG_API_KEY` (Settings → Secrets and variables → Actions).
3. Settings → Pages → Source: **GitHub Actions**.
4. The included workflow attempts a refresh every 30 minutes and redeploys after new data is committed. It retries failed snapshots three times and fails the run rather than publishing a stale brief; external API availability and GitHub scheduling are not guaranteed. Refresh sources include the scheduled GitHub Actions cron at :17/:47, an optional dispatcher (interval set by you), and a local watcher.

## Deploy to Vercel (static, zero-build)

The dashboard is a dependency-free static site in `public/` — Vercel needs no build step.

**Option A — Git integration (recommended, auto-deploys forever):**
1. Vercel dashboard → Add New… → Project → Import `pidrah/treasury-desk-demo` (public mirror).
2. Framework Preset: **Other** · Build Command: *(leave empty)* · Output Directory: **public**.
3. Deploy. Every GitHub Actions data commit then triggers an automatic redeploy — the site stays live with zero maintenance.

**Option B — one-shot CLI deploy:**
```bash
npx vercel --prod   # first run walks through login; picks up ./vercel.json
```

Live URLs (verified):
- **Primary submission app (Vercel):** https://deskfortreasury.vercel.app/
- **GitHub Pages mirror:** https://pidrah.github.io/treasury-desk-demo/
- **Canonical source repository:** https://github.com/phessophissy/treasury-desk
- **Public demo repository:** https://github.com/pidrah/treasury-desk-demo

## Hackathon submission pitch

**One-line thesis:** Treasury Desk answers whether public-company crypto treasuries are above or below their reported cost basis, and how much market downside it takes to change that.

**Suggested 3-minute demo story:**

1. Start on the SOL dashboard and explain live treasury value, cost-basis coverage and aggregate paper P&L.
2. Open a company row and distinguish reported cost basis from unreported or partial data.
3. Move the stress-test slider and show which treasuries cross underwater.
4. Use Treasury Intelligence to explain concentration and reported holdings changes.
5. Open the Solana tab to demonstrate read-only wallet and address lookup.
6. Finish with the generated Treasury Brief and shareable stat cards.

### Note on main-repository Actions status

`phessophissy/treasury-desk` currently has an account-level GitHub Actions restriction (billing lock): jobs are queued and fail within ~2 seconds with no steps executed — the "job was not started" signature previously confirmed on this account. This is not a code failure: the identical commit passes CI and deploys Pages on the demo repository (12s green). Once the account's billing is resolved, the same workflows run unchanged; until then, CI/Pages for the project execute on `pidrah/treasury-desk-demo`, which serves the Vercel and Pages deployments.

### Stricter punctuality: local refresher (recommended)

GitHub's scheduler is best-effort and can delay schedules by many hours (observed: ~12h delays). A local watcher (30-minute cycles) runs on a machine that stays on — it uses the existing `gh` credentials, so no extra secrets:

```bash
nohup bash scripts/watch-refresh.sh > /tmp/td-watch.log 2>&1 &
```

Every 30 minutes it pulls the latest data, snapshots, regenerates the brief, and pushes both remotes. GitHub Actions (every 30 min, off-peak) remains as a backup.

### Or: external cron (optional)

GitHub's scheduler is best-effort and can delay schedules by hours (especially on the hour). For hard cadence, an external dispatcher (cron-job.org) can POST to GitHub's dispatch API (its test runs have returned 204, confirming the mechanism works; the interval is whatever is configured in the cron service — nothing here can guarantee it). To replicate: create a cron job POSTing to the dispatch endpoint with a `repo`+`workflow` PAT stored only in the cron service:

1. Create a PAT with `repo` + `workflow` scopes (store it only in the cron service, never in the repo).
2. Cron-job.org → new cron → `*/30 * * * *` → POST to:
   `https://api.github.com/repos/OWNER/treasury-desk-demo/actions/workflows/refresh.yml/dispatches`
   with header `Authorization: token YOUR_PAT` and body `{"ref":"main"}`.

## Data integrity & cost-basis model

Treasury Desk distinguishes three grades of cost-basis data and never fills gaps with assumptions:

| Classification | Meaning | Metrics computed |
|---|---|---|
| `reported` | CoinGecko-reported entry value present and internally consistent | Paper P&L, break-even, headroom, stress ratings |
| `partial` | Entry value present but inconsistent with the position (P&L beyond plausible bounds) | Holdings and current value only — risk metrics suppressed |
| `unreported` | No usable entry value reported | Holdings and current value only — shown as an unrated "NO COST BASIS" state, never treated as cost-free |
| `n/a` | No holdings | — |

Entry values are **CoinGecko-reported, not independently verified**. Snapshot-to-snapshot deltas are changes in *reported holdings*, not confirmed on-chain transactions. Every dashboard, brief and stress test applies these rules, and every report carries provenance (source endpoints, snapshot timestamp, coverage, methodology, limitations).

## Hackathon development — December 1, 2026 onwards

Built for the CoinGecko × Superteam *Long Tail: Analytics, Data & Media* track. Treasury Desk started as a SOL-first corporate treasury terminal; the following capabilities were developed during the hackathon window:

1. **Treasury Intelligence Engine** — concentration rankings (share of the tracked corporate universe), exposure leaderboards, biggest reported changes, cost-basis coverage scoring.
2. **Stress-test simulator** — client-side price scenarios (−40% … +50%) showing which rated treasuries cross break-even.
3. **Solana Intelligence tab** — read-only Phantom/wallet-standard connection, SOL + SPL balances via Solana JSON-RPC, address lookup with Solscan/Explorer evidence links, and an evidence-gated verified treasury registry. No transaction is ever requested; wallet data never leaves the browser.
4. **Structured Treasury Research** — briefs now separate what the data establishes, what remains unknown, and why it matters.
5. **Data-integrity layer** — cost-basis classification (reported / partial / unreported / n-a), coverage KPIs, and corrected change language (snapshot deltas ≠ confirmed transactions).
6. **30-minute scheduled refresh pipeline** — GitHub Actions snapshot → data commit → auto-redeploy; failed API attempts are reported instead of publishing stale briefs.

These features are separate from and additive to the original dashboard.

## How Solana is used

- **Asset theme**: SOL is the product focus; BTC & ETH are optional, collapsed comparison context.
- **On-chain (Solana Intelligence tab)**: wallet discovery follows the **Wallet Standard** spec — `navigator.wallets` when exposed and the `wallet-standard:app-ready` event's `register()` API — connecting via the `standard:connect` feature; legacy injected providers (`window.phantom.solana`) are a fallback. Then read-only JSON-RPC — `getBalance`, `getTokenAccountsByOwner` (both the classic SPL Token program **and Token-2022**, merged), and `getSignaturesForAddress` (recent transactions with dates, status and Solscan/Explorer links). SPL symbols/names are resolved from mint addresses via **Jupiter Tokens V2** (`api.jup.ag`), with graceful degradation on rate limits (shortened mint shown). The RPC layer has **automatic endpoint failover** (2 attempts per endpoint, then rotation); the endpoint selector is a manual override. Addresses are validated (base58, 32–44 chars) before querying. No transaction is ever requested.
- **Market data**: CoinGecko API — `/companies/public_treasury/solana` and `/simple/price` drive the primary experience; BTC/ETH endpoints serve the optional reference view.
- **Registry policy**: `public/data/solana-treasuries.json` requires address, network, evidence URL, confidence level, verification status and a current review date. **It ships empty** — a wallet is attributed to a company only with independent proof; nothing is inferred.

## Testing

```bash
npm test     # 54 checks: escaping, cost-basis classification + plausibility
             # rule, math, stress scenarios, address validation, Wallet Standard
             # wiring, Token-2022 coverage, RPC failover, aggregate-P&L filtering,
             # heading correctness, Jupiter V2 wiring, artifact integrity
npm run check  # syntax check across every module
```

## Architecture

```
scripts/snapshot.mjs        # CoinGecko → normalized snapshots (the "every purchase over time" ledger)
scripts/generate-brief.mjs  # snapshots → editorial brief + X thread (the media layer)
server.mjs                  # zero-dependency static server (local dev / simple hosts)
public/                     # vanilla JS SPA, dependency-free SVG charts + canvas share cards
.github/workflows/          # snapshot cron + Pages deploy
```

## Methodology

- Paper P&L = current value − total entry value (CoinGecko public-treasury figures; reported, not independently verified).
- Break-even price = entry value ÷ holdings.
- Headroom = **1 − (break-even price ÷ current spot price)** — the percentage decline in the current market price the position could absorb before reaching its reported break-even price. Negative = already below break-even (underwater).
- All figures pulled from the CoinGecko API at snapshot time. No fabricated data; each JSON is timestamped.