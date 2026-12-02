# Developer handoff

The initial vertical slice supports local project creation and ZIP import, parallel Git worktrees, staged code edits, dependency and compiler reports, alignment notes, and reviewed integration into managed stable. Both themes use the same components. Neon Developer carries the reference's cyan/violet split, central impact and integration panels, and readiness strip.

## Latest milestone

Code Studio now previews and commits Git-backed file renames and deletions. The backend rejects stale revisions and colliding destinations. The preview identifies downstream consumers and compiler diagnostics when a previously resolved relative import breaks. Existing and new-file drafts survive reload in the same browser and can be discarded without a Git write.

## Run and verify

Use Node 24, Git, and `npm ci`, then run `npm run dev`. For the complete workflow and packaged build, see [README.md](README.md). Local verification passed ESLint, strict TypeScript, 7 Vitest tests, separate API and frontend builds, and 4 Playwright tests in installed Chromium. The browser test created two states, opened Monaco, staged and reviewed a change, inspected its impact graph, and approved a candidate. Other browser tests checked phone-width navigation and persisted themes, rename and delete with analysis, and draft restoration and discard. The development server responded through the Vite API proxy. The Docker image built with the managed proxy CA mounted as a BuildKit secret. A Compose container served the SPA, rejected an unauthenticated API request, created a Git-backed state and returned a real compiler report.

The synthetic benchmark `node scripts/benchmark.ts` measured a 100-module dependency chain on this Cloud machine with Node v24.22.3. One cold request took 770 ms. The next five took 524, 395, 386, 389 and 370 ms (median 389 ms). These times include Git snapshots, worker startup and compiler diagnostics. The fixture found 99 affected modules. This is a local baseline, with no production latency or scale claim. Monaco is lazy-loaded and the production build reports a large editor chunk (about 583 kB gzip).

## Code map

- `apps/api/src/workspace.ts` owns SQLite metadata, Git state isolation and integration approvals.
- `apps/api/src/impact.ts` owns static dependency and symbol analysis. `worker.ts` runs it on bounded in-memory source snapshots.
- `packages/shared/src/index.ts` declares the report payloads. React consumes them in `App.tsx` and renders the affected-file graph in `Graph.tsx`.
- `apps/api/src/server.ts` validates transport inputs and serves the production frontend when configured.
- `apps/api/src/workspace.test.ts` and `tests/workspace.spec.ts` cover API and browser behavior.

The [architecture notes](ARCHITECTURE.md) explain the choice of SQLite, the Git approval protocol, and the snapshot boundary. Use [ROADMAP.md](ROADMAP.md) to pick up the first incomplete capability. Drafts are local to the current browser and device. The next incomplete Phase B capability is remote Git import. Remote Git import, tenant authorization, isolated execution, persistent job processing and optional AI providers are outstanding. Compiler coverage is deliberately limited to supported in-memory JS/TS checks. Follow [SECURITY.md](SECURITY.md) before broadening deployment.
