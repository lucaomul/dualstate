# DualState Batch 03 workstreams

Both branches start at `7499e32991a0cb150256d2069026313f44ed9d13`. The branch head, clean starting tree and two successful checks on open PR #7 were verified. The baseline report records 135 Vitest tests, 45 Chromium journeys and the two-developer gVisor smoke.

| Area | Agent A | Agent B | Shared contract | Integration order |
| --- | --- | --- | --- | --- |
| Writer, storage and recovery | Owns `server.ts`, `workspace.ts`, `git.ts`, `maintenance.ts`, backup, readiness, events, gateway, auth and membership modules under `apps/api/src/`; owns their tests and recovery scripts | Reads these modules for context | One writable Git data root, exact refs, current grants, scoped event cursors, additive health fields | A validates infrastructure independently before the combined candidate |
| Historical output | Owns backup policy and runner provisioning | Owns `saved-previews*`, `react-preview.ts`, `ApplicationPreview.tsx` and their focused tests | Retained output scoped by project and exact SHA; existing sanitized-render API and `saved-previews.sqlite` | Additive schema and backward-compatibility tests first |
| Svelte preview updates | Owns `live-preview.ts`, `runner/live/broker.mjs`, sandbox and host lifecycle | Owns `runner/live/live.mjs`, `runner/live/svelte/` and `scripts/smoke-vue-preview.mjs` | Existing broker actions, `vite-hmr` / `reload` result, revision, bounded diagnostics | Retest React and Vue when the Svelte worker changes |
| Pip scheduled workflows | Owns shared events and auth | Owns `companion*.ts`, `CompanionDesk.tsx`, `packages/shared/src/companion.ts` and its browser suite | Existing project and account grants, private in-app inbox, `companion.sqlite`, idempotent check dispatch | Validate recurrence and revocation on the combined candidate |
| Provider execution evidence | Owns connection and auth architecture | Owns `builder*.ts`/ `builder*.tsx` and `packages/shared/src/builder.ts` | Existing SSE and provider origin allowlist, same encrypted credentials and user/tenant boundaries, `builder.sqlite` | Verify usage limits, streamed errors and consumers before joining |
| Account portability | Owns authentication, organization membership and authorization middleware | Owns `account-routes.ts`, `account-store.ts`, `PersonalAccount.tsx`, `account-controls.test.ts` and `tests/account-controls.spec.ts` | Current actor mapping, existing export route, `access.sqlite`; any account table migration must be additive | Recheck exports and account closure against new writer recovery |
| Coordination-sensitive files | Sole edit owner for `packages/shared/src/index.ts`, `apps/web/src/App.tsx`, root manifests and lockfiles, CI, Compose, Playwright config, all shared-route registration and central migrations | Requests a narrowly specified patch for changes to these files | Optional fields, stable paths and errors, migration plan and rollout ordering | Agree and land shared contract changes before any consumer depends on them |

API paths without a directory prefix in the table are under `apps/api/src/`; React component paths are under `apps/web/src/`. Agent B owns new tests adjacent to its modules and the two named browser suites `tests/persistent-companion.spec.ts` and `tests/account-controls.spec.ts`. Agent B can add distinct documentation under `docs/agent-b/`. A owns the shared inventory, engineering reports, root operations and security documents. Agent B's Svelte profile lockfile is its one separately owned dependency lock. Keep all other unassigned paths unchanged or ask A to assign the edit first.

The split follows existing route/service boundaries. A retains application composition, deployment and storage fencing. B's preview work stays inside the pinned worker image, and its storage changes stay within existing service stores. Backup compatibility is reviewed after any B migration. Shared-contract changes need a file, request/response diff, migration requirements and relevant test before work proceeds.

## Git and review

- A works on `feat/dualstate-account-controls` and reports through PR #7. B uses an independent checkout of `feat/dualstate-parallel-batch03`.
- B opens a draft PR **against `feat/dualstate-account-controls`**, identifying the immutable Batch 03 baseline and the B head. Each agent pushes only its own verified milestones. Shay's separately maintained production frontend is outside both workstreams.
- A verifies the baseline is an ancestor of B, reviews the changed-file list and contracts, and constructs a combined candidate in a fresh temporary worktree using the exact reviewed A and B SHAs. Resolve conflicts in that worktree, preserve PR history and record both input revisions and the candidate tree. Run lint, type checks, the production build, all Vitest tests, Chromium journeys and available isolated smoke tests on the combined candidate. Review migrations, rollback and old clients. Keep the candidate off shared branches until explicitly authorized. No force-pushes, merges or deployments.
- Coordinate shared-file requests in the PR and keep a recoverable working tree. Independent green branches do not substitute for combined verification.

[Copy-ready Agent B handoff](AGENT_B_BATCH03_HANDOFF.md)

## Unified development after PR #8

The user explicitly authorized development integration and unified Batch 05 work on December 4, 2026. PR #8 merged normally at `86448a2d626e30e8db6781bf651eb502dcd5abf0`, preserving both reviewed histories. The ownership split above describes the pre-integration workstreams; the unified continuation may now edit the merged Builder, Pip and adapter modules needed for the five authorized objectives, with tests and reviewable commits on `feat/dualstate-account-controls`. Shay's separate production frontend stays untouched. This authorization does not permit a production release, PR #7 merge, force-push, weakened security gates or false heavy-validation claims.
