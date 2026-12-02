const test = require('node:test');
const assert = require('node:assert/strict');
const { cleanUsage } = require('../src/clean');
const { aggregate, filterRows, findAlerts, summarize } = require('../src/metrics');

const { rows } = cleanUsage(require('../data/service-usage.json'));

test('aggregate: error rate is total errors / total requests; null p95 is skipped', () => {
  const a = aggregate([
    { date: 'd1', requests: 1000, errors: 10, p95_ms: 100, cost_usd: 2 },
    { date: 'd2', requests: 3000, errors: 10, p95_ms: null, cost_usd: 4 },
  ]);
  assert.equal(a.errorRate, 20 / 4000);
  assert.equal(a.p95, 100);
  assert.equal(a.cost, 6);
  assert.equal(a.costPer1k, 1.5);
  assert.equal(a.days, 2);
});

test('aggregate: empty input gives nulls, not NaN', () => {
  const a = aggregate([]);
  assert.equal(a.errorRate, null);
  assert.equal(a.p95, null);
});

test('filterRows: service, inclusive date range and search', () => {
  assert.equal(filterRows(rows, { service: 'search' }).length, 30);
  assert.equal(filterRows(rows, { from: '2026-10-24', to: '2026-10-30' }).length, 7 * 8);
  assert.deepEqual(
    [...new Set(filterRows(rows, { q: 'PAY' }).map((r) => r.service))],
    ['payments-api'],
  );
  assert.equal(filterRows(rows, { q: 'eu-west' })[0].service, 'reports');
});

test('alerts: search is flagged as getting worse, nothing else is', () => {
  const alerts = findAlerts(rows);
  assert.deepEqual(alerts.map((a) => a.service), ['search']);
  assert.equal(alerts[0].severity, 'critical');
  const metrics = alerts[0].reasons.map((r) => r.metric).sort();
  assert.deepEqual(metrics, ['errorRate', 'p95']);
});

test('alerts: weekend dips alone do not trigger anything (window ending mid-October)', () => {
  assert.deepEqual(findAlerts(rows, '2026-10-18'), []);
});

test('summarize: compares with the same-length period just before', () => {
  const s = summarize(rows, { from: '2026-10-24', to: '2026-10-30' });
  assert.deepEqual(s.range.previous, { from: '2026-10-17', to: '2026-10-23' });
  assert.equal(s.perService[0].service, 'search'); // flagged service sorts to the top
  assert.equal(s.latencyMover.service, 'search');
  assert.ok(s.totals.errorRateChange > 0);
});

test('summarize: no comparison when the range starts at the first day', () => {
  const s = summarize(rows, {});
  assert.equal(s.range.days, 30);
  assert.equal(s.range.previous, null);
  assert.equal(s.totals.errorRateChange, null);
});

test('summarize: search narrows the headline numbers, not just the table', () => {
  const all = summarize(rows, { from: '2026-10-24', to: '2026-10-30' });
  const pay = summarize(rows, { from: '2026-10-24', to: '2026-10-30', q: 'pay' });
  assert.deepEqual(pay.perService.map((s) => s.service), ['payments-api']);
  assert.ok(pay.totals.requests < all.totals.requests);
  assert.deepEqual(pay.alerts.map((a) => a.service), ['search']); // banner stays global
});
