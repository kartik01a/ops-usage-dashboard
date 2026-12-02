// Morning dashboard: fetches from the API and renders. No framework, no build step.

const $ = (id) => document.getElementById(id);
const state = { services: [], firstDate: null, lastDate: null, sortKey: null, sortAsc: false };
const charts = {};

// ---------- formatting ----------
const pct = (v, d = 2) => (v === null || v === undefined ? '–' : `${(v * 100).toFixed(d)}%`);
const ms = (v) => (v === null || v === undefined ? '–' : `${Math.round(v).toLocaleString()} ms`);
const usd = (v, d = 0) => (v === null || v === undefined ? '–' : `$${v.toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d })}`);
const num = (v) => (v === null || v === undefined ? '–' : v.toLocaleString());
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** "▲ 220% vs prev" with red when up is bad; text carries the meaning, color only reinforces it. */
function deltaHtml(change, { upIsBad = true, suffix = 'vs previous period' } = {}) {
  if (change === null || change === undefined) return '<span>no earlier period to compare</span>';
  const up = change > 0;
  const small = Math.abs(change) < 0.05;
  const cls = small ? '' : up === upIsBad ? 'bad' : 'better';
  return `<span class="${cls}">${up ? '▲' : '▼'} ${Math.abs(change * 100).toFixed(0)}%</span> ${suffix}`;
}

function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}
// Color follows the service, never its rank: slot = position in the full, sorted service list.
const serviceColor = (s) => cssVar(`--s${(state.services.indexOf(s) % 8) + 1}`);

// ---------- filters ----------
function addDays(iso, n) {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
}

function currentFilters() {
  const preset = $('f-preset').value;
  let from, to;
  if (preset === 'custom') {
    from = $('f-from').value || state.firstDate;
    to = $('f-to').value || state.lastDate;
  } else {
    to = state.lastDate;
    from = addDays(to, -(Number(preset) - 1));
    if (from < state.firstDate) from = state.firstDate;
  }
  return { service: $('f-service').value, from, to, q: $('f-q').value.trim() };
}

const qs = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v)).toString();

async function getJson(url) {
  const res = await fetch(url);
  const body = await res.json();
  if (!res.ok) throw new Error(body.error || `request failed (${res.status})`);
  return body;
}

// ---------- render ----------
function renderAlerts(alerts) {
  const box = $('alerts');
  if (!alerts.length) {
    box.innerHTML = `<div class="alert ok"><span class="badge">✓ All clear</span><p>No service got meaningfully worse in the last 7 days compared with the 7 before.</p></div>`;
    return;
  }
  const label = { errorRate: 'Error rate', p95: 'p95 latency', costPer1k: 'Cost per 1k requests' };
  const fmt = { errorRate: (v) => pct(v), p95: ms, costPer1k: (v) => usd(v, 3) };
  box.innerHTML = alerts.map((a) => {
    const lines = a.reasons
      .map((r) => `${label[r.metric]} ${fmt[r.metric](r.before)} → <strong>${fmt[r.metric](r.now)}</strong> (+${Math.round(r.change * 100)}%)`)
      .join(' · ');
    return `<div class="alert ${a.severity}">
      <span class="badge">${a.severity === 'critical' ? '⚠ Critical' : '! Warning'}</span>
      <p><strong>${esc(a.service)}</strong> is getting worse. ${lines}<br>
      <span class="sub">${a.window.from} – ${a.window.to} vs ${a.window.comparedTo.from} – ${a.window.comparedTo.to}</span></p>
      <button type="button" data-service="${esc(a.service)}">Focus</button>
    </div>`;
  }).join('');
}

function renderKpis(summary, service) {
  const t = summary.totals;
  $('k-err').textContent = pct(t.errorRate);
  $('k-err-d').innerHTML = `${num(t.errors)} errors / ${num(t.requests)} requests<br>${deltaHtml(t.errorRateChange)}`;

  if (service) {
    $('k-lat-title').textContent = 'Avg p95 latency';
    $('k-lat').textContent = ms(t.p95);
    $('k-lat-d').innerHTML = deltaHtml(t.p95Change);
  } else {
    $('k-lat-title').textContent = 'Biggest latency jump';
    const m = summary.latencyMover;
    $('k-lat').textContent = m ? m.service : '–';
    $('k-lat-d').innerHTML = m ? `avg p95 ${ms(m.p95)} · ${deltaHtml(m.change)}` : 'pick a later period to compare';
  }

  $('k-cost').textContent = usd(t.cost);
  $('k-cost-d').innerHTML = `${usd(t.costPer1k, 3)} per 1k requests<br>${deltaHtml(t.costChange)}`;
}

function renderTable(summary, visible) {
  const flagged = new Set(summary.alerts.map((a) => a.service));
  let rows = summary.perService.filter((r) => visible.has(r.service));
  if (state.sortKey) {
    const k = state.sortKey;
    rows = [...rows].sort((a, b) => {
      const x = a[k] ?? -Infinity, y = b[k] ?? -Infinity;
      const c = typeof x === 'string' ? x.localeCompare(y) : x - y;
      return state.sortAsc ? c : -c;
    });
  }
  document.querySelectorAll('#table th').forEach((th) => {
    th.classList.toggle('sorted', th.dataset.key === state.sortKey);
    th.classList.toggle('asc', th.dataset.key === state.sortKey && state.sortAsc);
  });
  const ch = (v) => (v === null ? '–' : deltaHtml(v, { suffix: '' }));
  $('table').querySelector('tbody').innerHTML = rows.length
    ? rows.map((r) => `<tr data-service="${esc(r.service)}" class="${flagged.has(r.service) ? 'flagged' : ''}">
        <td><span class="swatch" style="background:${serviceColor(r.service)}"></span>${esc(r.service)}${flagged.has(r.service) ? '<span class="flag">⚠ worse</span>' : ''}</td>
        <td class="num">${num(r.requests)}</td>
        <td class="num">${pct(r.errorRate)}</td>
        <td class="num">${ch(r.errorRateChange)}</td>
        <td class="num">${ms(r.p95)}</td>
        <td class="num">${ch(r.p95Change)}</td>
        <td class="num">${usd(r.cost)}</td>
        <td class="num">${usd(r.costPer1k, 3)}</td>
      </tr>`).join('')
    : '<tr><td colspan="8" class="sub">No services match the search.</td></tr>';
}

function lineChart(id, rows, services, dates, valueOf, tickFmt) {
  if (charts[id]) charts[id].destroy();
  const byKey = new Map(rows.map((r) => [`${r.date}|${r.service}`, r]));
  const grid = cssVar('--grid'), ink2 = cssVar('--ink-2');
  charts[id] = new Chart($(id), {
    type: 'line',
    data: {
      labels: dates.map((d) => d.slice(5)),
      datasets: services.map((s) => ({
        label: s,
        data: dates.map((d) => {
          const r = byKey.get(`${d}|${s}`);
          return r ? valueOf(r) : null; // null leaves a visible gap for missing values
        }),
        borderColor: serviceColor(s),
        backgroundColor: serviceColor(s),
        borderWidth: 2,
        pointRadius: 0,
        pointHoverRadius: 4,
        spanGaps: false,
        tension: 0,
      })),
    },
    options: {
      maintainAspectRatio: false,
      animation: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { position: 'bottom', labels: { color: ink2, boxWidth: 10, boxHeight: 10 } },
        tooltip: {
          itemSort: (a, b) => b.parsed.y - a.parsed.y,
          callbacks: { label: (c) => ` ${c.dataset.label}: ${c.parsed.y === null ? 'no data' : tickFmt(c.parsed.y)}` },
        },
      },
      scales: {
        x: { grid: { display: false }, ticks: { color: ink2, maxRotation: 0, autoSkipPadding: 12 } },
        y: { beginAtZero: true, grid: { color: grid }, ticks: { color: ink2, callback: tickFmt } },
      },
    },
  });
}

function renderIssues(issues) {
  $('issues').innerHTML = issues.map((i) => `<li>
    ${i.date ? `<code>${esc(i.date)}</code> ` : ''}${i.service ? `<strong>${esc(i.service)}</strong> · ` : ''}${esc(i.problem)} → <em>${esc(i.action)}</em>
  </li>`).join('') || '<li>No problems found.</li>';
}

// ---------- load ----------
async function refresh() {
  const f = currentFilters();
  $('error').hidden = true;
  try {
    const [summary, usage] = await Promise.all([
      getJson(`/api/summary?${qs({ service: f.service, from: f.from, to: f.to })}`),
      getJson(`/api/usage?${qs(f)}`),
    ]);
    const visible = new Set(usage.rows.map((r) => r.service));
    const shown = state.services.filter((s) => visible.has(s));
    const r = summary.range;
    $('range-label').textContent =
      `${r.from} – ${r.to} (${r.days} days)` + (r.previous ? ` · compared with ${r.previous.from} – ${r.previous.to}` : '');

    renderAlerts(summary.alerts);
    renderKpis(summary, f.service);
    renderTable(summary, visible);
    const dates = [...new Set(usage.rows.map((x) => x.date))].sort();
    lineChart('c-err', usage.rows, shown, dates, (x) => (x.requests ? x.errors / x.requests : null), (v) => `${(v * 100).toFixed(1)}%`);
    lineChart('c-p95', usage.rows, shown, dates, (x) => x.p95_ms, (v) => `${Math.round(v)}`);
  } catch (err) {
    $('error').textContent = `Could not load data: ${err.message}`;
    $('error').hidden = false;
  }
}

function focusService(s) {
  $('f-service').value = $('f-service').value === s ? '' : s;
  refresh();
}

async function init() {
  const meta = await getJson('/api/services');
  Object.assign(state, meta);
  $('f-service').insertAdjacentHTML('beforeend', meta.services.map((s) => `<option value="${esc(s)}">${esc(s)}</option>`).join(''));
  for (const id of ['f-from', 'f-to']) {
    $(id).min = meta.firstDate;
    $(id).max = meta.lastDate;
  }
  $('f-from').value = meta.firstDate;
  $('f-to').value = meta.lastDate;

  const toggleCustom = () => document.querySelectorAll('.custom').forEach((el) => (el.hidden = $('f-preset').value !== 'custom'));
  toggleCustom();
  $('f-preset').addEventListener('change', () => { toggleCustom(); refresh(); });
  for (const id of ['f-service', 'f-from', 'f-to']) $(id).addEventListener('change', refresh);
  let t;
  $('f-q').addEventListener('input', () => { clearTimeout(t); t = setTimeout(refresh, 200); });

  $('alerts').addEventListener('click', (e) => e.target.dataset.service && focusService(e.target.dataset.service));
  $('table').querySelector('tbody').addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-service]');
    if (tr) focusService(tr.dataset.service);
  });
  $('table').querySelector('thead').addEventListener('click', (e) => {
    const key = e.target.dataset.key;
    if (!key) return;
    state.sortAsc = state.sortKey === key ? !state.sortAsc : key === 'service';
    state.sortKey = key;
    refresh();
  });

  renderIssues((await getJson('/api/issues')).issues);
  refresh();
}

init().catch((err) => {
  $('error').textContent = `Could not start: ${err.message}`;
  $('error').hidden = false;
});
