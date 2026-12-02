// Turns the raw usage export into clean rows plus a list of what was fixed.
// Pure functions only: no I/O, so it is easy to test.

const NUMERIC_FIELDS = ['requests', 'errors', 'p95_ms', 'cost_usd'];

function normalizeName(name) {
  return String(name ?? '').trim().toLowerCase();
}

function sameValues(a, b) {
  return NUMERIC_FIELDS.every((f) => a[f] === b[f]) && a.region === b.region;
}

/**
 * @param {Array<object>} raw rows as they appear in service-usage.json
 * @returns {{rows: Array<object>, issues: Array<object>, services: string[], dates: string[]}}
 */
function cleanUsage(raw) {
  const issues = [];
  const note = (row, field, problem, action) =>
    issues.push({ date: row.date, service: row.service, field, problem, action });

  // Canonical services = names already written in lowercase. A name that only
  // appears in odd casing is still accepted (lowercased) further down.
  const canonical = new Set(
    raw.map((r) => r.service).filter((s) => s && s === normalizeName(s)),
  );
  const dates = [...new Set(raw.map((r) => r.date))].sort();

  // Rows with canonical names go first so they win any (date, service) clash;
  // a mislabeled row then lands on the slot that is actually free.
  const ordered = [
    ...raw.filter((r) => canonical.has(r.service)),
    ...raw.filter((r) => !canonical.has(r.service)),
  ];

  const byKey = new Map();
  for (const original of ordered) {
    const row = { ...original };

    if (!/^\d{4}-\d{2}-\d{2}$/.test(row.date ?? '')) {
      note(row, 'date', `invalid date "${row.date}"`, 'row dropped');
      continue;
    }

    const label = row.service;
    const name = normalizeName(row.service);
    let renameIssue = null;
    if (name !== row.service) {
      note(row, 'service', `name "${row.service}" is not lowercase`, `renamed to "${name}"`);
      renameIssue = issues[issues.length - 1];
      row.service = name;
    }

    for (const f of NUMERIC_FIELDS) {
      if (row[f] !== null && typeof row[f] !== 'number') {
        note(row, f, `non-numeric value ${JSON.stringify(row[f])}`, 'treated as missing');
        row[f] = null;
      }
    }

    if (row.cost_usd !== null && row.cost_usd < 0) {
      note(row, 'cost_usd', `negative cost ${row.cost_usd}`, `used ${Math.abs(row.cost_usd)} (sign error)`);
      row.cost_usd = Math.abs(row.cost_usd);
    }
    if (row.p95_ms === null) {
      note(row, 'p95_ms', 'p95 latency missing', 'kept row; excluded from latency figures');
    }
    if (row.requests === null || row.errors === null) {
      note(row, 'requests', 'requests or errors missing', 'row dropped');
      continue;
    }
    if (row.errors > row.requests) {
      note(row, 'errors', 'more errors than requests', 'row dropped');
      continue;
    }

    let key = `${row.date}|${row.service}`;
    const existing = byKey.get(key);
    if (existing) {
      if (sameValues(existing, row)) {
        note(row, 'row', 'exact duplicate of another row', 'duplicate dropped');
        continue;
      }
      // Clash with different numbers: the label is wrong. If exactly one
      // known service has no row that day, that is where it belongs.
      const present = new Set(
        [...byKey.values()].filter((r) => r.date === row.date).map((r) => r.service),
      );
      const missing = [...canonical].filter((s) => !present.has(s));
      if (missing.length === 1) {
        const why = `"${label}" clashes with the real "${row.service}" row that day, and "${missing[0]}" has no row`;
        if (renameIssue) issues.splice(issues.indexOf(renameIssue), 1);
        issues.push({ date: row.date, service: label, field: 'service', problem: why, action: `reassigned to "${missing[0]}"` });
        row.service = missing[0];
        key = `${row.date}|${row.service}`;
      } else {
        note(row, 'service', `conflicting second "${row.service}" row that day`, 'row dropped');
        continue;
      }
    }
    byKey.set(key, row);
  }

  const rows = [...byKey.values()].sort(
    (a, b) => a.date.localeCompare(b.date) || a.service.localeCompare(b.service),
  );

  const outOfOrder = raw.some((r, i) => i > 0 && r.date < raw[i - 1].date);
  if (outOfOrder) {
    issues.push({ date: null, service: null, field: 'date', problem: 'rows are not in date order', action: 'sorted by date, then service' });
  }

  const services = [...new Set(rows.map((r) => r.service))].sort();
  for (const s of services) {
    for (const d of dates) {
      if (!byKey.has(`${d}|${s}`)) {
        issues.push({ date: d, service: s, field: 'row', problem: 'no data for this day', action: 'left as a gap' });
      }
    }
  }

  return { rows, issues, services, dates };
}

module.exports = { cleanUsage, normalizeName };
