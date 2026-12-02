const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/server');

let server, base;
test.before(async () => {
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

const get = async (path) => {
  const res = await fetch(base + path);
  return { status: res.status, body: await res.json() };
};

test('GET /api/services lists the 8 cleaned services and the date span', async () => {
  const { status, body } = await get('/api/services');
  assert.equal(status, 200);
  assert.equal(body.services.length, 8);
  assert.ok(!body.services.includes('Payments-API'));
  assert.equal(body.firstDate, '2026-10-01');
  assert.equal(body.lastDate, '2026-10-30');
});

test('GET /api/usage filters by service and date', async () => {
  const { body } = await get('/api/usage?service=ledger&from=2026-10-10&to=2026-10-12');
  assert.equal(body.rows.length, 3);
  assert.ok(body.rows.every((r) => r.service === 'ledger'));
});

test('GET /api/summary returns totals and the search alert', async () => {
  const { status, body } = await get('/api/summary?from=2026-10-24');
  assert.equal(status, 200);
  assert.equal(body.range.to, '2026-10-30');
  assert.equal(body.alerts[0].service, 'search');
});

test('bad input gets a 400 with a message', async () => {
  for (const q of ['service=nope', 'from=yesterday', 'from=2026-10-20&to=2026-10-10']) {
    const { status, body } = await get(`/api/summary?${q}`);
    assert.equal(status, 400, q);
    assert.ok(body.error);
  }
});

test('GET /api/issues lists the data fixes', async () => {
  const { body } = await get('/api/issues');
  assert.ok(body.issues.length >= 6);
});
