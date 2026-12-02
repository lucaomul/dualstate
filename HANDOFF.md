# Developer handoff

The initial vertical slice supports local project creation and ZIP import, parallel Git worktrees, staged code edits, dependency and compiler reports, alignment notes, and reviewed integration into managed stable. Both themes use the same components. Neon Developer carries the reference's cyan/violet split, central impact and integration panels, and readiness strip.

## Latest milestone

- **Code workspace** supports bounded, read-only GitHub branch imports, with provenance displayed in Project Overview. The Cloud smoke test imported this repository’s real feature branch at `9acb3e6`, then compared the imported stable SHA with the remote SHA.
- **Parallel states** have paginated Git commit activity, reversible archive and restore, and server-sent change events with HTTP polling fallback.
- **Impact intelligence** has a persistent, cancellable SQLite job queue for committed states. Graphs show changed files, direct dependencies and transitive consumers. Literal dynamic imports and CommonJS require calls contribute edges.
- **Integration** accepts whole states or explicit paths. Reports show actual Git conflict stages for small text files. Approving a partial candidate preserves omitted source-state changes. Inline text resolution replays the frozen candidate inputs in a detached worktree and runs analysis on the result. Stable remains unchanged until approval.
- **Code Studio** continues to support revision-checked file lifecycle operations, analysis before committing, and browser-persisted drafts.

## Run and verify

Use Node 24, Git, and `npm ci`, then run `npm run dev`. GitHub import requires Linux and `prlimit`. See [README.md](README.md) for the packaged build.

Verified ESLint, TypeScript, both production builds, 15 Vitest tests and 5 Chromium end-to-end tests, including phone-width layout, state archive/restore, and conflict resolution before approval. The packaged Docker application passed a smoke test for SPA serving, bearer authentication, Git state creation and a completed durable compiler job.

The synthetic benchmark `node scripts/benchmark.ts` measured a 100-module dependency chain on this Cloud machine with Node v24.22.3. One cold request took 768 ms. The next five took 404, 424, 461, 462 and 399 ms (median 424 ms). These times include Git snapshots, worker startup and compiler diagnostics. The fixture found 99 affected modules. This is a local baseline, with no production latency or scale claim. Monaco is lazy-loaded and the production build reports a large editor chunk (about 583 kB gzip).

## Code map

- `apps/api/src/workspace.ts` owns SQLite metadata, Git state isolation and integration approvals.
- `apps/api/src/impact.ts` owns static dependency and symbol analysis. `worker.ts` runs it on bounded in-memory source snapshots. `jobs.ts` owns the durable state-analysis queue.
- `packages/shared/src/index.ts` declares the report payloads. React consumes them in `App.tsx` and renders the affected-file graph in `Graph.tsx`.
- `apps/api/src/server.ts` validates transport inputs and serves the production frontend when configured.
- `apps/api/src/workspace.test.ts` and `tests/workspace.spec.ts` cover API and browser behavior.

The [architecture notes](ARCHITECTURE.md) explain the choice of SQLite, the Git approval protocol, and the snapshot boundary. Use [ROADMAP.md](ROADMAP.md) to pick up the first incomplete capability. Drafts are local to the current browser and device. Remaining work includes state rebase previews, binary and delete/modify conflict resolution, tenant authorization, isolated execution, private Git credentials and optional AI adapters. Compiler coverage is deliberately limited to supported in-memory JS/TS checks. Follow [SECURITY.md](SECURITY.md) before broadening deployment.
