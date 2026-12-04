# Performance baseline

These are local observations using Node.js 24.22.3 on the Codex cloud workspace. Run from the repository root with dependencies installed.

```bash
node scripts/preflight-benchmark.ts 40 400
node scripts/collaboration-benchmark.ts 50000 250
```

The Git fixture creates a temporary repository with a linear TypeScript import chain and an HTML entry point. Each size uses three fresh repositories. Timings are wall-clock milliseconds in run order.

| Operation | 40 modules | 400 modules |
| --- | ---: | ---: |
| Initialize local Git project | 72, 72, 69 | 200, 170, 178 |
| Create a development state | 15, 19, 14 | 25, 28, 26 |
| Analyze a proposed source change | 536, 323, 315 | 458, 408, 443 |
| Generate an exact static preview | 13, 12, 12 | 12, 12, 14 |
| Create a clean integration candidate | 474, 603, 361 | 615, 530, 529 |
| Detect conflicts when creating a candidate | 67, 66, 54 | 90, 162, 102 |
| API benchmark process RSS after the group | 138 MiB | 217 MiB |

RSS is a point sample from one benchmark process. The 400-module group followed the 40-module group in the same process, and the values exclude Git child-process memory. Draft analysis and clean candidates include compiler work and the timings vary with process warm-up and runner availability. Initialization measures a Git fixture created locally. Provider network fetch latency is outside this measurement.

The existing in-process collaboration benchmark started with a 50,000-byte document and applied 250 updates. The 31-byte updates took 1.11 ms at p50 and 2.07 ms at p95. This measures the local API collaboration path, excluding Internet transit and browser rendering. Runtime Vite preview startup, external GitHub import, concurrent production traffic and Pip evaluation were not timed.

### Pip evidence journal

`node scripts/benchmark-pip.mjs` uses ten synthetic states with sixteen changed paths apiece, 24 resulting overlap findings, 100 activity records, SQLite on local disk, five warmup iterations and 100 measured iterations. On Node 24.22.3, the rule evaluation measured 0.171 ms p50 and 0.528 ms p95, deduplicating the findings in SQLite measured 0.753 ms p50 and 1.886 ms p95, and reading one briefing page measured 0.279 ms p50 and 0.497 ms p95. This benchmark starts with state summaries in memory and excludes Git, compiler, HTTP and browser time.

### Compatibility forecasts

Run `node scripts/benchmark-forecast.mjs` with Node 24 and Git. The fixture creates a shared TypeScript interface and four independent Git worktrees. Each state adds a consumer. The benchmark times the first clean merge and static report for each combination, followed by three requests with identical ordered revisions. The cache path checks the current state heads before reusing a report.

| States | First build (ms) | Exact-revision cache hits (ms) |
| --- | ---: | --- |
| 2 | 408.3 | 8.1, 9.3, 15.8 |
| 3 | 536.2 | 10.2, 14.4, 11.2 |
| 4 | 1039.3 | 76.4, 38.7, 65.0 |

Measured on the shared cloud development machine with other verification processes running. Samples exclude network transport, browser rendering and isolated repository tests.

## Project review inbox reads

On this Linux workspace with Node v24.22.3, the benchmark read eight open summaries from indexed, file-backed SQLite. One in four seeded reports was locally integrated. Each synthetic report had a 4 KiB note. The table reports 100 warm reads per position after five warm-ups. Browser rendering, authorization, HTTP latency, cold filesystem access and concurrent writers were outside this measurement. Run `node scripts/benchmark-review-queue.mjs` to repeat.

| Reports | Page position | p50 ms | p95 ms |
| ---: | --- | ---: | ---: |
| 1,000 | first | 0.136 | 0.500 |
| 1,000 | middle | 0.138 | 0.442 |
| 10,000 | first | 0.237 | 0.346 |
| 10,000 | middle | 0.164 | 0.293 |
