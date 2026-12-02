const path = require('node:path');
const express = require('express');
const { cleanUsage } = require('./clean');
const { filterRows, summarize } = require('./metrics');

const DATA_FILE = path.join(__dirname, '..', 'data', 'service-usage.json');

function createApp(raw = require(DATA_FILE)) {
  // Clean once at startup; the data is static.
  const { rows, issues, services, dates } = cleanUsage(raw);
  const app = express();

  // Validate the shared query params; respond 400 on anything we don't understand.
  function readFilters(req, res) {
    const { service, from, to, q } = req.query;
    const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
    if (service && !services.includes(service)) {
      res.status(400).json({ error: `unknown service "${service}"`, services });
      return null;
    }
    for (const [name, v] of [['from', from], ['to', to]]) {
      if (v && !isDate(v)) {
        res.status(400).json({ error: `${name} must be YYYY-MM-DD` });
        return null;
      }
    }
    if (from && to && from > to) {
      res.status(400).json({ error: 'from must be on or before to' });
      return null;
    }
    return {
      service: service || undefined,
      from: from || undefined,
      to: to || undefined,
      q: typeof q === 'string' && q.trim() ? q : undefined,
    };
  }

  app.get('/api/services', (req, res) => {
    res.json({ services, firstDate: dates[0], lastDate: dates[dates.length - 1] });
  });

  app.get('/api/usage', (req, res) => {
    const f = readFilters(req, res);
    if (f) res.json({ rows: filterRows(rows, f) });
  });

  app.get('/api/summary', (req, res) => {
    const f = readFilters(req, res);
    if (!f) return;
    // Clamp to the data's range so the comparison period is meaningful.
    const from = f.from && f.from > dates[0] ? f.from : dates[0];
    const to = f.to && f.to < dates[dates.length - 1] ? f.to : dates[dates.length - 1];
    if (from > to) return res.status(400).json({ error: 'range has no data' });
    res.json(summarize(rows, { service: f.service, q: f.q, from, to }));
  });

  app.get('/api/issues', (req, res) => res.json({ issues }));

  app.use(express.static(path.join(__dirname, '..', 'public')));
  return app;
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  createApp().listen(port, () => console.log(`Dashboard on http://localhost:${port}`));
}

module.exports = { createApp };
