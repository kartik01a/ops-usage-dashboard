const test = require('node:test');
const assert = require('node:assert/strict');
const { cleanUsage } = require('../src/clean');
const raw = require('../data/service-usage.json');

const row = (o) => ({ date: '2026-10-01', service: 'a', region: 'r', requests: 100, errors: 1, p95_ms: 50, cost_usd: 1, ...o });

test('real file: 8 services x 30 days after cleaning, sorted', () => {
  const { rows, services, dates } = cleanUsage(raw);
  assert.equal(raw.length, 241);
  assert.equal(services.length, 8);
  assert.equal(dates.length, 30);
  assert.equal(rows.length, 240);
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1], b = rows[i];
    assert.ok(a.date < b.date || (a.date === b.date && a.service < b.service), `row ${i} out of order`);
  }
});

test('real file: every known problem is fixed and reported', () => {
  const { rows, issues } = cleanUsage(raw);
  const find = (date, service) => rows.filter((r) => r.date === date && r.service === service);

  // duplicate payments-api row on 10-12 collapses to one
  assert.equal(find('2026-10-12', 'payments-api').length, 1);
  // "Payments-API" on 10-19 is web-gateway traffic; the real payments-api row is untouched
  assert.equal(find('2026-10-19', 'web-gateway')[0].requests, 588035);
  assert.equal(find('2026-10-19', 'payments-api')[0].requests, 95398);
  // negative cost becomes positive
  assert.equal(find('2026-10-09', 'search')[0].cost_usd, 130.28);
  // null p95 rows are kept, still null
  assert.equal(find('2026-10-05', 'media-resize')[0].p95_ms, null);
  assert.equal(find('2026-10-15', 'auth-api')[0].p95_ms, null);
  // no other row has bad values
  assert.ok(rows.every((r) => r.cost_usd >= 0 && r.errors <= r.requests && r.service === r.service.toLowerCase()));

  const problems = issues.map((i) => `${i.problem} -> ${i.action}`).join('\n');
  for (const expected of ['duplicate', 'negative cost', 'p95 latency missing', '"Payments-API" clashes', 'reassigned to "web-gateway"', 'not in date order']) {
    assert.match(problems, new RegExp(expected));
  }
});

test('exact duplicate is dropped, keeping one', () => {
  const { rows, issues } = cleanUsage([row(), row()]);
  assert.equal(rows.length, 1);
  assert.equal(issues[0].action, 'duplicate dropped');
});

test('conflicting rows with no obvious home are dropped, not guessed', () => {
  const input = [row({ service: 'a' }), row({ service: 'b' }), row({ service: 'c' }), row({ service: 'A', requests: 999 })];
  // every known service already has a row that day, so the stray row has nowhere to go
  const { rows, issues } = cleanUsage(input);
  assert.equal(rows.length, 3);
  assert.equal(rows.find((r) => r.service === 'a').requests, 100);
  assert.ok(issues.some((i) => i.action === 'row dropped'));
});

test('rows with impossible numbers are dropped', () => {
  const { rows } = cleanUsage([row({ errors: 500 }), row({ service: 'b', requests: 'n/a' }), row({ service: 'c' })]);
  assert.deepEqual(rows.map((r) => r.service), ['c']);
});

test('missing day for a service is reported as a gap', () => {
  const { issues } = cleanUsage([row(), row({ service: 'b' }), row({ date: '2026-10-02' })]);
  assert.ok(issues.some((i) => i.service === 'b' && i.date === '2026-10-02' && /no data/.test(i.problem)));
});
