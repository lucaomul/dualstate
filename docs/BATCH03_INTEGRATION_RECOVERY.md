# Batch 03 integration recovery

## Verdict

**NOT VERIFIED — ENVIRONMENT BLOCKED.** The inspected Agent A head was `2876f8a3ea344965791b4255a5056ef1ded9f411`, Agent B was `e5af173b0897d1577c0298bb0843db67ca3bf4fd`, and their local combined candidate was `3155e6a226a2fc333223b12adcb015a9df96db14` with tree `6273318778db248fae3f72d12bbaff3859f43d46`. Both branches had two successful hosted checks. PR #8 remains a draft. The local checkout and combined worktree were clean before this report.

The workstreams have no changed-file overlap from their shared baseline and Git combines them without conflicts. The combined code passed 159 Vitest tests across 40 files, lint, TypeScript, and production build in the earlier run at `d3afef4`. Its difference from `3155e6a` is documentation only. The bounded preflights below failed on December 4, 2026, so additional full suites were held for a healthy runner.

## Failure classification

| Case | Recorded evidence | Assessment |
| --- | --- | --- |
| Narrow-screen Pip | GitHub run `47307985786` reported a 60-second test timeout at `tests/persistent-companion.spec.ts:148`. The annotation had no locator or teardown detail and full log retrieval returned HTTP 403. The same SHA passed all 45 journeys on rerun with existing timeouts. | Intermittent timeout. Root cause unresolved. |
| Both collaboration journeys | The local serial run reached `browserContext.newPage: Target crashed` before the affected page could be exercised. A later minimal Chromium probe failed at `pthread_create` with errno 11. | Browser/runtime failure. |
| Stripe checkout | The trace shows the checkout POST returned 200. Chromium attempted the exact expected Stripe destination and recorded `net::ERR_ABORTED` on that document request. The test remained on `#team` and failed its URL assertion. | Navigation aborted. The trace alone cannot distinguish browser pressure from a fixture or application race. Retest this case separately on a healthy runner. |
| Feature-map overlap | The full 60-second timeout ended in `second.close()` at line 130. Chromium logged renderer fork and thread failures before teardown. The log shows no failed feature-map assertion. | Browser resource failure with teardown timeout. |
| Feature-map assignment | The test was interrupted. Playwright reported `browserContext.close: Test ended` at `developer.close()` on line 185 and captured Chromium thread creation failures. | Interrupted with browser resource failure. The application result is unavailable. |

The earlier two-worker local Chromium run finished with 38 passes and 7 failures. The first serial rerun ended with 10 passes, 4 failures, 1 interrupted case and 30 unexecuted cases. The later exact-head attempt was stopped after repeated browser launch or page crashes, before the remainder of the suite ran. None of these runs verified the combined browser suite.

## Host and worker evidence

The host reported about 30,877 tasks and 32,033 MiB of available memory. All 30,614 observed zombies were parented by PID 1, which was running `tail -f /dev/null`. The largest groups were Git (27,914), Chromium and Crashpad (1,508 combined), and container shims (356). These are exited processes that only their parent can reap. There were no live test browsers, test workers or DualState containers to clean up. Docker reported zero running or stopped containers.

The visible cgroup reported `pids.max=max`, no PID limit events and no memory OOM events. The effective task limit is not visible from this shell. A bounded two-context Chromium probe failed to create a thread with errno 11. A minimal, network-disabled gVisor probe exited 125 when Docker could not spawn the container shim. Previous probes reproduced the launch failure with both the baseline and combined images. These failures precede execution of application tests.

An earlier local image overlay made `/opt/react/live.mjs` unreadable to the sandbox user. Rebuilding the overlay with mode `0644` corrected that packaging error. The repository's profile Dockerfiles already install that mode. With the corrected image, full workflow evidence still could not be collected because the executor could not reliably start Chromium and Docker processes.

## Compatibility review

- Agent A's event replay headers and operations fields are additive. Clients handle a replay reset with a fresh authorized read. The Git writer and GitHub publication paths still bind changes to exact revisions and recheck authorization before remote actions.
- Agent B's render integrity and provider receipts use SQLite side tables. Recurring jobs use additive fields and an occurrence uniqueness index. Pause pending recurring series before a rollback to an older worker because the older worker cannot schedule the next occurrence. After a restore, confirm historical render integrity and read-only state before enabling the runner.
- The live broker and worker keep the existing revision, action and frame contracts. Build from the combined tree so the runtime image actually contains Agent B's worker. Independent CI checks do not establish this combined browser and runtime result.

## Reproduce on a healthy runner

Use a fresh Linux runner with an init that reaps orphaned children, Node `24.22.3`, Git, Chromium with Playwright's system dependencies, and Docker with registered `runsc`. Provide enough process, CPU and memory headroom for the reference browser and two simultaneous 1.25 GiB isolated previews. Reserve loopback port 3100. Allow package and image downloads while building the trusted images. Runtime containers remain offline and use the repository's existing limits. These fixtures need no vendor credentials or production repository access.

Fetch both branches and use a temporary detached checkout. Save the two SHAs and synthetic candidate tree alongside the test reports. A newer branch head requires a new candidate and new evidence.

```bash
set -euo pipefail
git clone https://github.com/lucaomul/dualstate.git
cd dualstate
agent_a=$(git rev-parse origin/feat/dualstate-account-controls)
agent_b=$(git rev-parse origin/feat/dualstate-parallel-batch03)
tree=$(git merge-tree --write-tree "$agent_a" "$agent_b")
candidate=$(git -c user.name='DualState verification' -c user.email=verification@localhost \
  commit-tree "$tree" -p "$agent_a" -p "$agent_b" -m 'Local Batch 03 integration verification')
printf 'A=%s\nB=%s\ncandidate=%s\ntree=%s\n' "$agent_a" "$agent_b" "$candidate" "$tree"
git switch --detach "$candidate"
npm ci
npm run lint
npm run typecheck
npm test
npm run build

export CI=1
export PLAYWRIGHT_CHROMIUM=/usr/bin/chromium
focus='quiet hours, scoped memories|named collaborators merge offline edits|a collaborator sees committed HTML|only the owner can start Stripe checkout|contributors confirm source evidence|a project maintainer assigns confirmed work'
PLAYWRIGHT_JSON_OUTPUT_FILE=focused.json npm run test:e2e -- --workers=1 --grep "$focus" --trace=retain-on-failure --output test-results/focused --reporter=list,json
PLAYWRIGHT_JSON_OUTPUT_FILE=chromium.json npm run test:e2e -- --workers=1 --trace=retain-on-failure --output test-results/chromium --reporter=list,json

# Install Firefox and WebKit with their system dependencies if those browsers are absent.
npx playwright install --with-deps firefox webkit
for browser in firefox webkit; do
  DUALSTATE_E2E_BROWSER="$browser" PLAYWRIGHT_JSON_OUTPUT_FILE="$browser.json" \
    npm run test:e2e -- --workers=1 --grep "$focus" --trace=retain-on-failure --output "test-results/$browser" --reporter=list,json
done

# Run these after the host browser suites exit.
docker build -t dualstate-check-runner:batch03-review runner
node runner/react/build-image.mjs dualstate-check-runner:batch03-review
node runner/live/build.mjs dualstate-react:local
docker build --build-arg BASE=dualstate-live:local -t dualstate-live:batch03-vue -f runner/live/vue/Dockerfile runner/live
docker build --build-arg BASE=dualstate-live:batch03-vue -t dualstate-live:batch03-review -f runner/live/svelte/Dockerfile runner/live
check=$(docker image inspect dualstate-check-runner:batch03-review --format '{{.Id}}')
live=$(docker image inspect dualstate-live:batch03-review --format '{{.Id}}')
ssr=$(docker image inspect dualstate-react:local --format '{{.Id}}')
printf 'check=%s\nlive=%s\nssr=%s\n' "$check" "$live" "$ssr"
node scripts/smoke-team-passport.mjs "$check" "$live"
node scripts/smoke-react-preview.mjs "$ssr"
node scripts/smoke-live-browser.mjs "$live"
node scripts/smoke-vue-preview.mjs "$live"
node scripts/smoke-vue-preview.mjs "$live" --svelte
node scripts/smoke-runner.mjs "$check" --structured --retry-result --recover-orphan --cancel --timeout
```

Capture the Playwright JSON results, relevant failed traces and all smoke exit codes. The team smoke covers the two signed clients, Git worktrees, revision-bound previews, Builder proposal, candidate checks, Pip, peer approval and publication to a controlled Git fixture. The runner smoke exercises scoped orphan cleanup and evidence retry. On a dedicated fixture host, compare the DualState fixture container inventory before and after the smokes. Review any retained container against the run's identifiers before cleaning it up.

## Continued development on constrained Work

Full live-browser, Vue, Svelte and simultaneous-preview workflows are **ENVIRONMENT BLOCKED — REQUIRES LARGER RUNNER**. The preserved candidate passed 159 Vitest tests, six recovery browser cases, all 45 Chromium journeys, SSR, structured/default runners and the static-preview team smoke. The later live-image build exhausted the 7.84 GiB filesystem; it was not retried. See [preserved results](verification/BATCH03_RESULTS.md) and the [executable Luca/Shay runbook](LOCAL_VERIFICATION_LUCA_SHAY.md). `validate:light` is opt-in and reports heavy checks PENDING; it does not change CI or approval requirements.
