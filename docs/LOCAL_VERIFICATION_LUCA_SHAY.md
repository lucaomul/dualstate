# Local verification handoff for Luca and Shay

Run this later on a provisioned Linux runner. The constrained Work environment is for continued development; nobody needs to run the heavy checks now. PR #8 has been merged into the authorized development branch; full staging and production release remain unapproved.

## Storage and prerequisites

For the unchanged rootless Docker `vfs` build chain, provision at least **20 GiB usable total filesystem capacity**, preferably **25 GiB**, and at least **16 GiB free before starting a full build**. On a shared machine reserve this budget in addition to unrelated files. These are conservative operational estimates, not a measured exact peak. The current 7.84 GiB filesystem exhausted storage at the final live-image layer. VFS copies whole roots for image layers and running containers; logical image sizes understate usage. [Sizing calculation and results](verification/BATCH03_RESULTS.md)

Use Linux, Node 24.22.3, Git, Chromium with Playwright system libraries, Docker with registered `runsc`, sufficient CPU/RAM for host Chromium and two simultaneous 1.25 GiB previews, and an init that reaps orphaned processes. Reserve loopback port 3100. Allow trusted package/image downloads during builds. Runtime containers remain offline with existing limits. These fixtures need no vendor credentials or production repositories.

```bash
node --version
chromium --version
docker info --format '{{.Driver}} {{json .Runtimes}}'
df -h .
docker run --rm --runtime=runsc --network=none alpine:3.20 echo GVISOR_OK
export PLAYWRIGHT_CHROMIUM=/usr/bin/chromium
```

A supported copy-on-write storage driver can reduce amplification, but no lower capacity has been validated. Do not change application code or isolation limits to fit a smaller runner.

## After the authorized development consolidation

PR #8 merged normally at `86448a2d626e30e8db6781bf651eb502dcd5abf0` with the exact original A/B parents. The verified tree was `760462408566655ae95e1f3557e927e6b58c74e8`. Batch 05 implementation is pinned at `46595efdb281a7cbff25d68aa12af401683760fc` on `feat/dualstate-account-controls`. Original A was `72733125b72a7939ea664f01b48bbb770b023413`; original B was `e5af173b0897d1577c0298bb0843db67ca3bf4fd`. Recovery tags `recovery/pre-integration-a-7273312` and `recovery/pre-integration-b-e5af173` preserve them remotely. A later report-only commit may update this handoff; use its exact reviewed SHA or the pinned implementation, never silently substitute a branch tip. To validate unified development directly later:

```bash
# Pinned five-task implementation. Substitute a later exact reviewed SHA explicitly.
export DUALSTATE_UNIFIED_REVISION=46595efdb281a7cbff25d68aa12af401683760fc
git fetch origin "$DUALSTATE_UNIFIED_REVISION"
git worktree add --detach ../dualstate-unified-review "$DUALSTATE_UNIFIED_REVISION"
cd ../dualstate-unified-review
npm ci
PLAYWRIGHT_CHROMIUM=/usr/bin/chromium DUALSTATE_VALIDATION_OUTPUT="$PWD/../unified-evidence" npm run validate:full
```

The original two-head recovery script remains available to reproduce historical evidence. Development consolidation does not remove any pending live workflow or permit a production release.

## Historical revisions and recovery

Preserve both branches: `feat/dualstate-account-controls` and `feat/dualstate-parallel-batch03`. The previously verified immutable inputs are:

- A: `20f1c91f3339c5d1a43998c90f6325fd177d0776`
- B: `e5af173b0897d1577c0298bb0843db67ca3bf4fd`
- Candidate: `da10f29cf1e336e240a7f063eec5675cac9986a1`
- Tree: `d5ea132c55073c9c6a392c19300341ba08720cf0`

Original logs, JSON reports, checksums and a complete Git bundle remain in `/workspace/dualstate-verification`; the checksummed archive is `/workspace/dualstate-verification-evidence.tar.gz`. Save/download that archive before discarding Work. The bundle preserves both parents and complete history. Verify its SHA-256 and `git bundle verify candidate.bundle`; recover with `git clone candidate.bundle recovered`. The repository includes the result, revision, image and smoke-exit records under `docs/verification/`.

Later A commits require a new combined tree and new evidence; historical passes do not certify new code. Do not substitute branch tips silently.

From the reviewed continuation checkout, reproduce the original inputs and execute full verification:

```bash
export DUALSTATE_VALIDATOR="$PWD/scripts/validate.mjs"
bash scripts/verify-batch03.sh
```

For a later review, set `DUALSTATE_AGENT_A` and `DUALSTATE_AGENT_B` to exact reviewed 40-character SHAs first. The script constructs a detached worktree and records both inputs, candidate and tree. Its synthetic commit timestamp may differ; compare trees and parents. It does not merge PRs, publish branches, or deploy.

## Development profile on constrained Work

```bash
npm ci
export PLAYWRIGHT_CHROMIUM=/usr/bin/chromium
DUALSTATE_VALIDATION_OUTPUT=/workspace/dualstate-current-validation npm run validate:light
```

This explicit opt-in runs Vitest, lint, TypeScript, production build and serial Chromium when installed. It inspects only existing approved check/structured/SSR images and executes bounded smokes; missing resources remain PENDING. It never pulls or builds images. Override image tags with immutable IDs through `DUALSTATE_VALIDATION_CHECK_IMAGE`, `DUALSTATE_VALIDATION_STRUCTURED_IMAGE`, and `DUALSTATE_VALIDATION_SSR_IMAGE`. Default tags match the preserved local Batch 03 images. Source, profile and image identities are recorded.

A successful light invocation exits zero **only for the checks it selected**; summary status remains **PENDING**, because full live validation is deferred. Selected test failures exit nonzero. Chromium absence is PENDING, not PASSING. CI and server approval policies are unchanged.

## Full profile and individual commands

On the sufficiently provisioned combined checkout:

```bash
DUALSTATE_VALIDATION_OUTPUT="$PWD/../full-evidence" npm run validate:full
```

For original commits predating the profile, use the invoking checkout's absolute validator as shown above. Full mode first runs the same core checks and Chromium, then builds these unchanged trusted profiles:

```bash
docker build -t dualstate-check-runner:validation runner
docker build --build-arg STRUCTURED_TESTS=1 -t dualstate-check-runner:validation-structured runner
node runner/react/build-image.mjs dualstate-check-runner:validation
node runner/live/build.mjs dualstate-react:local
docker build --build-arg BASE=dualstate-live:local -t dualstate-live:validation-vue -f runner/live/vue/Dockerfile runner/live
docker build --build-arg BASE=dualstate-live:validation-vue -t dualstate-live:validation -f runner/live/svelte/Dockerfile runner/live
```

For a private build CA, use the profile Dockerfiles' supported `--secret id=npm_ca,src=/absolute/trusted-ca.pem` on Vue/Svelte build commands; retain TLS verification. Build failure is not runtime test evidence. Do not repeat a storage failure without increasing capacity.

The full profile resolves immutable image IDs and executes the following (or run individually with IDs you recorded):

```bash
check=$(docker image inspect dualstate-check-runner:validation --format '{{.Id}}')
structured=$(docker image inspect dualstate-check-runner:validation-structured --format '{{.Id}}')
ssr=$(docker image inspect dualstate-react:local --format '{{.Id}}')
live=$(docker image inspect dualstate-live:validation --format '{{.Id}}')
printf '%s\n' "$check" "$structured" "$ssr" "$live"
CI=1 npm run test:e2e -- --workers=1 --trace=retain-on-failure --reporter=list,json
node scripts/smoke-team-passport.mjs "$check" "$live"
node scripts/smoke-react-preview.mjs "$ssr"
node scripts/smoke-live-browser.mjs "$live"
node scripts/smoke-vue-preview.mjs "$live"
node scripts/smoke-vue-preview.mjs "$live" --svelte
node scripts/smoke-runner.mjs "$structured" --structured --retry-result --recover-orphan --cancel --timeout
```

The structured image is required for structured evidence; the default check image runs repository scripts. The team smoke uses controlled GitHub/Builder transports and local signed identities; it does not establish hosted-provider readiness.

## Evidence and review

The profile writes per-step logs, Chromium JSON and failed traces, and `summary.json` with source/tree, dirty status, profile, immutable image IDs, exit codes and deferred checks. Use a clean detached candidate; a dirty run cannot certify a committed revision. Save the candidate bundle, `revisions.txt`, the whole result directory and a checksum manifest. Capture `docker ps -a` before/after, `docker info`, `df -h` and storage high-water measurements while builds and simultaneous sessions run. Review fixture identifiers before removing retained containers; never bulk-delete other users' containers.

Success requires all requested steps exit zero and full summary PASSED, zero unexpected/flaky browser cases, no unexplained retained fixture containers, and exact candidate/image provenance. An expected failure/timeout/cancellation scenario counts as successful only when the smoke's assertions pass. Any unexecuted check remains PENDING. Record storage-blocked live-browser, Vue, Svelte and simultaneous-preview workflows exactly as **ENVIRONMENT BLOCKED — REQUIRES LARGER RUNNER**. Never classify them as application failures or passes.

Report results for PR review with exact A/B/unified revision/tree, runner specification and storage peak, immutable images, command/exit-code table, browser counts, artifact location/checksums and failed traces or blockers. PR #8 is already development-merged; these results support later staging review. Do not merge PR #7 or release/deploy without separate authorization. Hosted Supabase, vendor BYOK, GitHub protection/revocation, Vercel and Stripe tests still need authorized staging access. Shay's production frontend remains separate and unchanged.
