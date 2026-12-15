import { lineChart, donut, headroomChart, fmtUSD, fmtNum, PALETTE } from './charts.js';
import { drawShareCard, downloadCanvas } from './cards.js';
import { renderIntelligence } from './intelligence.js';
import { initStress, updateStress, stressShellHtml } from './stress.js';
import { initSolana } from './solana.js';
import { pnlCellHtml, riskChip } from './format.js';

// SOL is the primary asset; BTC and ETH remain optional reference data.
const TABS = [
  { id: 'solana', label: 'SOL', flag: '◎', title: 'SOL treasuries', assets: ['solana'] },
  { id: 'btc_eth', label: 'BTC & ETH comparison', flag: '₿Ξ', title: 'Optional BTC & ETH comparison', assets: ['bitcoin', 'ethereum'] },
];
const state = { asset: 'solana', latest: null, snapshots: null, brief: null, cardIdx: 0 };
window.__tdAsset = 'solana';
const CAVEAT_TEXT = 'Snapshot deltas reflect changes in CoinGecko-reported holdings between snapshots — not confirmed on-chain transactions. Companies without a reported entry value are unrated on cost basis.';

const $ = (sel) => document.querySelector(sel);
// HTML-escape for any value interpolated into innerHTML. Entities are built
// from \u escapes so the source contains no literal entity strings.
const esc = (s) =>
  String(s ?? '')
    .replaceAll('\u0026', '\u0026amp;')
    .replaceAll('\u003c', '\u0026lt;')
    .replaceAll('\u003e', '\u0026gt;')
    .replaceAll('\u0022', '\u0026quot;')
    .replaceAll('\u0027', '\u0026#39;');

async function load() {
  const [latest, snaps, briefIdx] = await Promise.all([
    fetch('data/latest.json').then((r) => (r.ok ? r.json() : null)),
    fetch('data/snapshots.json').then((r) => (r.ok ? r.json() : null)),
    fetch('data/briefs/index.json').then((r) => (r.ok ? r.json() : null)),
  ]);
  if (!latest) throw new Error('No data yet — run `npm run update` to pull the first snapshot from the CoinGecko API.');
  state.latest = latest;
  state.snapshots = snaps;
  if (briefIdx?.latest) {
    state.brief = await fetch(`data/briefs/${briefIdx.latest}`).then((r) => (r.ok ? r.json() : null));
    state.briefsIndex = briefIdx;
  }
}

function flagFor(country) {
  if (!country || country.length !== 2) return '';
  return String.fromCodePoint(...[...country.toUpperCase()].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65)) + ' ';
}

// riskChip + pnlCellHtml are imported from ./format.js (pure, unit-tested).

function renderTabs() {
  const [primary, comparison] = TABS;
  $('#asset-tabs').innerHTML = `
    <button class="tab ${state.asset === primary.id ? 'active' : ''}" data-asset="${primary.id}">${primary.flag} SOL treasuries</button>
    <details class="asset-more" ${state.asset === comparison.id ? 'open' : ''}>
      <summary>Reference markets</summary>
      <button class="tab tab-secondary ${state.asset === comparison.id ? 'active' : ''}" data-asset="${comparison.id}">${comparison.flag} ${comparison.label}</button>
    </details>`;
  document.querySelectorAll('#asset-tabs .tab').forEach((b) =>
    b.addEventListener('click', () => {
      state.asset = b.dataset.asset;
      render();
    })
  );
}

function renderKpis(a) {
  const t = a.totals;
  const rated = a.companies.filter((c) => c.costBasis === 'reported');
  const aggPnl = rated.reduce((s, c) => s + (c.pnlUsd ?? 0), 0);
  const aggEntry = rated.reduce((s, c) => s + (c.entryValueUsd ?? 0), 0);
  const aggPnlPct = aggEntry > 0 ? (aggPnl / aggEntry) * 100 : null;
  const cov = t.coverage || {};
  const underwater = a.companies.filter((c) => (c.headroomPct ?? 0) < 0).length;
  const price = a.priceUsd;
  const cards = [
    { label: `${a.label} held`, value: fmtNum(t.holdings), sub: `${t.companyCount} public companies` },
    { label: 'Treasury value', value: fmtUSD(t.valueUsd), sub: `${t.supplyDominancePct ?? '–'}% of total ${a.label} supply` },
    { label: 'Spot price', value: price ? `$${fmtNum(price)}` : '–', sub: 'CoinGecko simple price' },
    { label: 'Cost-basis coverage', value: `${cov.reportedCount ?? 0}/${cov.companyCount ?? 0}`, sub: `${cov.valueCoveragePct ?? '–'}% of tracked value has a usable entry value` },
    { label: 'Aggregate paper P&L', value: `${aggPnl >= 0 ? '+' : '−'}${fmtUSD(Math.abs(aggPnl))}`, sub: rated.length ? `${rated.length} reported-basis companies only` : 'no rated companies', cls: aggPnl >= 0 ? 'up' : 'down' },
    { label: 'Underwater treasuries', value: String(underwater), sub: `of ${a.companies.length} tracked (rated only)` },
  ];
  $('#kpis').innerHTML = cards
    .map((k) => `<div class="kpi"><div class="label">${esc(k.label)}</div><div class="value ${k.cls || ''}">${esc(k.value)}</div><div class="sub">${esc(k.sub)}</div></div>`)
    .join('');
}

function renderTable(a) {
  const tb = document.querySelector('#companies-table tbody');
  if (!a.companies.length) {
    tb.innerHTML = `<tr><td colspan="9" class="empty">No treasury data for this asset.</td></tr>`;
    return;
  }
  tb.innerHTML = a.companies
    .map(
      (c, i) => `<tr>
        <td class="num">${i + 1}</td>
        <td><span class="company-name">${flagFor(c.country)}${esc(c.name)}</span><span class="company-sym">${esc(c.symbol || '')}</span><span class="cb cb-${c.costBasis}" title="${c.costBasis === 'reported' ? 'Reported cost basis: entry value present in CoinGecko data (reported, not independently verified)' : c.costBasis === 'partial' ? 'Partial cost basis: reported entry value inconsistent with the position — risk metrics suppressed' : 'Unreported cost basis: no usable entry value — unrated'}"></span></td>
        <td class="num">${fmtNum(c.holdings)}</td>
        <td class="num">${c.pctSupply != null ? c.pctSupply.toFixed(3) + '%' : '–'}</td>
        <td class="num">${c.breakevenPrice != null ? '$' + fmtNum(c.breakevenPrice) : '–'}</td>
        <td class="num">${fmtUSD(c.currentValueUsd)}</td>
        ${pnlCellHtml(c)}
        <td class="num ${c.headroomPct >= 0 ? 'up' : 'down'}">${c.headroomPct != null ? (c.headroomPct >= 0 ? '+' : '−') + Math.abs(c.headroomPct).toFixed(1) + '%' : '–'}</td>
        <td><span class="chip ${riskChip(c).cls}">${riskChip(c).label}</span></td>
      </tr>`
    )
    .join('');
}

function renderDonut(a) {
  const top = a.companies.slice(0, 6);
  const rest = a.companies.slice(6).reduce((s, c) => s + (c.holdings ?? 0), 0);
  const items = [...top.map((c) => ({ label: c.name, value: c.holdings ?? 0 }))];
  if (rest > 0) items.push({ label: `Others (${a.companies.length - 6})`, value: rest });
  $('#donut').innerHTML = donut(items);
  $('#donut-legend').innerHTML = items
    .map((it, i) => {
      const pct = ((it.value / items.reduce((s, x) => s + x.value, 0)) * 100).toFixed(1);
      return `<li><span class="dot" style="background:${PALETTE[i % PALETTE.length]}"></span>${esc(it.label)}<span class="lv">${pct}%</span></li>`;
    })
    .join('');
}

function renderHistory() {
  const pts = state.snapshots?.points || [];
  const values = pts.map((p) => ({ t: p.t, y: p.assets?.[state.asset]?.totals?.valueUsd ?? null }));
  const units = pts.map((p) => ({ t: p.t, y: p.assets?.[state.asset]?.totals?.holdings ?? null }));
  $('#history-chart').innerHTML = lineChart(values);
  $('#history-holdings').innerHTML = lineChart(units, '#38bdf8');
}

function renderHeadroom(a) {
  const rows = a.companies.filter((c) => c.headroomPct != null).slice(0, 8);
  $('#headroom-chart').innerHTML = headroomChart(rows);
}

function renderFootnotes(a) {
  const t = new Date(state.latest.t).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
  const pts = state.snapshots?.points || [];
  const cov = a.totals.coverage || {};
  const set = (sel, text) => {
    const el = document.querySelector(sel);
    if (el) el.textContent = text;
  };
  set('#fn-table', `Source: CoinGecko API — public-company treasury holdings, snapshot of ${t}. Dot markers: green = reported cost basis, amber = partial (inconsistent entry data), grey = unreported (unrated). Snapshot deltas reflect reported holdings, not confirmed transactions.`);
  set('#fn-donut', `Share of ${fmtNum(a.totals.holdings)} ${a.label} across ${a.companies.length} public-company treasuries (CoinGecko public-treasury endpoint). Concentration = share of the tracked corporate ${a.label} universe.`);
  set('#fn-history', `Top: total USD value of holdings. Bottom: total tokens held — the two diverge whenever price moves without a holdings change. Source: Treasury Desk snapshot ledger — ${pts.length} snapshots, first from ${pts.length ? new Date(pts[0].t).toLocaleDateString('en-US') : '–'}, refresh scheduled every 30 minutes; API or runner failures can delay updates.`);
  set('#fn-headroom', `Headroom = 1 − break-even ÷ spot price. Negative = below cost basis. Spot at snapshot: $${fmtNum(a.priceUsd)}. Companies with unreported entry values are excluded, not zero-rated.`);
  set('#fn-coverage', `Cost-basis coverage: ${cov.reportedCount ?? 0} reported, ${cov.partialCount ?? 0} partial, ${cov.unreportedCount ?? 0} unreported of ${cov.companyCount ?? 0} companies — ${cov.reportedHoldingsPct ?? '–'}% of tracked holdings, ${cov.valueCoveragePct ?? '–'}% of tracked value. The remainder are unrated, never assumed cost-free.`);
}

function renderBrief() {
  const b = state.brief;
  const box = $('#brief-body');
  if (!b) {
    box.innerHTML = '<p class="empty">No brief yet — generated automatically with every snapshot.</p>';
    return;
  }
  const briefs = Array.isArray(b.briefs) ? b.briefs : [];
  const solanaBrief = briefs.find((ab) => ab.asset === 'solana');
  const otherBriefs = briefs.filter((ab) => ab.asset !== 'solana');
  const assetBriefHtml = (ab) => `
    <div class="b-asset"><h3>${esc(ab.label)}</h3><p style="margin:2px 0 4px;font-weight:600">${esc(ab.headline)}</p><ul>${ab.findings
      .map((f) => `<li>${esc(f.text)}</li>`)
      .join('')}</ul>
      ${
        ab.analysis
          ? `<p style="margin:8px 0 2px;font-weight:600;color:var(--accent2)">What the data establishes</p><ul>${ab.analysis.established
              .map((f) => `<li>${esc(f)}</li>`)
              .join('')}</ul>` +
            `<p style="margin:8px 0 2px;font-weight:600;color:var(--warn)">What remains unknown</p><ul>${ab.analysis.unknown
              .map((f) => `<li>${esc(f)}</li>`)
              .join('')}</ul>` +
            `<p style="margin:8px 0 2px;font-weight:600;color:var(--up)">Why it matters</p><ul>${ab.analysis.matters
              .map((f) => `<li>${esc(f)}</li>`)
              .join('')}</ul>`
          : ''
      }
    </div>`;
  box.innerHTML =
    `<h3 style="margin:0 0 4px">${new Date(b.date).toLocaleString('en-US', { dateStyle: 'full', timeStyle: 'short' })}</h3>` +
    `<p class="fn-note" style="margin:0 0 10px">${esc(b.caveat || CAVEAT_TEXT)}</p>` +
    (solanaBrief ? assetBriefHtml(solanaBrief) : '<p class="empty">No SOL brief available for this snapshot.</p>') +
    (otherBriefs.length
      ? `<details class="secondary-brief"><summary>Optional BTC &amp; ETH reference</summary>${otherBriefs.map(assetBriefHtml).join('')}</details>`
      : '') +
    '<p class="fn-note" style="margin-top:16px">Methodology: paper P&L = current value − total entry value (as reported by CoinGecko’s public-treasury endpoint). Break-even price = entry value ÷ holdings. Headroom = 1 − break-even ÷ price — the price decline a treasury can absorb before going underwater; negative = below cost basis.</p>';

  const idx = state.briefsIndex || { latest: '', dates: [] };
  $('#brief-md').href = `data/briefs/${b.date.slice(0, 10)}.md`;
  $('#brief-archive').innerHTML = idx.dates
    .map((d) => `<li><a href="data/briefs/${d}.md" target="_blank" rel="noopener">${d}</a></li>`)
    .join('');

  $('#copy-thread').onclick = async () => {
    try {
      await navigator.clipboard.writeText((b.thread || []).join('\n\n———\n\n'));
      $('#copy-thread').textContent = 'Copied ✓';
      $('#copy-thread').classList.add('copied');
      setTimeout(() => {
        $('#copy-thread').textContent = 'Copy Solana thread';
        $('#copy-thread').classList.remove('copied');
      }, 2000);
    } catch {
      $('#copy-thread').textContent = ' Clipboard blocked';
    }
  };
}

function cardStats() {
  const a = state.latest.assets[state.asset === 'btc_eth' ? 'solana' : state.asset];
  const opts = [
    { label: `% of ${a.label} supply held by public companies`, stat: `${a.totals.supplyDominancePct ?? '–'}%`, caption: `${a.totals.companyCount} companies on balance sheets — tracked live on Treasury Desk.` },
    { label: `Corporate treasuries now hold`, stat: fmtNum(a.totals.holdings) + ' ' + a.label, caption: `Worth ${fmtUSD(a.totals.valueUsd)} at $${fmtNum(a.priceUsd)} spot.` },
    {
      label: 'Thickest break-even cushion',
      stat: (() => {
        const best = a.companies.filter((c) => c.headroomPct != null).sort((x, y) => y.headroomPct - x.headroomPct)[0];
        return best ? `${best.headroomPct.toFixed(0)}%` : '–';
      })(),
      caption: (() => {
        const best = a.companies.filter((c) => c.headroomPct != null).sort((x, y) => y.headroomPct - x.headroomPct)[0];
        return best ? `${best.name} can absorb a ${best.headroomPct.toFixed(0)}% price drop before underwater.` : '';
      })(),
    },
    {
      label: 'Underwater treasuries right now',
      stat: String(a.companies.filter((c) => (c.headroomPct ?? 0) < 0).length),
      caption: `Public companies holding ${a.label} below their average cost basis.`,
    },
  ];
  return opts;
}

function renderCard() {
  const opts = cardStats();
  const s = opts[state.cardIdx % opts.length];
  drawShareCard($('#share-canvas'), s);
}

function wireShareButtons() {
  $('#regen-card').addEventListener('click', () => {
    state.cardIdx += 1;
    renderCard();
  });
  $('#download-card').addEventListener('click', () => {
    downloadCanvas($('#share-canvas'), `treasury-desk-${state.asset}-card.png`);
  });
}

function renderKpiCardsInto(root, a) {
  const t = a.totals;
  const rated = a.companies.filter((c) => c.costBasis === 'reported');
  const aggPnl = rated.reduce((s, c) => s + (c.pnlUsd ?? 0), 0);
  const aggEntry = rated.reduce((s, c) => s + (c.entryValueUsd ?? 0), 0);
  const aggPnlPct = aggEntry > 0 ? (aggPnl / aggEntry) * 100 : null;
  const cov = t.coverage || {};
  const underwater = a.companies.filter((c) => (c.headroomPct ?? 0) < 0).length;
  const top3 = [...a.companies].sort((x, y) => (y.concentrationPct ?? 0) - (x.concentrationPct ?? 0)).slice(0, 3);
  const top3Share = top3.reduce((s, c) => s + (c.concentrationPct ?? 0), 0);
  const cards = [
    { label: `${a.label} held`, value: fmtNum(t.holdings), sub: `${t.companyCount} public companies` },
    { label: 'Treasury value', value: fmtUSD(t.valueUsd), sub: `${t.supplyDominancePct ?? '–'}% of total ${a.label} supply` },
    { label: 'Top-3 concentration', value: `${top3Share.toFixed(1)}%`, sub: `of tracked corporate ${a.label}` },
    { label: 'Cost-basis coverage', value: `${cov.reportedCount ?? 0}/${cov.companyCount ?? 0}`, sub: `${cov.valueCoveragePct ?? '–'}% of tracked value has a usable entry value` },
    { label: 'Aggregate paper P&L', value: `${aggPnl >= 0 ? '+' : '−'}${fmtUSD(Math.abs(aggPnl))}`, sub: rated.length ? `${aggPnlPct == null ? '' : `${aggPnlPct >= 0 ? '+' : '−'}${Math.abs(aggPnlPct).toFixed(1)}% · `}${rated.length} reported-basis companies only` : 'no rated companies', cls: aggPnl >= 0 ? 'up' : 'down' },
    { label: 'Underwater treasuries', value: String(underwater), sub: `of ${a.companies.length} tracked (rated only)` },
  ];
  root.innerHTML = cards
    .map((k) => `<div class="kpi"><div class="label">${esc(k.label)}</div><div class="value ${k.cls || ''}">${esc(k.value)}</div><div class="sub">${esc(k.sub)}</div></div>`)
    .join('');
}

function companyRowsHtml(a) {
  if (!a.companies.length) return '<tr><td colspan="9" class="empty">No treasury data for this asset.</td></tr>';
  return a.companies
    .map(
      (c, i) => `<tr>
        <td class="num">${i + 1}</td>
        <td><span class="company-name">${flagFor(c.country)}${esc(c.name)}</span><span class="company-sym">${esc(c.symbol || '')}</span><span class="cb cb-${c.costBasis}" title="${c.costBasis === 'reported' ? 'Reported cost basis: entry value present in CoinGecko data (reported, not independently verified)' : c.costBasis === 'partial' ? 'Partial cost basis: reported entry value inconsistent with the position — risk metrics suppressed' : 'Unreported cost basis: no usable entry value — unrated'}"></span></td>
        <td class="num">${fmtNum(c.holdings)}</td>
        <td class="num">${c.pctSupply != null ? c.pctSupply.toFixed(3) + '%' : '–'}</td>
        <td class="num">${c.breakevenPrice != null ? '$' + fmtNum(c.breakevenPrice) : '–'}</td>
        <td class="num">${fmtUSD(c.currentValueUsd)}</td>
        ${pnlCellHtml(c)}
        <td class="num ${c.headroomPct >= 0 ? 'up' : 'down'}">${c.headroomPct != null ? (c.headroomPct >= 0 ? '+' : '−') + Math.abs(c.headroomPct).toFixed(1) + '%' : '–'}</td>
        <td><span class="chip ${riskChip(c).cls}">${riskChip(c).label}</span></td>
      </tr>`
    )
    .join('');
}

function assetFlag(id) {
  return { solana: '◎', bitcoin: '₿', ethereum: 'Ξ' }[id] || '';
}

function renderCombined() {
  const sol = state.latest.assets.solana;
  const comb = $('#combined-view');
  const ids = ['bitcoin', 'ethereum'];
  comb.innerHTML = ids
    .map((id) => {
      const a = state.latest.assets[id];
      if (!a) return '';
      return `
    <section class="panel" data-asset="${id}">
      <div class="panel-head"><h2>${assetFlag(id)} ${id.toUpperCase()} treasury — comparison view</h2>
      <p class="panel-sub">Secondary context alongside the SOL-first terminal. Same metrics, same sources; SOL remains the primary asset (${sol ? `${fmtNum(sol.totals.holdings)} SOL across ${sol.totals.companyCount} companies` : ''}).</p></div>
      <div class="kpis" data-kpis></div>
      <div class="panel-grid">
        <div class="panel">
          <div class="panel-head"><h2>Company treasuries</h2><p class="panel-sub">Ranked by current value</p></div>
          <div class="table-wrap"><table><thead><tr><th>#</th><th>Company</th><th>Holdings</th><th>% Supply</th><th>Break-even</th><th>Value</th><th>Paper P&L</th><th>Headroom</th><th>Risk</th></tr></thead><tbody data-rows></tbody></table></div>
          <p class="fn-note" data-fn-table></p>
        </div>
        <div class="panel">
          <div class="panel-head"><h2>Who owns the stack</h2></div>
          <div data-donut></div>
          <ul class="legend" data-legend></ul>
          <p class="fn-note" data-fn-donut></p>
        </div>
      </div>
      <div class="panel-grid">
        <div class="panel">
          <div class="panel-head"><h2>Balance sheet & headroom</h2><p class="panel-sub">Top: USD value · Bottom: tokens held</p></div>
          <div data-hist-value></div>
          <div data-hist-units style="margin-top:10px"></div>
          <div data-headroom style="margin-top:10px"></div>
          <p class="fn-note" data-fn-history></p>
        </div>
        <div class="panel">
          <div class="panel-head"><h2>Concentration ranking</h2><p class="panel-sub">Share of tracked corporate ${id} universe</p></div>
          <div class="table-wrap"><table><thead><tr><th>#</th><th>Company</th><th>Share</th><th>Cost basis</th></tr></thead><tbody data-conc></tbody></table></div>
          <p class="fn-note" data-fn-conc></p>
        </div>
      </div>
      <div class="panel" data-stress-root="${id}"></div>
    </section>`;
    })
    .join('');

  for (const id of ids) {
    const root = comb.querySelector(`[data-asset="${id}"]`);
    if (!root) continue;
    const a = state.latest.assets[id];
    renderKpiCardsInto(root.querySelector('[data-kpis]'), a);
    root.querySelector('[data-rows]').innerHTML = companyRowsHtml(a);
    const pts = state.snapshots?.points || [];
    const values = pts.map((p) => ({ t: p.t, y: p.assets?.[id]?.totals?.valueUsd ?? null }));
    const units = pts.map((p) => ({ t: p.t, y: p.assets?.[id]?.totals?.holdings ?? null }));
    root.querySelector('[data-hist-value]').innerHTML = lineChart(values);
    root.querySelector('[data-hist-units]').innerHTML = lineChart(units, '#38bdf8');
    root.querySelector('[data-headroom]').innerHTML = headroomChart(a.companies.filter((c) => c.headroomPct != null).slice(0, 6));

    const top = a.companies
      .slice(0, 5)
      .map(
        (c, i) =>
          `<tr><td class="num">${i + 1}</td><td>${flagFor(c.country)}${esc(c.name)}</td><td class="num">${(c.concentrationPct ?? 0).toFixed(2)}%</td><td>${c.costBasis}</td></tr>`
      );
    const rest = a.companies.slice(5).reduce((s, c) => s + (c.holdings ?? 0), 0);
    const items = [...a.companies.slice(0, 6).map((c) => ({ label: c.name, value: c.holdings ?? 0 }))];
    if (rest > 0) items.push({ label: `Others (${a.companies.length - 6})`, value: rest });
    root.querySelector('[data-donut]').innerHTML = donut(items);
    root.querySelector('[data-legend]').innerHTML = items
      .map(
        (it, i) =>
          `<li><span class="dot" style="background:${PALETTE[i % PALETTE.length]}"></span>${esc(it.label)}<span class="lv">${((it.value / items.reduce((s, x) => s + x.value, 0)) * 100).toFixed(1)}%</span></li>`
      )
      .join('');
    root.querySelector('[data-conc]').innerHTML = top.join('');
    const cov = a.totals.coverage || {};
    const t = new Date(state.latest.t).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
    root.querySelector('[data-fn-table]').textContent = `Source: CoinGecko API — public-company treasury holdings, snapshot of ${t}. Dot markers: green = reported cost basis, amber = partial (inconsistent entry data), grey = unreported (unrated).`;
    root.querySelector('[data-fn-donut]').textContent = `Share of ${fmtNum(a.totals.holdings)} ${a.label} across ${a.companies.length} public-company treasuries (CoinGecko public-treasury endpoint).`;
    root.querySelector('[data-fn-history]').textContent = `Top: USD value of holdings. Bottom: tokens held. Source: Treasury Desk snapshot ledger (${pts.length} snapshots; refresh scheduled every 30 minutes, API/runner failures may delay updates). Headroom = 1 − break-even ÷ spot; spot $${fmtNum(a.priceUsd)}.`;
    root.querySelector('[data-fn-conc]').textContent = `Cost-basis coverage: ${cov.reportedCount ?? 0} reported of ${cov.companyCount ?? 0} companies (${cov.valueCoveragePct ?? '–'}% of tracked value). Remainder partial or unreported — excluded from risk metrics, never assumed cost-free.`;
    root.querySelector('[data-stress-root]').innerHTML = stressShellHtml(id, a);
    updateStress(id, root.querySelector('[data-stress-root]'));
  }
}

function render() {
  renderTabs();
  if (!state.latest) return;
  const isCombined = state.asset === 'btc_eth';
  const a = state.latest.assets[isCombined ? 'solana' : state.asset];
  if (!a || !a.companies) {
    $('#alert').classList.remove('hidden');
    $('#alert').textContent = 'No treasury data in the latest snapshot.';
    return;
  }
  $('#alert').classList.add('hidden');
  $('#updated').textContent = `snapshot ${new Date(state.latest.t).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })} · scheduled every 30 min`;

  // Toggle the SOL view vs the combined BTC & ETH view.
  for (const sel of ['#kpis', '#treasuries', '#history', '#intelligence', '#stress']) {
    const el = document.querySelector(sel);
    if (el) el.classList.toggle('hidden', isCombined);
  }
  $('#combined-view').classList.toggle('hidden', !isCombined);

  if (isCombined) {
    renderCombined();
    window.__tdAsset = 'solana';
  } else {
    renderKpis(a);
    renderTable(a);
    renderDonut(a);
    renderHistory();
    renderHeadroom(a);
    renderFootnotes(a);
    window.__tdAsset = state.asset;
    renderIntelligence(state.latest, state.snapshots);
    updateStress('solana', $('#stress'));
  }
  renderBrief();
  renderCard();
}

load()
  .then(() => {
    render();
    wireShareButtons();
    initStress(state.latest);
    updateStress('solana', $('#stress'));
    initSolana(state.latest);
  })
  .catch((e) => {
    $('#alert').classList.remove('hidden');
    $('#alert').innerHTML = `Data not loaded — ${esc(e.message)}<br><br>Local fix: <code>npm run update</code> (needs <code>CG_API_KEY</code> in <code>.env</code>).`;
    renderTabs();
  });
