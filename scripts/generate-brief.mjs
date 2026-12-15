/**
 * generate-brief.mjs — turns the latest treasury snapshot into an editorial
 * "Treasury Brief" (markdown for humans + JSON for the UI + an X-thread).
 * The track rewards insight: we compute what the numbers MEAN.
 *
 * Run: npm run brief
 */
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.join(root, 'public', 'data');
const briefsDir = path.join(dataDir, 'briefs');
mkdirSync(briefsDir, { recursive: true });

function readJson(p, fallback) {
  if (!existsSync(p)) return fallback;
  try {
    return JSON.parse(readFileSync(p, 'utf8'));
  } catch {
    return fallback;
  }
}

const usd = (n) => {
  if (n == null) return 'n/a';
  const a = Math.abs(n);
  const s = a >= 1e9 ? (a / 1e9).toFixed(2) + 'B' : a >= 1e6 ? (a / 1e6).toFixed(1) + 'M' : a.toLocaleString('en-US', { maximumFractionDigits: 0 });
  return `${n < 0 ? '\u2212' : ''}$${s}`;
};
const pct = (n) => (n == null ? 'n/a' : `${n > 0 ? '+' : ''}${n.toFixed(2)}%`);
const units = (n) => (n == null ? 'n/a' : n.toLocaleString('en-US', { maximumFractionDigits: n < 10 ? 2 : 0 }));

const CAVEAT =
  'Snapshot deltas reflect changes in CoinGecko-reported holdings between snapshots — not confirmed on-chain transactions. Companies without a reported entry value are unrated on cost basis.';

function buildAssetBrief(now, prev, asset) {
  const a = now.assets[asset];
  const pa = prev?.assets?.[asset];
  const findings = [];
  const deltas = {};

  const totalValue = a?.totals.valueUsd ?? 0;
  deltas.valueChangeUsd = pa ? totalValue - (pa.totals.valueUsd ?? 0) : null;
  deltas.dominanceChangePct =
    pa && a?.totals.supplyDominancePct != null && pa.totals.supplyDominancePct != null
      ? a.totals.supplyDominancePct - pa.totals.supplyDominancePct
      : null;

  findings.push({
    kind: 'aggregate',
    text: `Public companies hold ${units(a?.totals.holdings)} ${a?.label} worth ${usd(totalValue)} — ${a?.totals.supplyDominancePct ?? 'n/a'}% of total supply, across ${a?.totals.companyCount} tracked companies.`,
  });

  // Companies that changed their stack vs the previous snapshot.
  const movers = [];
  const prevRows = new Map((pa?.companies || []).map((c) => [c.name, c]));
  for (const c of a?.companies || []) {
    const before = prevRows.get(c.name);
    if (!before) {
      movers.push({ name: c.name, change: c.holdings, kind: 'new' });
      continue;
    }
    const d = (c.holdings ?? 0) - (before.holdings ?? 0);
    if (Math.abs(d) > 1e-8) movers.push({ name: c.name, change: d, kind: d > 0 ? 'bought' : 'sold' });
  }
  deltas.holdingMoves = movers;
  for (const m of movers.slice(0, 5)) {
    if (m.kind === 'new') {
      findings.push({ kind: 'move', text: `${m.name} appears in the snapshot ledger with ${units(Math.abs(m.change))} ${a.label}.` });
    } else {
      const verb = m.kind === 'sold' ? 'decreased' : 'increased';
      findings.push({ kind: 'move', text: `${m.name}: reported holdings ${verb} by ${units(Math.abs(m.change))} ${a.label} since the previous snapshot.` });
    }
  }

  // Insight: who is closest to / furthest from break-even.
  const withHead = (a?.companies || []).filter((c) => c.headroomPct != null);
  const underwater = withHead.filter((c) => c.headroomPct < 0).sort((x, y) => x.headroomPct - y.headroomPct);
  const thickest = withHead.slice().sort((x, y) => y.headroomPct - x.headroomPct)[0];
  const deepest = underwater[0];
  const rallyNeeded =
    deepest && deepest.breakevenPrice != null && a.priceUsd ? (deepest.breakevenPrice / a.priceUsd - 1) * 100 : null;

  if (underwater.length) {
    findings.push({
      kind: 'risk',
      text: `${underwater.length} company treasur${underwater.length === 1 ? 'y is' : 'ies are'} underwater on cost basis. Deepest: ${deepest.name} (needs ${rallyNeeded != null ? '+' + rallyNeeded.toFixed(0) : '—'}% rally just to break even).`,
    });
  }
  if (thickest && thickest.headroomPct > 0) {
    findings.push({ kind: 'cushion', text: `Thickest cushion: ${thickest.name} — ${a.label} can fall ${thickest.headroomPct.toFixed(1)}% before their stack hits cost basis.` });
  }
  const biggestLoser = (a?.companies || []).slice().sort((x, y) => (x.pnlUsd ?? 0) - (y.pnlUsd ?? 0))[0];
  const biggestWinner = (a?.companies || []).slice().sort((x, y) => (y.pnlUsd ?? 0) - (x.pnlUsd ?? 0))[0];
  if (biggestLoser && (biggestLoser.pnlUsd ?? 0) < 0) {
    findings.push({ kind: 'pnl', text: `Biggest paper loss: ${biggestLoser.name} at ${usd(biggestLoser.pnlUsd)}${biggestLoser.pnlPct != null ? ` (${pct(biggestLoser.pnlPct)})` : ''}.` });
  }
  if (biggestWinner && (biggestWinner.pnlUsd ?? 0) > 0) {
    findings.push({ kind: 'pnl', text: `Biggest paper gain: ${biggestWinner.name} at +${usd(biggestWinner.pnlUsd)}${biggestWinner.pnlPct != null ? ` (${pct(biggestWinner.pnlPct)})` : ''}.` });
  }

  const byConc = (a?.companies || []).slice().sort((x, y) => (y.concentrationPct ?? 0) - (x.concentrationPct ?? 0));
  const concentrationTop3 = byConc.slice(0, 3).reduce((s, c) => s + (c.concentrationPct ?? 0), 0);
  const cov = a?.totals?.coverage || {};
  const rated = withHead.length;
  const unrated = (a?.companies || []).filter((c) => c.costBasis === 'unreported');
  const topUnrated = unrated.slice(0, 3).map((c) => c.name).join(', ');

  const analysis = {
    established: [
      `${a?.totals.companyCount} public companies report ${units(a?.totals.holdings)} ${a?.label} worth ${usd(a?.totals.valueUsd)} — ${a?.totals.supplyDominancePct ?? 'n/a'}% of total supply at the snapshot.`,
      `${cov.reportedCount ?? 0} of ${cov.companyCount ?? 0} companies have a reported cost basis covering ${cov.valueCoveragePct ?? 'n/a'}% of tracked value; ${cov.partialCount ?? 0} partial, ${cov.unreportedCount ?? 0} unreported.`,
      rated > 0 ? `${underwater.length} of ${rated} rated treasuries sit below cost basis at the current price.` : null,
    ].filter(Boolean),
    unknown: [
      unrated.length
        ? `${unrated.length} companies (incl. ${topUnrated}${unrated.length > 3 ? '…' : ''}) report no usable entry value — unrated, never assumed cost-free.`
        : 'All tracked companies report an entry value.',
      'Differences between snapshots reflect changes in CoinGecko-reported holdings; the transactions behind them are not visible in this dataset.',
    ],
    matters: [
      deepest
        ? `Most fragile position: ${deepest.name} — needs ${rallyNeeded != null ? '+' + rallyNeeded.toFixed(0) + '%' : 'a large rally'} to break even; the stress test shows who crosses the line first in a drawdown.`
        : 'No rated company is currently underwater.',
      concentrationTop3 > 0
        ? `Ownership is concentrated: the top 3 companies control ${concentrationTop3.toFixed(1)}% of the tracked corporate ${a?.label} universe.`
        : null,
    ].filter(Boolean),
  };

  const headline = `Corporate treasuries now hold ${a?.totals.supplyDominancePct ?? 'n/a'}% of ${a?.label} supply — and the break-even map says who blinks first`;

  return { asset, label: a?.label, headline, deltas, findings, analysis };
}

function toMarkdown(briefs, dateIso) {
  const lines = [
    `# Treasury Brief — ${dateIso.slice(0, 10)}`,
    ``,
    `> Auto-generated from CoinGecko public-treasury + price data. Insight layer by Treasury Desk.`,
    ``,
    `**Provenance**`,
    ``,
    `- Primary source: CoinGecko API — /companies/public_treasury/solana + /simple/price`,
    `- Snapshot timestamp (UTC): ${dateIso}`,
    `- Primary report: SOL treasury holdings, cost basis and downside risk`,
    `- Secondary reference: BTC and ETH comparison is collapsed below`,
    `- Data completeness: see cost-basis coverage lines per asset below`,
    `- Methodology: paper P&L = current value − total entry value (CoinGecko-reported, not independently verified). Break-even price = entry value ÷ holdings. Headroom = 1 − break-even ÷ price.`,
    `- Limitations: snapshot deltas are changes in CoinGecko-reported holdings, not confirmed on-chain transactions; positions with unreported or inconsistent entry values are unrated, never assumed cost-free.`,
    ``,
  ];
  const appendBrief = (b) => {
    lines.push(`## ${b.label}`, ``, `**${b.headline}**`, ``);
    for (const f of b.findings) lines.push(`- ${f.text}`);
    if (b.analysis) {
      lines.push(``, `**What the data establishes**`, ``);
      for (const f of b.analysis.established) lines.push(`- ${f}`);
      lines.push(``, `**What remains unknown**`, ``);
      for (const f of b.analysis.unknown) lines.push(`- ${f}`);
      lines.push(``, `**Why it matters**`, ``);
      for (const f of b.analysis.matters) lines.push(`- ${f}`);
    }
    lines.push('');
  };
  const solanaBrief = briefs.find((b) => b.asset === 'solana');
  if (solanaBrief) appendBrief(solanaBrief);
  const secondaryBriefs = briefs.filter((b) => b.asset !== 'solana');
  if (secondaryBriefs.length) {
    lines.push('<details>', '<summary>Optional BTC &amp; ETH comparison (secondary)</summary>', '');
    for (const b of secondaryBriefs) appendBrief(b);
    lines.push('</details>', '');
  }
  lines.push(
    `> ${CAVEAT}`,
    `*Methodology: break-even headroom = 1 − break-even ÷ price. "Underwater" = entry value above market value. Companies with no reported entry value are unrated on cost basis. Market caps via public reference quotes; unavailable values are shown as n/a.*`
  );
  return lines.join('\n');
}

function toThread(briefs) {
  const tweets = [];
  for (const b of briefs.filter((brief) => brief.asset === 'solana')) {
    tweets.push(`🏦 Treasury Brief (${b.label})\n\n${b.headline}`);
    for (const f of b.findings.slice(1, 4)) tweets.push(`• ${f.text}`);
  }
  tweets.push('Live Solana treasury dashboard: cost basis, break-even headroom and risk analysis → Treasury Desk. Data: CoinGecko API.');
  return tweets;
}

function main() {
  const latest = readJson(path.join(dataDir, 'latest.json'), null);
  if (!latest) {
    console.error('no latest.json — run `npm run snapshot` first');
    process.exit(1);
  }
  const store = readJson(path.join(dataDir, 'snapshots.json'), { points: [] });
  const points = store.points || [];
  const prev = points.length > 1 ? points[points.length - 2] : null;

  const briefs = ['solana', 'bitcoin', 'ethereum'].map((a) => buildAssetBrief(latest, prev, a));
  const payload = { date: latest.t, generatedAt: new Date().toISOString(), caveat: CAVEAT, briefs, thread: toThread(briefs) };

  const dateKey = latest.t.slice(0, 10);
  writeFileSync(path.join(briefsDir, `${dateKey}.json`), JSON.stringify(payload, null, 2));
  writeFileSync(path.join(briefsDir, `${dateKey}.md`), toMarkdown(briefs, latest.t));
  const idx = readJson(path.join(briefsDir, 'index.json'), { dates: [] });
  writeFileSync(
    path.join(briefsDir, 'index.json'),
    JSON.stringify({ latest: `${dateKey}.json`, dates: [...new Set([dateKey, ...(idx.dates || [])])].slice(0, 30) }, null, 2)
  );
  console.log(`brief written: briefs/${dateKey}.md (+ thread)`);
}

main();