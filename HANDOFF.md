# Developer handoff

The initial vertical slice supports local project creation and ZIP import, parallel Git worktrees, staged code edits, dependency and compiler reports, alignment notes, and reviewed integration into managed stable. Both themes use the same components. Neon Developer carries the reference's cyan/violet split, central impact and integration panels, and readiness strip.

## Latest milestone

- **Workspace and navigation** now offer keyboard file and page search, reloadable routes, action cards, a connection indicator, and touch controls that focus the active state on narrow screens.
- **Code Studio** has closable file tabs, a collapsible mobile explorer, inline draft status, and a review-first save shortcut.
- **Impact review** keeps the selected module in an inspector so users can browse the dependency map before opening a file.
- **Integration Sandbox** adds configurable merge order, per-file Git patches, explicit approval in a keyboard-accessible dialog, and guided resolution for text, binary and delete/modify conflicts.
- **Parallel states** can preview a rebase against current stable, inspect conflicts, and create a clean rebased copy without updating the original branch.

## Run and verify

Use Node 24, Git, and `npm ci`, then run `npm run dev`. GitHub import requires Linux and `prlimit`. See [README.md](README.md) for the packaged build.

Verified ESLint, strict TypeScript, 17 Vitest tests, both production builds, and 7 Chromium end-to-end tests, including an axe accessibility smoke scan of the workspace and command dialog. A clean Docker image build and container smoke test verified SPA serving, bearer access, candidate patch review, stable approval, and creation of a rebased state. The new browser coverage exercises navigation history, keyboard file search and draft review, mobile navigation, the dependency inspector, integration review and rebase copies. Firefox verification in Cloud was blocked by the browser download policy.

The synthetic benchmark `node scripts/benchmark.ts` measured a 100-module dependency chain on this Cloud machine with Node v24.22.3. One cold request took 768 ms. The next five took 404, 424, 461, 462 and 399 ms (median 424 ms). These times include Git snapshots, worker startup and compiler diagnostics. The fixture found 99 affected modules. This is a local baseline, with no production latency or scale claim. Monaco is lazy-loaded and the production build reports a large editor chunk (about 583 kB gzip).

## Code map

- `apps/api/src/workspace.ts` owns SQLite metadata, Git state isolation and integration approvals.
- `apps/api/src/impact.ts` owns static dependency and symbol analysis. `worker.ts` runs it on bounded in-memory source snapshots. `jobs.ts` owns the durable state-analysis queue.
- `packages/shared/src/index.ts` declares the report payloads. React consumes them in `App.tsx` and renders the affected-file graph in `Graph.tsx`.
- `apps/api/src/server.ts` validates transport inputs and serves the production frontend when configured.
- `apps/api/src/workspace.test.ts` and `tests/workspace.spec.ts` cover API and browser behavior.

The [architecture notes](ARCHITECTURE.md) explain the choice of SQLite, the Git approval protocol, and the snapshot boundary. Use [ROADMAP.md](ROADMAP.md) to pick up the first incomplete capability. Drafts are local to the current browser and device. Remaining work includes interactive rebase conflict resolution, tenant authorization, isolated execution, private Git credentials and optional AI adapters. Compiler coverage is deliberately limited to supported in-memory JS/TS checks. Follow [SECURITY.md](SECURITY.md) before broadening deployment.
