// Aggregations the dashboard shows. Pure functions over cleaned rows.

const DAY_MS = 86_400_000;

const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS) + 1;

function filterRows(rows, { service, from, to, q } = {}) {
  const needle = q ? q.trim().toLowerCase() : '';
  return rows.filter(
    (r) =>
      (!service || r.service === service) &&
      (!from || r.date >= from) &&
      (!to || r.date <= to) &&
      (!needle || r.service.includes(needle) || r.region.toLowerCase().includes(needle)),
  );
}

/** Totals for a set of rows. p95 is the request-weighted mean of daily p95s (nulls skipped). */
function aggregate(rows) {
  let requests = 0, errors = 0, cost = 0, p95Weighted = 0, p95Requests = 0;
  for (const r of rows) {
    requests += r.requests;
    errors += r.errors;
    cost += r.cost_usd ?? 0;
    if (r.p95_ms !== null) {
      p95Weighted += r.p95_ms * r.requests;
      p95Requests += r.requests;
    }
  }
  return {
    days: new Set(rows.map((r) => r.date)).size,
    requests,
    errors,
    errorRate: requests ? errors / requests : null,
    p95: p95Requests ? p95Weighted / p95Requests : null,
    cost,
    costPer1k: requests ? (cost / requests) * 1000 : null,
  };
}

const change = (now, before) => (now === null || before === null || before === 0 ? null : (now - before) / before);

// Thresholds for "getting worse". Windows are 7 days so each holds one weekend.
const ALERT = { windowDays: 7, errorRateRise: 0.5, errorRateFloor: 0.01, p95Rise: 0.3, costRise: 0.25 };

/**
 * Compares the last 7 days ending at `asOf` with the 7 before it, per service.
 * Returns one alert per service that crossed a threshold, worst first.
 */
function findAlerts(rows, asOf) {
  const end = asOf ?? rows.reduce((m, r) => (r.date > m ? r.date : m), '');
  const curFrom = addDays(end, -(ALERT.windowDays - 1));
  const prevTo = addDays(curFrom, -1);
  const prevFrom = addDays(prevTo, -(ALERT.windowDays - 1));
  const services = [...new Set(rows.map((r) => r.service))].sort();

  const alerts = [];
  for (const service of services) {
    const cur = aggregate(filterRows(rows, { service, from: curFrom, to: end }));
    const prev = aggregate(filterRows(rows, { service, from: prevFrom, to: prevTo }));
    if (!cur.days || !prev.days) continue;

    const reasons = [];
    const er = change(cur.errorRate, prev.errorRate);
    if (er !== null && er > ALERT.errorRateRise && cur.errorRate > ALERT.errorRateFloor) {
      reasons.push({ metric: 'errorRate', before: prev.errorRate, now: cur.errorRate, change: er });
    }
    const p = change(cur.p95, prev.p95);
    if (p !== null && p > ALERT.p95Rise) {
      reasons.push({ metric: 'p95', before: prev.p95, now: cur.p95, change: p });
    }
    const c = change(cur.costPer1k, prev.costPer1k);
    if (c !== null && c > ALERT.costRise) {
      reasons.push({ metric: 'costPer1k', before: prev.costPer1k, now: cur.costPer1k, change: c });
    }
    if (reasons.length) {
      const worst = Math.max(...reasons.map((x) => x.change));
      const severity = worst > 1 || cur.errorRate > 0.02 ? 'critical' : 'warning';
      alerts.push({ service, severity, window: { from: curFrom, to: end, comparedTo: { from: prevFrom, to: prevTo } }, reasons, score: worst });
    }
  }
  return alerts.sort((a, b) => b.score - a.score);
}

/**
 * Everything the page's top half needs for one filter selection.
 * The comparison period is the same number of days just before `from`.
 * Alerts always cover every service: the banner is "anything wrong anywhere".
 */
function summarize(rows, { service, from, to, q } = {}) {
  const allDates = rows.map((r) => r.date).sort();
  const start = from ?? allDates[0];
  const end = to ?? allDates[allDates.length - 1];
  const span = daysBetween(start, end);
  const prevTo = addDays(start, -1);
  const prevFrom = addDays(start, -span);
  const hasPrev = allDates[0] <= prevFrom;

  const current = aggregate(filterRows(rows, { service, q, from: start, to: end }));
  const previous = hasPrev ? aggregate(filterRows(rows, { service, q, from: prevFrom, to: prevTo })) : null;

  const services = [...new Set(filterRows(rows, { service, q }).map((r) => r.service))];
  const perService = services.map((s) => {
    const cur = aggregate(filterRows(rows, { service: s, from: start, to: end }));
    const prev = hasPrev ? aggregate(filterRows(rows, { service: s, from: prevFrom, to: prevTo })) : null;
    return {
      service: s,
      ...cur,
      errorRateChange: prev ? change(cur.errorRate, prev.errorRate) : null,
      p95Change: prev ? change(cur.p95, prev.p95) : null,
      costChange: prev ? change(cur.cost, prev.cost) : null,
    };
  });

  const alerts = findAlerts(rows, end);
  const alerted = new Set(alerts.map((a) => a.service));
  perService.sort(
    (a, b) => alerted.has(b.service) - alerted.has(a.service) || (b.errorRate ?? 0) - (a.errorRate ?? 0),
  );

  // Biggest latency regression vs the previous period (or highest p95 change if only one service).
  const latencyMover = perService
    .filter((s) => s.p95Change !== null)
    .sort((a, b) => b.p95Change - a.p95Change)[0] ?? null;

  return {
    range: { from: start, to: end, days: span, previous: hasPrev ? { from: prevFrom, to: prevTo } : null },
    totals: {
      ...current,
      errorRateChange: previous ? change(current.errorRate, previous.errorRate) : null,
      p95Change: previous ? change(current.p95, previous.p95) : null,
      costChange: previous ? change(current.cost, previous.cost) : null,
    },
    latencyMover: latencyMover && { service: latencyMover.service, p95: latencyMover.p95, change: latencyMover.p95Change },
    perService,
    alerts,
  };
}

module.exports = { filterRows, aggregate, findAlerts, summarize, addDays, ALERT };
