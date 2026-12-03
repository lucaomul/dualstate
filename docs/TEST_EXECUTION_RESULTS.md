# DualState 2 execution results

Local environment used Node.js 24.22.3, Git 2.56.1, Chromium and Docker with the gVisor runtime. The starting preflight commit passed lint, type-checking, both builds, 53 Vitest cases and 26 Chromium cases.

| Check | Result |
| --- | --- |
| `npm run lint` | Passed |
| `npm run typecheck` | Passed |
| `npm test` | 55 passed across 17 files, 0 failed, 0 skipped |
| `npm run build` | Passed with the existing Vite large editor bundle warning |
| `PLAYWRIGHT_CHROMIUM=/usr/bin/chromium npm run test:e2e` | 26 passed, 0 failed, 0 skipped |
| `node scripts/smoke-team-passport.mjs <image-digest>` | Signed-user team scenario passed with real Git and gVisor |
| `node scripts/smoke-runner.mjs <image-digest>` | Passing candidate and deliberate test failure scenarios passed. The failure blocked approval and appeared in Pip. |
| `npm audit --omit=dev --fetch-retries=0` | npm reported 0 production dependency vulnerabilities |

The expanded API tests exercise revision-specific repository discovery and its signal cap, Passport export authorization, failed and successful check evidence, and GitHub status mismatch and revocation. Chromium exercises collaboration reconnect, branded workspace, candidate resolution, authenticated publication and refresh through a controlled provider, and JSON evidence download.

## Reproduce the team scenario

Use the repository's [runner setup](../runner/README.md) to prepare the local check image and Docker runtime. Run the scripts independently from the repository root.

```bash
node scripts/smoke-team-passport.mjs "$(docker image inspect --format '{{.Id}}' dualstate-check-runner:local)"
node scripts/smoke-runner.mjs "$(docker image inspect --format '{{.Id}}' dualstate-check-runner:local)"
```

The team scenario imports a controlled private upstream through the GitHub App adapter and exercises separately signed maintainer and contributor sessions. It creates independent Git states, accepts a controlled provider's draft through the normal authenticated save operation, and verifies exact-revision static previews. Pip evaluates a real contract and consumer change. The workflow builds a real combined Git candidate, records human review, runs required checks in gVisor and captures approval evidence. A contributor cannot approve and a maintainer cannot publish through the administrator-only GitHub workflow. The operator publishes with a real local Git push to a new review ref, and the fixture provider handles PR responses. Upstream stable remains pinned. The worker image was `sha256:5b5c8595b1fa2a9cd13990bc7be018df17df64bea3c525e75ddf8516f1b96ad6`.

Ephemeral signing keys and the fixture JWKS exercise the real JWT verifier. GitHub API calls and the optional proposal response use controlled adapters. The suite did not connect external Supabase, GitHub or AI accounts. Active React/Vite runtime, HMR and billing require separate infrastructure.

## Local performance samples

Run `node scripts/preflight-benchmark.ts 40 400`. Each column contains three wall-clock measurements in milliseconds using fresh synthetic repositories with bounded import fan-out.

| Operation | 40 modules | 400 modules |
| --- | --- | --- |
| Repository profile | 7, 7, 8 | 8, 10, 8 |
| Integration Passport data | 11, 8, 6 | 12, 9, 6 |
| Static state preview | 15, 12, 9 | 19, 11, 11 |
| Clean Git candidate and compiler evidence | 496, 401, 361 | 672, 522, 513 |

These samples measure operations directly through the workspace service. They exclude HTTP, browser and GitHub latency. For the preflight measurements see the [performance baseline](PERFORMANCE_BASELINE.md).

## Team workspaces continuation

The continuation from 139f504 passed lint, strict type checking, production builds and 67 Vitest cases across 21 files. Coverage includes real Git candidates, file-preservation blockers, signed Supabase-compatible identities, persistent team grants, private conversations, credential isolation and cancellation during streaming. GitHub device authorization and all four provider dialects use controlled protocol fixtures. No external account or paid model call was used.

28 Chromium tests passed. Two additional workflows cover team sharing and removal with separate browser sessions, and a private assistant replacement through Monaco analysis, explicit save and stale proposal rejection. The separate gVisor React smoke uses two real Git states, a combined candidate and a read-only Chromium client. Both the isolated check runner smoke and signed-user Integration Passport smoke passed. See the [runtime instructions](LIVE_PREVIEW_RUNTIME.md).

The interactive gVisor smoke executed a stateful React click, observed a Vite hot update, rejected a stale session revision, enforced reader permissions and opened the combined candidate. A second Chromium process drove the DualState client, clicked the remote app, inspected its JSX file and line, and stopped the worker.

## Persistent companion continuation

On Node 24.22.3 the continuation passed lint, strict TypeScript checks, production builds, **80 Vitest cases across 22 files**, and **30 Chromium journeys**, with zero failures and zero skips in the final runs. The API tests use real SQLite, independent users and Git commits. The browser test follows a finding while a user is away, reopens the exact historical file, drafts an explicitly sent team question and applies a controlled-provider replacement through Monaco. Mobile Chromium covers quiet hours, scheduled analysis and versioned memory controls.

The isolated check runner, team Passport, React SSR and interactive Chromium/Vite smoke scripts all passed with Docker and gVisor. The interactive smoke also queries Pip against a real inspected JSX source. Provider responses in the repair and GitHub smoke scenarios are controlled fixtures. The isolated-approval browser journey passed five additional consecutive local runs after an initial GitHub push check timed out. Both platform PR checks subsequently passed.
