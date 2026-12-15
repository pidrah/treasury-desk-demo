/**
 * Treasury Desk test suite — pure-logic, classification, escaping, validation,
 * stress scenarios and generated-artifact integrity.
 * Run: npm test
 */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { classifyCostBasis, breakEven, headroomPct, aggregatePnl } from '../scripts/lib/costbasis.mjs';
import { pnlCellHtml, riskChip } from '../public/format.js';
import { isValidSolanaAddress, connectWalletStandard, tokenPartialWarning } from '../public/solana.js';
import { computeStress } from '../public/stress.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(path.join(root, p), 'utf8');

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${e.message}`);
  }
}

console.log('\n== HTML escaping ==');

for (const file of ['public/app.js', 'public/intelligence.js', 'public/stress.js', 'public/solana.js']) {
  test(`${file} esc() neutralizes script injection`, () => {
    const src = read(file);
    const m = src.match(/const esc = \(s\) =>[\s\S]*?replaceAll\('\\u0027', '\\u0026#39;'\);/);
    assert.ok(m, 'esc definition found');
    const esc = eval('(' + m[0].replace(/^const esc = /, '').replace(/;$/, '') + ')');
    const out = esc('<img src=x onerror="alert(1)"> & \'single\' "double"');
    assert.ok(!out.includes('<'), 'no raw <');
    assert.ok(!out.includes('>'), 'no raw >');
    assert.ok(out.includes('&lt;'), 'lt escaped to entity');
    assert.ok(out.includes('&gt;'), 'gt escaped to entity');
    assert.ok(out.includes('&amp;'), 'amp escaped to entity');
    assert.ok(out.includes('&#39;'), 'apostrophe escaped to entity');
    assert.ok(out.includes('&quot;'), 'double quote escaped to entity');
  });
}

test('charts.js escapes SVG attribute values', () => {
  const src = read('public/charts.js');
  assert.ok(src.includes("replaceAll('\\u0026', '\\u0026amp;')"), 'ampersand handled');
  assert.ok(src.includes("replaceAll('\\u003c', '\\u0026lt;')"), 'lt handled');
  assert.ok(src.includes("replaceAll('\\u0022', '\\u0026quot;')"), 'quot handled');
});

console.log('\n== Cost-basis classification ==');

test('reported: usable entry value', () => {
  const r = classifyCostBasis({ holdings: 100, entryValue: 9000, currentValue: 12000 });
  assert.equal(r.costBasis, 'reported');
  assert.equal(r.usable, true);
});

test('unreported: missing entry value is never treated as zero-cost', () => {
  const r = classifyCostBasis({ holdings: 100, entryValue: 0, currentValue: 12000 });
  assert.equal(r.costBasis, 'unreported');
  assert.equal(r.usable, false);
});

test('partial: entry value inconsistent with the position (-100% case)', () => {
  const r = classifyCostBasis({ holdings: 1000, entryValue: 5000, currentValue: 0 });
  assert.equal(r.costBasis, 'partial');
  assert.equal(r.usable, false);
});

test('partial: implausible gain (entry far below market)', () => {
  const r = classifyCostBasis({ holdings: 1000, entryValue: 100, currentValue: 500000 });
  assert.equal(r.costBasis, 'partial');
  assert.equal(r.usable, false);
});

test('n/a: no holdings', () => {
  const r = classifyCostBasis({ holdings: 0, entryValue: 100, currentValue: 100 });
  assert.equal(r.costBasis, 'n/a');
});

test('headroom: 1 − break-even ÷ price', () => {
  assert.equal(headroomPct(5000, 100, 100), 50);
  assert.equal(headroomPct(5000, 100, 40), -25);
});

test('headroom/break-even are null without usable data', () => {
  assert.equal(breakEven(0, 100), null);
  assert.equal(headroomPct(0, 100, 100), null);
});

test('aggregate P&L counts only usable positions', () => {
  const total = aggregatePnl([
    { usable: true, entryValueUsd: 100, currentValueUsd: 150 },
    { usable: false, entryValueUsd: 0, currentValueUsd: 9999 },
  ]);
  assert.equal(total, 50);
});

console.log('\n== Stress test math ==');

test('stress controls and results share the delegated update root', () => {
  const html = read('public/index.html');
  assert.match(html, /<section class="panel" id="stress" data-stress-root="solana">/);
  assert.doesNotMatch(html, /<div class="stress-controls" data-stress-root=/);
});

const fixture = [
  { name: 'Alpha', holdings: 100, entryValueUsd: 5000, currentValueUsd: 10000, pnlUsd: 5000, headroomPct: 50, breakevenPrice: 50, costBasis: 'reported' },
  { name: 'Beta', holdings: 50, entryValueUsd: 6000, currentValueUsd: 5000, pnlUsd: -1000, headroomPct: -20, breakevenPrice: 120, costBasis: 'reported' },
  { name: 'Gamma', holdings: 999, entryValueUsd: 0, currentValueUsd: 999000, pnlUsd: null, headroomPct: null, breakevenPrice: null, costBasis: 'unreported' },
  { name: 'Delta', holdings: 10, entryValueUsd: 100, currentValueUsd: 900000, pnlUsd: null, headroomPct: null, breakevenPrice: null, costBasis: 'partial' },
];

test('excludes partial and unreported positions', () => {
  const s = computeStress(fixture, 100, 100, 'SOL');
  assert.equal(s.ratedCount, 2);
  assert.equal(s.excludedCount, 2);
});

test('P&L at scenario = holdings × simPrice − entry', () => {
  const s = computeStress(fixture, 100, 50, 'SOL');
  const alpha = s.rows.find((r) => r.name === 'Alpha');
  assert.equal(alpha.simPnl, 100 * 50 - 5000);
  assert.equal(alpha.swing, alpha.simPnl - alpha.spotPnl);
});

test('underwater counts and flip boundaries', () => {
  const s = computeStress(fixture, 100, 50, 'SOL');
  assert.equal(s.underwaterSpot, 1); // Beta
  assert.equal(s.underwaterSim, 1); // Alpha is exactly at break-even (0% headroom), not underwater
  const alpha = s.rows.find((r) => r.name === 'Alpha');
  assert.equal(alpha.simHeadroom, 0);
  const beta = s.rows.find((r) => r.name === 'Beta');
  assert.ok(beta.simHeadroom < 0);
  const deeper = computeStress(fixture, 100, 40, 'SOL');
  assert.equal(deeper.underwaterSim, 2); // Alpha crosses below break-even
});

test('scene totals: -40% price on simulated aggregate', () => {
  const s = computeStress(fixture, 100, 60, 'SOL');
  assert.equal(s.simPrice, 60);
  assert.equal(s.simTotal, (100 + 50) * 60);
  assert.equal(s.curTotal, 10000 + 5000);
});

console.log('\n== Solana address validation ==');

test('accepts valid base58 addresses', () => {
  assert.ok(isValidSolanaAddress('So11111111111111111111111111111111111111112')); // wrapped SOL mint
  assert.ok(isValidSolanaAddress('11111111111111111111111111111111'));
});

test('rejects malformed or injected input', () => {
  assert.ok(!isValidSolanaAddress(''));
  assert.ok(!isValidSolanaAddress('0x1234'));
  assert.ok(!isValidSolanaAddress('<script>alert(1)</script>'));
  assert.ok(!isValidSolanaAddress('0OIl' + 'a'.repeat(40)));
  assert.ok(!isValidSolanaAddress('short'));
  assert.ok(!isValidSolanaAddress(null));
});

console.log('\n== Registry integrity ==');

test('registry stays empty and documents required fields', () => {
  const reg = JSON.parse(read('public/data/solana-treasuries.json'));
  assert.deepEqual(reg.entries, [], 'no invented addresses');
  assert.ok(reg.policy.includes('evidence'), 'policy requires independent evidence');
});

console.log('\n== Generated artifacts ==');

test('latest.json carries the new classification schema', () => {
  const d = JSON.parse(read('public/data/latest.json'));
  for (const a of ['solana', 'bitcoin', 'ethereum']) {
    const asset = d.assets[a];
    assert.ok(asset, `${a} present`);
    const c = asset.totals.coverage;
    assert.equal(typeof c.reportedCount, 'number');
    assert.equal(typeof c.partialCount, 'number');
    assert.equal(typeof c.unreportedCount, 'number');
    const sum = c.reportedCount + c.partialCount + c.unreportedCount;
    assert.ok(sum <= c.companyCount, 'classified <= total');
    for (const co of asset.companies) {
      assert.ok(['reported', 'partial', 'unreported', 'n/a'].includes(co.costBasis));
      if (co.costBasis !== 'reported') {
        assert.ok(co.headroomPct == null, 'unrated positions have no headroom');
      }
    }
  }
});

test('latest brief includes provenance, methodology and caveats', () => {
  const idx = JSON.parse(read('public/data/briefs/index.json'));
  const md = read(`public/data/briefs/${idx.latest.replace('.json', '.md')}`);
  assert.ok(md.includes('Provenance'), 'provenance block');
  assert.ok(md.includes('not confirmed on-chain transactions'), 'delta caveat');
  assert.ok(md.includes('never assumed cost-free'), 'cost-basis limitation');
  assert.ok(md.includes('What the data establishes'), 'structured analysis');
});

test('brief keeps SOL primary and BTC/ETH in a collapsed appendix', () => {
  const idx = JSON.parse(read('public/data/briefs/index.json'));
  const brief = JSON.parse(read(`public/data/briefs/${idx.latest}`));
  const md = read(`public/data/briefs/${idx.latest.replace('.json', '.md')}`);
  assert.equal(brief.briefs[0].asset, 'solana', 'SOL appears first');
  assert.deepEqual(brief.briefs.map((b) => b.asset), ['solana', 'bitcoin', 'ethereum'], 'reference data remains available');
  assert.ok(md.indexOf('## SOL') < md.indexOf('<details>'), 'SOL report precedes the collapsed comparison');
  assert.ok(md.includes('<summary>Optional BTC &amp; ETH comparison (secondary)</summary>'), 'secondary appendix is collapsed');
  assert.ok(brief.thread.every((line) => !/\b(?:BTC|ETH|Bitcoin|Ethereum)\b/i.test(line)), 'share thread stays Solana-only');
});

test('BTC/ETH UI access stays behind secondary disclosures', () => {
  const app = read('public/app.js');
  const html = read('public/index.html');
  assert.ok(app.includes('<details class="asset-more"'), 'comparison menu is a disclosure');
  assert.ok(app.includes('<details class="secondary-brief">'), 'secondary brief is collapsed');
  assert.ok(html.includes('Latest SOL Treasury Brief'), 'brief heading leads with SOL');
});

test('treasury data history and latest brief stay timestamp-aligned', () => {
  const latest = JSON.parse(read('public/data/latest.json'));
  const points = JSON.parse(read('public/data/snapshots.json')).points;
  assert.ok(Number.isFinite(Date.parse(latest.t)), 'latest timestamp is valid');
  assert.ok(points.length >= 53, 'complete recovered history is retained');
  const times = points.map((point) => Date.parse(point.t));
  assert.ok(times.every(Number.isFinite), 'all snapshot timestamps are valid');
  assert.ok(times.every((time, index) => index === 0 || time > times[index - 1]), 'snapshots are strictly chronological and unique');
  assert.equal(points.at(-1).t, latest.t, 'latest snapshot matches latest.json');

  const index = JSON.parse(read('public/data/briefs/index.json'));
  const brief = JSON.parse(read(`public/data/briefs/${index.latest}`));
  const markdown = read(`public/data/briefs/${index.latest.replace(/\.json$/, '.md')}`);
  assert.equal(brief.date, latest.t, 'latest brief references latest snapshot');
  assert.ok(markdown.includes(`- Snapshot timestamp (UTC): ${latest.t}`), 'markdown brief references latest snapshot');
});

test('snapshot totals and coverage reconcile with company records', () => {
  const points = JSON.parse(read('public/data/snapshots.json')).points;
  const round1 = (n) => Math.round(n * 10) / 10;
  for (const point of points) {
    for (const [assetId, asset] of Object.entries(point.assets)) {
      const companies = asset.companies;
      const totals = asset.totals;
      assert.equal(totals.companyCount, companies.length, `${point.t} ${assetId} companyCount`);
      const sum = (key) => companies.reduce((n, company) => n + (company[key] || 0), 0);
      assert.ok(Math.abs(sum('holdings') - totals.holdings) <= Math.max(0.0001, companies.length * 0.000051), `${point.t} ${assetId} holdings total`);
      assert.ok(Math.abs(sum('currentValueUsd') - totals.valueUsd) <= Math.max(5, companies.length * 0.51), `${point.t} ${assetId} value total`);
      assert.ok(Math.abs(sum('entryValueUsd') - totals.entryValueUsd) <= Math.max(5, companies.length * 0.51), `${point.t} ${assetId} entry total`);
      for (const company of companies) {
        if (company.costBasis === 'reported' && company.pnlUsd != null) {
          assert.ok(Math.abs(company.currentValueUsd - company.entryValueUsd - company.pnlUsd) <= 1, `${point.t} ${assetId} ${company.name} P&L`);
        }
      }
      const coverage = totals.coverage;
      if (!coverage || !companies.every((company) => company.costBasis != null)) continue; // pre-classification history
      for (const kind of ['reported', 'partial', 'unreported']) {
        const count = companies.filter((company) => company.costBasis === kind).length;
        assert.equal(coverage[`${kind}Count`], count, `${point.t} ${assetId} ${kind} coverage`);
      }
      const reported = companies.filter((company) => company.costBasis === 'reported');
      const holdingsPct = totals.holdings ? round1(reported.reduce((n, c) => n + c.holdings, 0) / totals.holdings * 100) : null;
      const valuePct = totals.valueUsd ? round1(reported.reduce((n, c) => n + c.currentValueUsd, 0) / totals.valueUsd * 100) : null;
      assert.equal(coverage.reportedHoldingsPct, holdingsPct, `${point.t} ${assetId} reported holdings coverage`);
      assert.equal(coverage.valueCoveragePct, valuePct, `${point.t} ${assetId} value coverage`);
    }
  }
});

test('all generated data JSON files parse', () => {
  const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : entry.name.endsWith('.json') ? [full] : [];
  });
  for (const file of walk(path.join(root, 'public', 'data'))) JSON.parse(readFileSync(file, 'utf8'));
});

test('builders parse cleanly', () => {
  execSync('node --check scripts/snapshot.mjs', { cwd: root });
  execSync('node --check scripts/generate-brief.mjs', { cwd: root });
});

console.log('\n== Corrective audit regressions ==');

// Item 1: Jupiter Tokens V2 + graceful rate-limit handling
test('Solana metadata uses Jupiter Tokens V2 API with 429 handling', () => {
  const src = read('public/solana.js');
  assert.ok(src.includes('https://api.jup.ag/tokens/v2/search?query='), 'Tokens V2 search endpoint');
  assert.ok(src.includes('res.status === 429'), '429 rate limit handled');
  assert.ok(!src.includes('tokens.jup.ag/token/'), 'legacy endpoint removed');
});

// Item 2: genuine Wallet Standard discovery + standard:connect, legacy fallback
test('Wallet Standard discovery is implemented (event + navigator.wallets + standard:connect)', () => {
  const src = read('public/solana.js');
  assert.ok(src.includes("addEventListener('wallet-standard:app-ready'"), 'app-ready event');
  assert.ok(src.includes('window.navigator?.wallets') || src.includes('window.navigator.wallets'), 'navigator.wallets');
  assert.ok(src.includes("wallet.features['standard:connect']"), 'standard:connect feature');
  assert.ok(src.includes('detectLegacyProvider'), 'legacy fallback retained');
});

// Item 3: Token-2022 support
test('token accounts cover both SPL Token and Token-2022 programs', () => {
  const src = read('public/solana.js');
  assert.ok(src.includes("const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'"), 'Token-2022 program id');
  assert.ok(src.includes("rpc('getTokenAccountsByOwner', [address, { programId: TOKEN_2022_PROGRAM }"), 'queried');
  assert.ok(src.includes('[...(splRes.value || []), ...(spl2022Res.value || [])]'), 'results merged');
});

// Item 4: aggregate P&L restricted to reported cost basis
test('aggregate P&L uses only reported-basis companies (both KPI renderers)', () => {
  const src = read('public/app.js');
  const matches = src.match(/const aggPnl = a\.companies\.reduce/g) || [];
  assert.equal(matches.length, 0, 'no unfiltered aggregate P&L remains');
  assert.ok(src.includes("const rated = a.companies.filter((c) => c.costBasis === 'reported');"), 'reported filter present');
  assert.equal((src.match(/const rated = a\.companies\.filter\(\(c\) => c\.costBasis === 'reported'\);/g) || []).length, 2, 'both renderers filtered');
});

// Item 5: table heading matches the displayed value (break-even, not cost basis)
test('company table heading is "Break-even", matching the column content', () => {
  const html = read('public/index.html');
  assert.ok(html.includes('<th>Break-even</th>'), 'index.html heading fixed');
  assert.ok(!html.includes('<th>Cost basis</th><th>Value</th>'), 'mislabeled heading removed');
  const app = read('public/app.js');
  assert.ok(app.includes('<th>Break-even</th><th>Value</th>'), 'combined view heading fixed');
});

// Item 6: RPC automatic failover with manual override
test('RPC layer rotates endpoints on failure (failover)', () => {
  const src = read('public/solana.js');
  assert.ok(src.includes('rpcIndex = (rpcIndex + 1) % RPCS.length'), 'rotation on repeated failure');
  assert.ok(src.includes('const attempts = RPCS.length * 2;'), 'tries each endpoint');
  const html = read('public/index.html');
  assert.ok(html.includes('automatic failover'), 'UI label states failover behavior');
});

// Item 7: defensible plausibility thresholds — genuine extreme returns survive
test('plausibility rule keeps genuine extreme returns as reported', () => {
  assert.equal(classifyCostBasis({ holdings: 10, entryValue: 1000, currentValue: 11000 }).costBasis, 'reported'); // +1000%
  assert.equal(classifyCostBasis({ holdings: 10, entryValue: 1000, currentValue: 50 }).costBasis, 'reported'); // -95%
  assert.equal(classifyCostBasis({ holdings: 10, entryValue: 1000, currentValue: 100 }).costBasis, 'reported'); // -90%
});
test('plausibility rule flags only internally inconsistent data as partial', () => {
  assert.equal(classifyCostBasis({ holdings: 1000, entryValue: 5000, currentValue: 0 }).costBasis, 'partial'); // >=99% loss
  assert.equal(classifyCostBasis({ holdings: 1000, entryValue: 100, currentValue: 500000 }).costBasis, 'partial'); // stub entry <0.1%
});

// Item 8 spot-check: fresh data honors the schema with the new rule
test('live snapshot schema intact after corrective pass', () => {
  const d = JSON.parse(read('public/data/latest.json'));
  const c = d.assets.solana.totals.coverage;
  assert.ok(c.reportedCount + c.partialCount + c.unreportedCount <= c.companyCount);
  assert.ok(d.assets.solana.companies.every((co) => co.costBasis !== 'partial' || co.headroomPct == null));
});

console.log('\n== Final-audit behavioral regressions ==');

// 1 — Null P&L renders as an em dash, never "+$0".
test('null P&L renders as em dash (not +$0)', () => {
  const cell = pnlCellHtml({ pnlUsd: null });
  assert.ok(cell.includes('—'), 'em dash shown');
  assert.ok(!cell.includes('+$'), 'no plus sign');
  assert.ok(!cell.includes('up') && !cell.includes('down'), 'no directional styling on unknown values');
});

// 2 — Undefined P&L also renders as unknown.
test('undefined P&L renders as em dash', () => {
  const cell = pnlCellHtml({ pnlUsd: undefined });
  assert.ok(cell.includes('—'));
  const empty = pnlCellHtml({});
  assert.ok(empty.includes('—'), 'missing field is unknown, not zero');
});

// 3 — Positive P&L keeps positive formatting.
test('positive P&L keeps green positive formatting', () => {
  const cell = pnlCellHtml({ pnlUsd: 5000000, pnlPct: 12.5 });
  assert.ok(cell.includes('class="num up"'), 'up styling kept');
  assert.ok(cell.includes('+$5.0M'), 'amount formatted');
  assert.ok(cell.includes('+12.5%'), 'percentage formatted');
});

// 4 — Negative P&L keeps negative formatting.
test('negative P&L keeps red negative formatting', () => {
  const cell = pnlCellHtml({ pnlUsd: -13430645223, pnlPct: -20.9 });
  assert.ok(cell.includes('class="num down"'), 'down styling kept');
  assert.ok(cell.includes('\u2212$13.4B'), 'minus sign used (not hyphen)');
  assert.ok(cell.includes('\u221220.9%'), 'negative percentage');
});

// 5 — partial classification reachable and correctly labeled.
test('partial cost basis → PARTIAL BASIS', () => {
  const chip = riskChip({ costBasis: 'partial', headroomPct: null });
  assert.equal(chip.label, 'PARTIAL BASIS');
  assert.equal(chip.cls, 'unrated');
});

// 6 — unreported classification.
test('unreported cost basis → NO COST BASIS', () => {
  const chip = riskChip({ costBasis: 'unreported', headroomPct: null });
  assert.equal(chip.label, 'NO COST BASIS');
});

// 6b — rated positions keep the graded scale.
test('reported positions keep graded risk labels', () => {
  assert.equal(riskChip({ costBasis: 'reported', headroomPct: -50 }).label, 'SEVERE');
  assert.equal(riskChip({ costBasis: 'reported', headroomPct: -5 }).label, 'UNDERWATER');
  assert.equal(riskChip({ costBasis: 'reported', headroomPct: 10 }).label, 'THIN CUSHION');
  assert.equal(riskChip({ costBasis: 'reported', headroomPct: 60 }).label, 'HEALTHY');
});

// 7 — Wallet Standard picks a Solana-compatible account, not blindly the first.
test('Wallet Standard selects the Solana account (not accounts[0])', async () => {
  const wallet = {
    features: {
      'standard:connect': {
        connect: async () => ({
          accounts: [
            { address: 'ETH_ADDR_first', chains: ['eip155:1'] },
            { address: 'SOL_ADDR_second', chains: ['solana:mainnet'] },
          ],
        }),
      },
    },
  };
  const addr = await connectWalletStandard(wallet);
  assert.equal(addr, 'SOL_ADDR_second', 'skips the non-Solana first account');
});

// 8 — Wallet Standard fails clearly when no Solana account exists.
test('Wallet Standard rejects wallets without a Solana account', async () => {
  const wallet = {
    features: {
      'standard:connect': {
        connect: async () => ({ accounts: [{ address: 'ETH_ONLY', chains: ['eip155:1', 'bip122:...'] }] }),
      },
    },
  };
  await assert.rejects(() => connectWalletStandard(wallet), /no Solana-compatible account/, 'clear error');
});

// 8b — handles wallets that return no accounts at all.
test('Wallet Standard handles empty account lists', async () => {
  const wallet = { features: { 'standard:connect': { connect: async () => ({ accounts: [] }) } } };
  await assert.rejects(() => connectWalletStandard(wallet), /no accounts/, 'clear error');
});

// 9 — Token-2022 failures surface as partial results, not silent empties.
test('failed token query → partial warning (not silent complete)', () => {
  const warning = tokenPartialWarning({ partial: true, programStatus: { splFailed: false, spl2022Failed: true } });
  assert.ok(warning.includes('Partial results'), 'warning surfaced');
  assert.ok(warning.includes('Token-2022'), 'names the failed program');
  const none = tokenPartialWarning({ partial: false, programStatus: { splFailed: false, spl2022Failed: false } });
  assert.equal(none, '', 'no warning when queries succeeded');
  assert.ok(!none.includes('Partial'), 'complete results not flagged');
});

// 9b — genuine empty balances produce no partial warning.
test('genuinely empty wallet produces no partial warning', () => {
  const data = { partial: false, programStatus: { splFailed: false, spl2022Failed: false }, tokens: { value: [] } };
  assert.equal(tokenPartialWarning(data), '');
});

console.log('\n== Data integrity guards ==');

// latest.json must be the newest ledger point — never an older rollback.
test('latest.json equals the newest snapshot point (dashboard reads newest data)', () => {
  const latest = JSON.parse(read('public/data/latest.json'));
  const snaps = JSON.parse(read('public/data/snapshots.json'));
  assert.ok(snaps.points.length >= 2, 'history preserved');
  const newest = snaps.points[snaps.points.length - 1].t;
  assert.equal(latest.t, newest, 'latest must be the newest ledger point');
});

// The Treasury Brief must describe the same snapshot the dashboard renders.
test('latest Treasury Brief matches the dashboard snapshot timestamp', () => {
  const latestT = JSON.parse(read('public/data/latest.json')).t;
  const idx = JSON.parse(read('public/data/briefs/index.json'));
  const brief = JSON.parse(read(`public/data/briefs/${idx.latest}`));
  assert.equal(brief.date, latestT, 'brief date == latest snapshot time');
});

// Pipeline health: data must not be stale (guards silent refresh failures).
test('snapshot is fresh (< 48h old)', () => {
  const t = new Date(JSON.parse(read('public/data/latest.json')).t).getTime();
  const ageHours = (Date.now() - t) / 3600000;
  assert.ok(ageHours < 48, `snapshot is ${ageHours.toFixed(1)}h old`);
});

test('refresh workflow serializes runs and fails after exhausted retries', () => {
  const workflow = read('.github/workflows/refresh.yml');
  assert.ok(workflow.includes('group: treasury-refresh'), 'refresh runs share a concurrency group');
  assert.ok(workflow.includes('if npm run snapshot; then'), 'successful snapshot exits retry loop');
  assert.ok(workflow.includes('snapshot failed after 3 attempts'), 'exhausted retries are reported');
  assert.ok(workflow.includes('exit 1'), 'failed snapshots stop brief generation and publishing');
});

// Rollback guard: the working tree must not carry data older than HEAD.
// This is the regression that shipped 22:08 data over a 23:00 parent.
test('data does not roll back vs the previous commit (when git history is available)', () => {
  let prevRaw;
  try {
    prevRaw = execSync('git show HEAD:public/data/latest.json', { cwd: root, stdio: ['pipe', 'pipe', 'pipe'] }).toString();
  } catch {
    return; // no git history (fresh clone) — equality guards above still apply
  }
  const prevT = JSON.parse(prevRaw).t;
  const curT = JSON.parse(read('public/data/latest.json')).t;
  assert.ok(new Date(curT) >= new Date(prevT), `data rolled back: HEAD=${prevT} tree=${curT}`);
});

console.log(`\n== Result: ${passed} passed, ${failed} failed ==\n`);
if (failed) process.exit(1);
