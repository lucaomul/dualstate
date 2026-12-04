# Batch 03 combined candidate verification — 2026-12-04

**Verdict: NOT READY FOR INTEGRATION — full live gVisor verification remains infrastructure-blocked.** No application defect was confirmed. No application code was changed, and nothing was pushed, merged into a shared branch, or deployed.

## Exact candidate

- Agent A: `20f1c91f3339c5d1a43998c90f6325fd177d0776`
- Agent B: `e5af173b0897d1577c0298bb0843db67ca3bf4fd`
- Local synthetic candidate: `da10f29cf1e336e240a7f063eec5675cac9986a1`
- Candidate tree: `d5ea132c55073c9c6a392c19300341ba08720cf0`
- Detached worktree: `/workspace/dualstate-batch03`; clean at completion. Original checkout preserved.
- `candidate.bundle` contains the exact candidate and complete history; `git bundle verify` passed. `revisions.txt` records the inputs. The recovery document was read from the exact A commit; a copy is in `recovery-instructions.md`.

## Results

| Check | Result | Evidence |
| --- | --- | --- |
| Docker container startup | PASS | Alpine container printed DOCKER_OK |
| gVisor container startup | PASS | Same container under runsc printed GVISOR_OK |
| Chromium automation health | PASS | Two independent Playwright contexts loaded and closed a loopback HTTP page; chromium-health.log |
| npm ci | PASS | npm-ci.log |
| Lint | PASS | lint.log |
| TypeScript | PASS | typecheck.log |
| Vitest | PASS: 159 tests, 40 files | vitest.log |
| Production build | PASS | build.log; existing chunk-size warning |
| Six previously failing Chromium cases | PASS: 6/6; no skipped, unexpected or flaky cases | focused.json, focused.log |
| Full Chromium | PASS: 45/45; no skipped, unexpected or flaky cases | chromium.json, chromium.log |
| gVisor React/Vite SSR and host Chromium UI | PASS | smoke-react.log; exact revision renders, saved historical replay after renderer restart, removal and access checks |
| Structured gVisor runner | PASS | smoke-runner.log; success, intentional test failure, timeout, cancellation, result retry, scoped orphan cleanup, exact-candidate evidence and approval rules |
| Default gVisor runner | PASS | smoke-runner-plain.log; success, intentional test failure, retry and orphan cleanup |
| Default runner rejects ordinary stdout as structured evidence | PASS | smoke-runner-plain-output.log; --check-plain-output |
| Team passport with default runner and static previews | PASS | smoke-team-check-only.log; two signed clients, real Git, check evidence, peer approval and controlled publication fixture |
| Live-browser image build | FAILED: infrastructure storage | build-live.log: no space left on device during final chmod layer |
| Full team passport with simultaneous live previews | ENVIRONMENT BLOCKED — REQUIRES LARGER RUNNER | No completed live image; static-preview result above does not cover live previews |
| Interactive React, Vue and Svelte gVisor smokes | ENVIRONMENT BLOCKED — REQUIRES LARGER RUNNER | Same missing live image; Vue/Svelte build stages were not started |

Intentional failing/timeout/cancelled fixtures in the runner smoke were expected outcomes and their assertions passed. No application test failed. Firefox/WebKit were outside this requested Chromium/gVisor verification scope.

The initial CLI Chromium probes used about:blank/data URLs. Managed URL policy blocked those schemes; the later HTTP Playwright probe and all Chromium tests passed. This is distinct from the old environment's thread exhaustion.

## Infrastructure limitation

Docker is rootless with `vfs`, backed by the same 8,417,406,976-byte filesystem (7.84 GiB) as the workspace. The live build exhausted it despite no process/thread exhaustion. Chromium installation itself completed; BuildKit could not allocate the next full VFS snapshot at the final permission step. The failure was not retried.

Deleting this run's disposable BuildKit cache recovered about 3.9 GiB available space. Successful images and all test evidence were retained. No fixture containers remain; see containers-before.txt and containers-after.txt. Image identities are in images.txt. A structured runner image was built using the repository-supported `--build-arg STRUCTURED_TESTS=1`; the recovery document's default image does not enable its final structured smoke.

## Capacity required for the remaining workflows

For the same unmodified Dockerfiles and VFS driver, provision **at least 20 GiB usable total filesystem capacity**, with **25 GiB preferred**. This means about 12.2 GiB more total capacity than this environment. On a shared runner, reserve the corresponding budget in addition to unrelated data. Docker's logical image sizes alone substantially understate VFS usage.

Sizing basis (decimal package measurements converted approximately to GiB):

- The successful check/SSR images, host tools, repository and dependencies already consume roughly 3.6–4 GiB after failed-build cache cleanup.
- The build log reports Chromium adds 739 MB to an SSR root of roughly 0.28 GB. TypeScript and Playwright add another 38 MB. A live root therefore approaches 1.05 GB before Vue/Svelte.
- The live Dockerfile adds five filesystem snapshots (apt install, three COPY steps, chmod). VFS deep-copies roots, adding roughly 5 GiB rather than only package deltas.
- Vue adds WORKDIR/COPY/install/COPY snapshots and Svelte adds another install snapshot. Allow roughly 5–6 GiB more for these approximately 1.1–1.2 GB roots and build working data.
- Two simultaneous live containers can require about 2–2.5 GiB of additional VFS roots, plus transient build/export space and check containers. Preview /work and /tmp are tmpfs and also need RAM; they do not replace Docker's disk requirement.

This produces roughly 16–18 GiB working usage before a modest reserve, hence a 20 GiB operational floor and 25 GiB preferred provision. **This is a capacity estimate, not a measured exact peak or a proven byte-exact minimum**: the final Vue/Svelte roots and complete-build peak cannot be measured here. An appropriately provisioned rerun must confirm high-water usage. A supported copy-on-write Docker driver would reduce amplification, but no driver change was attempted and no lower capacity was validated.

The replacement runner also needs Node 24.22.3, Git, configured Chromium/Playwright dependencies, registered runsc, an init that reaps orphaned children, package/image download access for trusted builds, loopback port 3100, and CPU/RAM headroom for two 1.25 GiB isolated previews plus host Chromium. No production credentials are needed.

## Remaining verification

Use this exact candidate tree, build the live base then Vue and Svelte profiles as recorded in recovery-instructions.md, and capture immutable IDs. Run smoke-team-passport with BOTH check and live IDs, smoke-live-browser, and smoke-vue-preview with and without --svelte. Record Docker storage high-water usage and compare fixture container inventory before/after. Do not mark the candidate integration-ready until these workflows pass. Existing passing evidence remains attached to this exact tree.
