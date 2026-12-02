# Service health: morning view

A one-page dashboard for an operations lead who has ten minutes each morning. It covers 30 days of usage for 8 services. The page answers three questions in order: **is anything getting worse? how bad are errors? what is it costing?**

**Live:** https://ops-usage-dashboard-x2m5.onrender.com (free Render instance: the first load after it has been idle can take about 30 seconds)

![Dashboard screenshot](docs/screenshot.png)

## Run it

```bash
npm install && npm start     # http://localhost:3000
npm test                     # 18 tests: data cleaning, metrics, API
```

You need Node 18 or newer. The only dependency is Express. Chart.js loads from a CDN, and there is no build step.

## What's on the page

| Section | Why it's there |
|---|---|
| **Alert banner** | Flags any service whose last 7 days are worse than the 7 before. It looks at error rate up >50% (and above 1%), p95 up >30%, or cost per 1k requests up >25%. With this data it flags **search**: error rate 0.84% → 2.70% and p95 336 → 1,105 ms. "Focus" filters the page to that service. |
| **3 headline numbers** | Error rate, the biggest latency jump (or the selected service's p95), and cost with cost per 1k requests. Each one shows its change against the previous period of the same length. |
| **By-service table** | The flagged service sorts first, then by error rate. Every column sorts. Click a row to focus that service. |
| **Two charts** | Daily error rate and daily p95 per service. They are separate charts rather than one chart with two y-axes, and each service keeps the same color across every view. |
| **Data quality** | Every fix the API made to the source file, so the numbers can be trusted or challenged. |

**Filters:** service, period (last 7, last 14, all 30, or a custom from/to), and a search box that matches service or region.

**Why 7-day windows:** traffic halves at weekends (Oct 3–4, 10–11, 17–18, 24–25). That is real traffic, not bad data. Comparing week against week keeps one weekend in each window, so weekends don't trigger false alarms. A test checks this.

## Data problems found, and what I did

The API cleans the data once at startup ([src/clean.js](src/clean.js)) and lists every fix at `/api/issues`.

| Problem | Fix |
|---|---|
| `payments-api` on 2026-10-12 appears twice, identical | Kept one row |
| A row on 2026-10-19 is labeled `Payments-API`, but its numbers (588k requests, p95 46 ms) look like web-gateway's, and web-gateway has no row that day | Reassigned to `web-gateway`. The rule is general: if a renamed row clashes with a real row and exactly one service is missing that day, the row goes there. If not, it is dropped, never guessed. |
| `search` cost on 2026-10-09 is **−130.28** (other days are about $120–140) | Treated as a sign error and used 130.28 |
| `p95_ms` is null for media-resize (10-05) and auth-api (10-15) | Kept the rows (requests, errors and cost are fine). They are left out of latency averages and show as a gap in the chart |
| Rows out of date order around 10-25/10-26 | Sorted by date, then service |

The cleaner also guards against problems this file doesn't have: non-numeric values, more errors than requests, bad dates, and missing days.

## API

| Endpoint | Returns |
|---|---|
| `GET /api/services` | Service names, plus the first and last date |
| `GET /api/usage?service=&from=&to=&q=` | Cleaned daily rows, filtered |
| `GET /api/summary?service=&from=&to=` | Totals and change vs the previous period, per-service table, alerts |
| `GET /api/issues` | Data-quality fixes |

An unknown service, a bad date, or `from` after `to` returns `400` with a message.

## Code layout

```
src/clean.js     raw rows -> {rows, issues}            (pure)
src/metrics.js   filtering, totals, period compare, alerts (pure)
src/server.js    Express: the 4 endpoints + static page
public/          index.html, app.js, styles.css (no framework)
test/            node:test, cleaning, metrics, API
```

## Decisions and assumptions

- **Avg p95** is the request-weighted mean of the daily p95 values. You can't combine percentiles exactly without the raw latencies, so this is an approximation. The label says "avg p95" so it isn't mistaken for a true 7-day p95.
- Error rate is total errors divided by total requests, not an average of daily rates.
- The thresholds are fixed and live in one place (`ALERT` in [src/metrics.js](src/metrics.js)).
- The data is static, so it's loaded into memory. No database.

## What I'd change with more time

Replace the fixed thresholds with a baseline per service, for example flagging a day more than 3 standard deviations from that service's trailing 14-day mean. A fixed "+30% p95" rule is too loose for reports (about 1 s and noisy) and too strict for web-gateway (about 45 ms and flat). I'd also put the filters in the URL so the lead can bookmark or share a view.

## How it was built

I built this with a coding agent (Claude Code). It read the brief and the data and proposed a plan. I chose the stack (plain Node and Express, no build step) and Render for hosting, since GitHub Pages can't run an API. Each data fix was checked against the raw rows before it went in. I rejected one approach: a single chart with two y-axes for errors and latency, which I swapped for two charts.
