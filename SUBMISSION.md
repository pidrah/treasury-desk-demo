# Submission notes — Long Tail: Analytics, Data & Media (CoinGecko × Superteam)

**Project:** Treasury Desk — public-company crypto treasuries, decoded
**Track:** Analytics, Data & Media
**One-liner:** Which public companies hold SOL, BTC and ETH; what they paid; how far price can fall before each goes underwater — with an auto-generated daily Treasury Brief.

## Why this track

- The track asks for insight, not dashboards alone. Treasury Desk computes the *meaning*: break-even headroom (absorbable decline per company), paper P&L vs cost basis, and an editorial brief that comments on who's underwater and by how much.
- Media is a first-class output: the auto-generated Treasury Brief (markdown + X thread) and shareable stat cards exist because this track literally says "read, watch and share."

## CoinGecko API usage (meaningful, not decorative)

- `/companies/public_treasury/{solana,bitcoin,ethereum}` — the core dataset (holdings, entry value, current value, % of supply). The SOL endpoint is a genuinely under-used corner of the API.
- `/simple/price` for live spot context in every snapshot.
- Snapshots accumulate recurringly on a verified 30-minute cadence (GitHub Actions cron at :17/:47, plus an optional external dispatcher with a user-configured interval) → the "every purchase over time" ledger is built by the tool itself; the history chart is evidence of accumulation.

## Differentiation vs. the starter prompt

The brief's starter idea was a treasury risk tracker. Treasury Desk goes further: break-even headroom as the centerpiece metric (not raw holdings), a SOL-first lens appropriate to this Solana hackathon, an actionable media layer (brief + thread + cards), and self-accumulated history that makes the dashboard more valuable every day it runs.

## Live URLs (verified)

- **Primary submission app (Vercel):** https://deskfortreasury.vercel.app/
- **GitHub Pages mirror:** https://pidrah.github.io/treasury-desk-demo/
- **Canonical source repository:** https://github.com/phessophissy/treasury-desk
- **Public demo repository:** https://github.com/pidrah/treasury-desk-demo

## Submission thesis

Treasury Desk asks a more decision-oriented question than "who holds the most crypto?": **How far can SOL, BTC or ETH fall before public-company treasury positions fall below their reported cost basis?**

The 3-minute product story should cover the live treasury KPIs, cost-basis coverage, the stress-test crossing, concentration/holding changes, read-only Solana analytics, and the generated shareable brief.

## Product structure (SOL-first)

- **SOL treasuries** (primary tab): KPIs, company table, ownership donut, value-vs-holdings history, break-even headroom ranking, Intelligence (concentration + reported changes), stress test.
- **BTC & ETH** (combined comparison tab): the same metrics for both assets, stacked per asset.
- **Solana Intelligence**: read-only wallet analytics + address lookup + evidence-gated treasury registry.
- **Research Studio**: auto-generated Treasury Brief with structured analysis + X thread + PNG stat cards.
- **Methodology**: formulas, classifications, limitations.

## Deliverable checklist

- [x] Working tool: dashboard (live JSON pipeline — GitHub Actions cron every 30 min at :17/:47; optional external dispatcher, interval user-configured; local watcher every 30 min on a machine that stays on)
- [x] Sample output: `public/data/briefs/YYYY-MM-DD.md` (provenance + structured analysis) committed after every run
- [x] README: setup, methodology, data-integrity model, "How Solana is used", hackathon-era feature list, testing
- [x] `.env.example` (key never committed; server-side only)
- [x] Deployed: GitHub Pages + Vercel (public demo)
- [x] Automated tests: `npm test` — 48/48 passing (escaping, cost-basis classification + plausibility rule, null-safe financial display, stress math, address validation, Wallet Standard account selection, Token-2022 partial-result surfacing, artifact integrity). Note: these are static/logic tests — they do not replace browser, wallet-extension, RPC or external-API integration testing.
- [x] Data integrity: reported / partial / unreported cost-basis model; unrated positions excluded from risk metrics
- [x] Screenshots: 4 genuine captures of the live application in `docs/screenshots/`, embedded in README

## Key safety

The CoinGecko key is used only in the Node snapshot scripts (server-side / Actions secrets). The browser never receives it; the site serves only pre-generated JSON. No key material is committed.