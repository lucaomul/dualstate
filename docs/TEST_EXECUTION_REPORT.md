# Test execution report

Baseline commit `482fd392a7c99815f62b1fec65504342553be4ab` passed lint, type-checking, the production build, 44 Vitest cases across 13 files and all 25 Playwright cases. The preflight branch adds nine Vitest cases and one Playwright case.

| Command | Preflight result |
| --- | --- |
| `npm run lint` | Passed |
| `npm run typecheck` | Passed |
| `npm test` | 53 passed, 0 failed, 0 skipped across 16 files |
| `npm run build` | Passed. Vite reported the existing large editor bundle warning. |
| `PLAYWRIGHT_CHROMIUM=/usr/bin/chromium npm run test:e2e` | 26 passed, 0 failed, 0 skipped in 46.3 seconds |
| `npm audit --omit=dev --fetch-retries=0` | 0 vulnerabilities reported by npm for production dependencies |
| `node scripts/smoke-runner.mjs "$(docker image inspect --format '{{.Id}}' dualstate-check-runner:local)"` | Two real local gVisor scenarios passed. The passing check permitted explicit approval. The deliberately failing test produced revision-linked Pip evidence and blocked approval. |
| `node scripts/preflight-benchmark.ts 40 400` | Completed six controlled Git runs. See the [performance baseline](PERFORMANCE_BASELINE.md). |

The local runner smoke used image `sha256:5b5c8595b1fa2a9cd13990bc7be018df17df64bea3c525e75ddf8516f1b96ad6`. It checked the UID, absence of workspace credentials and the Docker socket, disabled external network interfaces, and scratch versus immutable filesystem behavior. Cancellation and timeout flags were outside this smoke run. The API suite exercises the associated control paths without a long-running container.

## Multi-user scenarios

| Scenario | Evidence |
| --- | --- |
| A. Independent development | Two authenticated maintainers make separate worktree changes. API and browser tests exercise comparison, candidates and approval against real Git history. |
| B. Conflicting edits | Browser resolves a real text conflict in isolation. Pip reports genuine exported-symbol overlap and opens the exact comparison. |
| C. Breaking contract | Existing AST/compiler tests cover contract changes and dependent files. An existing browser journey verifies provenance for a real overlap. A combined two-user contract change plus compiler scenario remains untested end to end. |
| D. Stale candidate | API rejects approval after a source revision moves. |
| E. Permission abuse | Reader mutation, integration and unauthorized shared operations are exercised by API authorization tests. |
| F. Session expiry | Real signed sessions expire during collaboration. Protected edits return `401`, and the SSE stream closes. |
| G. Pip detection | Browser exported-symbol overlap and gVisor failed-check cases use real source and runner evidence. |
| H. Failed checks | Required check failure blocks approval and leaves stable unchanged in an actual gVisor run. |
| I. Network interruption | Chromium clients make offline edits, reconnect and converge on a shared draft, then commit explicitly. |
| J. Concurrent integration | Two signed maintainers approve candidates against the same starting stable revision. One wins, and the other receives `409`. A separate test checks duplicate candidate SHA replay. |
| K. Optional AI | Controlled provider verifies bounded proposal behavior, permission denial and cancellation. The main test suite runs without AI credentials. |
| L. Private project isolation | Signed users exercise catalog, projects, file APIs, preview, collaboration and event filtering in separately granted projects. A browser session tests a private link at phone width. |

JWTs were signed with ephemeral cryptographic fixtures, with a controlled JWKS transport. GitHub App responses are fixtures where provider operations are involved. Live Supabase, live GitHub App credentials and Shay's frontend were unavailable. Playwright used real Chromium and API processes. No external service or production project was mutated.
