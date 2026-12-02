# DualState developer handoff

The private-beta workflow runs from source import or Code Studio through independent Git states, impact analysis, and explicit integration into managed stable. Both themes support touch navigation, keyboard quick switch, reloadable editor links, and dependency inspection. Imported source is kept separate from stable until approval.

## What this milestone adds

- **Isolated candidate checks.** A separate controller leases an immutable candidate, checks its archive checksum, and runs an offline npm profile under gVisor. The profile runs typecheck, build, and test scripts. Candidate status appears in Integration Sandbox. An optional approval rule requires a passing result from the configured profile. Running checks can be cancelled, and the controller cleans up a timed-out or revoked job.
- **Interactive rebases.** Rebase decisions are replayed from frozen revisions and bound to the stopped commit. Users can inspect the next conflict, keep a Git stage, remove a file, or enter corrected text. A clean replay can be copied into a separate state.
- **Scoped membership.** The workspace administrator can issue and rotate named member credentials. API access checks reader, contributor, and maintainer grants on each project. Approval history records the actor and exact candidate. Live events are also filtered against current project access.
- **Operations.** Settings shows pending jobs, disk headroom, runner activity and server error counts. The API has a configurable request limit. The offline backup CLI verifies file hashes, SQLite and Git refs, and repairs worktree links when restoring to a new path.
- **Impact and responsiveness.** The engine resolves direct aliases from the closest checked-in `tsconfig.json`, with no filesystem or package lookup. It batches Git blob reads. Workspace polling reads refs in one call per project and caches file deltas by immutable revision pairs.

## Run and verify

Use Node.js 24 and Git. Run `npm ci`, then `npm run dev`. GitHub snapshot import needs Linux and `prlimit`. See [README.md](README.md) for the application build, [the runner guide](runner/README.md) for operator setup, and [the operations guide](OPERATIONS.md) for member enrollment, backup and restore.

The release verification includes lint, strict TypeScript, 27 Vitest tests, both production builds, and 10 Chromium Playwright tests. Browser coverage includes phone-width layout, accessibility smoke scans, rebase conflict resolution, role-based editing, and the required-check approval gate. The production dependency audit reported zero known vulnerabilities at the time it ran.

The gVisor fixture checks exercised a passing check, a test failure, a 150-second timeout, active cancellation and an offline dependency restored from a curated npm cache. The packaged Docker drill built a candidate, required its checks, approved it as a named maintainer, backed up the stopped app, restored to a new path, and edited the restored Git worktree. This also exercised the older Git bundled in the container.

The Cloud network blocked downloads for Firefox verification. Chromium was verified locally. The Playwright workflow accepts Chromium, Firefox, or WebKit for a manual CI run. A manual assistive-technology pass remains open.

## Performance baseline

These were local synthetic measurements using Node v24.22.3 on the Cloud machine. Times include Git snapshot reads, worker startup, and compiler diagnostics. The fanout fixture reached every downstream module. Each row has one cold measurement and the median of three warm measurements.

| Scenario | Before cold | After cold | Before warm median | After warm median |
| --- | ---: | ---: | ---: | ---: |
| 500 modules, 499 affected | 1,286 ms | 1,032 ms | 564 ms | 471 ms |
| 1,500 modules, 1,499 affected | 1,943 ms | 858 ms | 757 ms | 626 ms |
| Catalog of 8 projects and 64 changed states | 276 ms | 124 ms | 225 ms | 12 ms |

Use `node scripts/benchmark.ts 1500 4` and `node scripts/catalog-benchmark.ts` to repeat the fixtures. Individual samples varied with load. These results do not establish a production latency objective. Vite still reports a large, lazy-loaded Monaco chunk of about 583 kB gzip.

## Where to work next

- `apps/api/src/workspace.ts` owns Git isolation, approval, and rebase replay. `access.ts` owns credentials and scopes. Approval intent survives a retry around the Git ref update.
- `apps/api/src/checks.ts`, `check-archive.ts`, and `runner/worker.mjs` define the queue, immutable export, and execution boundary. Git snapshots remain on the API. Project scripts run only in the isolated check image.
- `apps/api/src/impact.ts` and `module-resolution.ts` implement the deterministic analysis. The frontend consumes shared report types and renders them in Impact Intelligence, Code Studio and Integration Sandbox.
- `apps/api/src/backup.ts` and `maintenance.ts` define the offline backup contract. The packaged API image includes the backup CLI.

Deploy and verify the runner on a dedicated host for the first real project profile. Key remaining work includes SSO and account lifecycle, tamper-resistant audit retention, tenant disk quotas, real-project load testing, Firefox/WebKit verification, external package analysis, and additional runner profiles. See [ROADMAP.md](ROADMAP.md) and [SECURITY.md](SECURITY.md).
