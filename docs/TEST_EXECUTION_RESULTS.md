# DualState 2 execution results

## Pip explains active review blockers

Eight focused Chromium journeys passed along with lint, type checks, production build and the Pip rule tests. When peer review is enforced, Pip uses the same current membership and revision policy as the approval endpoint. The browser test verifies that an active request for changes appears as a blocker linked to the exact report and candidate.

## Builder rejection and full regression

The Builder proposal owner can reject or restore a draft without writing Git. The browser rejected a draft, reloaded, restored it, and still required analysis and explicit acceptance to commit. A different project contributor could not change the private proposal. The full local run passed 110 Vitest tests and 39 Chromium journeys. Lint, type checks, production build and the production dependency audit passed.

## Interactive preview recovery

Three preview-related API tests passed along with lint, type checks and build. The isolated browser smoke hot-updated a reviewed Builder change, restarted the browser at the accepted revision, and exercised both a missing entry and a real React runtime exception. A controlled broker response verified timeout classification and that the API excludes arbitrary error text.

## Independent maintainer review policy

All four focused Chromium access journeys passed with lint, strict type checks and the production build. With the policy enabled, a self-review and a current request for changes both prevented approval. Demoting the reviewing maintainer also blocked approval. After a second active maintainer reviewed the exact candidate, the UI enabled explicit approval and the Passport retained that review.

## Builder attempt history and recovery

All 109 Vitest tests passed, including cancellation metadata and stale retry rejection. Four focused Builder and Pip Chromium journeys passed. The browser observed a real error from the controlled provider transport, reloaded, restored the request details from conversation history, and verified that preparation itself made no provider request. Explicit resend returned a proposal that still required diff review, analysis and manual acceptance. Lint, type checks and production build passed.

## Revision-bound review discussion

Fifteen Git workspace tests and all three focused Chromium preview journeys passed. A reader cannot post, a mismatched revision returns 409, and a conflict-resolution report carries the original note and revision. The reference browser posts and reads a note alongside the combined preview. A browser assertion was adjusted to account for the rendered author prefix.

## Approved evidence in the GitHub pull request

Ten focused GitHub and evidence tests and one Chromium publication journey passed. The transport fixture rejected a returned PR with a mismatched base and preserved the local report for retry. The two-user smoke now makes an authenticated private Builder request through the OpenAI adapter, reads the revision-bound draft, explicitly saves it, and publishes the approved candidate to a local Git remote behind a controlled GitHub API. It verifies the ordered input commits and the actual isolated check run in the submitted PR body. Lint, type checks and production build also passed.

## Future State application comparison

Three focused Chromium preview journeys passed. Both input applications render from pinned checkpoints, stale build inputs are rejected, and an older report retains its original application output after a state advances. The signed two-developer gVisor smoke drove the reference UI through two simultaneous live previews, built their candidate, and compared the live candidate with frozen stable. It also collected Pip dependency evidence, ran the isolated check, enforced approval and pushed to a local Git remote behind a controlled GitHub API.

## Builder draft to live application

Baseline at `420aa46` passed lint, type checks, production build, 109 Vitest tests and 37 Chromium journeys. Four focused Builder and Pip browser journeys passed after the change. The isolated live-browser smoke used an authenticated controlled provider request and a real gVisor Chromium/Vite session. It observed the original output while the replacement was a draft, then verified the accepted Git commit, updated output, HMR and the unchanged stable revision. The first run exposed an ambiguous label locator. The test passed after the update status was given its own element.

## Feature ownership to review

Two independently authenticated contributors claimed a confirmed feature, edited the same source file, inspected both commit IDs in State Radar and opened their comparison. The browser then built the combined report, observed a real Git conflict, and verified the source states and stable base. It opened Code Studio at the claimed path and started a private Builder room. The other contributor's direct read returned 404. The planning prompt remained unsent. Related Builder and Pip browser journeys still exercised reviewed replacement drafts using controlled providers.

The API tests cover exact-revision feature matching, unrelated confirmed paths and rejection of cross-project reads. An intermediate hosted run failed because the browser test clicked the first Pip evidence disclosure, whose position can vary after analysis. The corrected test selects the work-overlap finding before opening its evidence.

The baseline recheck confirmed the previous hosted Firefox accessibility fix and the Chromium checks succeeded. [Firefox](https://github.com/lucaomul/dualstate/actions/runs/47240676850) · [Chromium](https://github.com/lucaomul/dualstate/actions/runs/47240936155)

## Browser access fixture teardown

One local full Chromium run passed 36 journeys and timed out in the existing member-enrollment journey. The two access tests that use the default page fixture now close its browser context before stopping their private API server. This closes the attached request client as well as the page. Three consecutive runs passed all nine access journeys against the clean patched install. [Earlier GitHub push verification for the combined-candidate feature](https://github.com/lucaomul/dualstate/actions/runs/47265240640) · [Earlier PR verification](https://github.com/lucaomul/dualstate/actions/runs/47265246282)

## Monaco dependency audit

Updated the existing Monaco transitive DOMPurify override to 3.5.0 following the new high-severity advisory. A clean `npm ci` installed 3.5.0, the production build and all 109 Vitest tests passed, and `npm audit --omit=dev` reported zero vulnerabilities. Five focused Chromium journeys passed across feature ownership, state comparison, Builder and application previews. [Dependency advisory](https://github.com/advisories/GHSA-hrxw-jjj6-2g2j)

## Review inbox check status

Lint, TypeScript, the production build, all 109 Vitest tests and all 37 Chromium journeys passed. The pending inbox joins one page of reports with the configured check profile. API integration tests check the transition from not requested through running and failure to a passing rerun, then verify that the approved candidate leaves the pending view. The browser journey checks the unavailable state and the separate integrated history. The signed two-developer gVisor smoke again passed through React previews, a real candidate check, local Git publication and the Passport with controlled provider responses.

## Firefox mobile accessibility scan

Two hosted Firefox runs at `7a1b24f` completed 36 of 37 journeys. Both crashed inside axe's partial-frame analysis on the first-run mobile page. The journey now asserts a single frame and audits the full document with axe's single-page mode. It retains the same WCAG tags and mobile navigation assertions. [Initial Firefox result](https://github.com/lucaomul/dualstate/actions/runs/47227564123)

## Cross-browser verification for the review inbox

At application commit `4c019b076fb97503bb1ad3a2ffb2b6a6ce872edb`, the hosted Linux WebKit run passed all 37 journeys, including the phone layout, after the local download restriction recorded below. The GitHub push and PR checks both passed. Playwright WebKit exercises a second engine. A physical iPhone Safari session remains a staging check. [WebKit job](https://github.com/lucaomul/dualstate/actions/runs/47226847125) · [Chromium push job](https://github.com/lucaomul/dualstate/actions/runs/47226832292) · [PR verification](https://github.com/lucaomul/dualstate/actions/runs/47226840180)

All four local gVisor suites ran again at that SHA. They verified candidate checks and Pip evidence, retained React renders after restart, interactive clicks and committed Vite HMR, and the two-signed-user workflow through the exact combined candidate and review-branch push. These suites require an operator-managed runsc host and pinned images. The provider fixture boundaries are described below.

## Project review inbox

109 Vitest tests in 31 files and 37 Chromium journeys passed, with zero failures or skips. The dedicated Chromium inbox journey also passed separately. It captures a maintainer requesting changes on a real candidate, edits the state, approves a second candidate and follows its exact integration link from history. SQLite pagination tests exercise 40 entries, an inserted report between pages, revision filtering and omitted private fields. A real two-project API fixture verifies reader access, cross-project cursor rejection and immediate grant revocation. Lint, type checks, the production build and production dependency audit passed. An additional local WebKit run was blocked during browser installation because this environment's download proxy returned 403 for the WebKit binary. [Desktop screenshot](screenshots/review/review-inbox.png) · [Read benchmark](PERFORMANCE_BASELINE.md#project-review-inbox-reads)

## Interactive preview allowance

106 Vitest tests in 30 files and 36 Chromium journeys passed, with zero failures or skips. Lint, strict TypeScript and the production build passed. The API integration test sends concurrent starts against two real Git projects in one organization with one available dispatch, exercises a worker error, reopens the API and checks a separate project's allowance. A distinct gVisor run started Chromium, clicked a React component, applied a committed HMR update, rendered an integration candidate and exercised the daily allowance message in the reference UI. Run `PLAYWRIGHT_CHROMIUM=/usr/bin/chromium node scripts/smoke-live-browser.mjs "$live_image"` with the pinned live image. [Configuration](LIVE_PREVIEW_RUNTIME.md#daily-interactive-start-allowance)

## Share verified provider evidence

104 Vitest tests in 29 files and 36 Chromium journeys passed with zero failures or skips. Lint, strict TypeScript, the production build and the production dependency audit passed. Both the static and live versions of the two-user Git-to-Passport smoke passed. New coverage includes a real change in the inspected provider fixture between read and share, reader access to outcome counts, confirmed removal, candidate and project isolation, deduplication and expiry. The live fixture now locates the specific contract-to-consumer finding when several valid cross-state findings exist. [Reproduction commands](#reproduce-the-two-user-combined-react-preview-and-publication-journey)

## Worktree authorization checkpoint

102 Vitest tests in 28 files and 36 Chromium journeys passed. Lint, strict TypeScript, production build and the production dependency audit passed. Four new cases revoke a real SQLite grant while preparing a state, committing a rename or delete, and returning speculative analysis or an unchanged save. The GitHub tracking-ref suite also rejects a grant withdrawn between object import and ref update. All use temporary repositories. [Authorization boundaries](BACKEND_SECURITY_REVIEW.md#state-and-repository-authorization-during-work)


## Published revision evidence

98 Vitest tests in 27 files and 36 Chromium journeys passed with zero failures or skips. Lint, type checks, production build and the production dependency audit passed. The GitHub publication and two-member channel journeys each passed three additional Chromium runs. The browser followed a real local Git review-branch push and used controlled GitHub API responses for the PR, failing check and review records. The new tests verify read-only repository scopes, commit and base mismatches, denied access, pagination and filtering reviews for another revision. [GitHub evidence contract](GITHUB_INTEGRATION_DESIGN.md#check-runs-and-review-evidence)

At the earlier account checkpoint one hosted PR job timed out in the team-channel journey. Both hosted checks passed for the subsequent feature-ownership commit. The browser fixture now closes both contexts and their request clients before its server. The timeout remains recorded separately from the final local results.


## Feature ownership

The feature-map checkpoint passed **95 Vitest tests in 26 files** and **36 Chromium journeys**, with zero failures or skips in the full run. ESLint, strict TypeScript and the production build passed. Three new API tests exercise version conflicts, permissions, cross-project isolation, missing files, immutable claim evidence and task completion. Two authenticated browser contexts confirmed a feature, claimed independent Git states, opened the historical source and inspected the real Pip overlap. The desktop screenshot was captured in that run. [Workflow and API](FEATURE_OWNERSHIP.md)


## Account controls and ownership

On Node 24.22.3 the suite passed 92 Vitest tests across 25 files and 35 Chromium Playwright journeys with zero failures or skips. A separate Chromium run captured the account screen from the same two-user journey. Validation included lint, TypeScript, the production build and production dependency audit (no known vulnerabilities reported). Commands are in the [account guide](ACCOUNT_CONTROLS.md). The new API tests include simulated power loss between access revocation and private erasure, a fresh signed JWT after closure, stale profile versions, and offers invalidated by a GitHub binding. The browser journey reads the downloaded JSON, completes a two-session handover and verifies access revocation and scoped offline draft cleanup. One subsequent full run timed out at the 60-second limit in the hosted account journey. Four targeted repetitions passed. The fixture now closes the browser context and its request client before shutting down its API. Hosted OAuth providers and external credential deletion were outside this run.


## Organization and team channels

The channel continuation passed 88 Vitest tests across 24 files and 34 Chromium journeys, with zero failed or skipped in the full local runs. The new API test uses real SQLite and named users to verify membership changes, persistence across restart, isolation between organizations and teams, nonce-bound retries, reply pagination, mention visibility and expiration of an entire thread. A two-browser journey posts a reply, removes the member's team assignment while their thread is open, and verifies that the reply and composer disappear while their organization-wide channel remains accessible. [Walkthrough and screenshot](REVIEW_WORKBENCH.md#organization-and-team-discussions)

The previous PR run at head `85f1822` timed out in two browser journeys on GitHub's 30-second test deadline. The current CI configuration limits concurrent browser workloads to two, allows 60 seconds for an end-to-end journey and sets a 15-second interaction timeout. Regular push and PR checks use the installed Chrome browser when available and print its version. Manual dispatch still installs the requested Playwright browser, and the installer is also used on runners without hosted Chrome.

## Review workbench release verification

Verified implementation commit `b312fcf4885dd67df5d89776adf39e6867bfda5a` with Node 24.22.3, Git, Chromium and Docker/gVisor. Earlier milestone counts appear below for comparison.

| Command | Observed result |
| --- | --- |
| `npm run lint`, `npm run typecheck`, `npm run build` | All passed. Vite reports its existing large lazy-loaded Monaco bundle. |
| `npm test` | 87 passed across 23 files, zero failed or skipped. |
| `PLAYWRIGHT_CHROMIUM=/usr/bin/chromium npm run test:e2e -- --workers=2` | 33 passed, zero failed or skipped. |
| `PLAYWRIGHT_CHROMIUM=/usr/bin/chromium npx playwright test tests/review-workbench.spec.ts --repeat-each=3 --workers=2` | All 9 repeat runs passed. These repeat three of the 33 journeys. |
| `npm ci --ignore-scripts --prefer-offline` in a fresh directory with workspace manifests and lockfile, then `npm audit --omit=dev` | Installation succeeded. The production dependency audit reported zero known vulnerabilities. |
| `node scripts/benchmark-forecast.mjs` | Measured cold and cached two-, three- and four-state Git combinations. [Raw measurements](PERFORMANCE_BASELINE.md) |

The two-browser conversation test sends a file-linked message and reply through the real API. API tests additionally verify third-party denial, an administrator's lack of room access, revocation, inbox isolation and restart persistence. Another journey creates a real Git forecast, opens Pip's explanation, advances a state and lets a reader compare an earlier checkpoint. The hosted account test uses an actual SDK and signed JWT, a controlled token endpoint that validates the PKCE challenge from another tab, password authentication, sign-out and a real project grant. Testing used no paid AI credentials, live GitHub installation, hosted identity tenant or delivered email.

Pre-release browser runs exposed an ambiguous conversation selector, a short assertion timeout during candidate compilation and failures during a concurrent rebuild of the served assets. The release runs used the final production bundle, an explicit accessible selector and a compilation-aware assertion window. The production dependency audit also identified a Monaco transitive advisory; the lockfile now pins DOMPurify 3.4.18.

## Earlier integration baseline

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

## Worker verification on the review branch

The SSR smoke started real React components in the isolated worker, rendered a combined Git candidate and saved one revision. After restarting the API with no renderer, a reader reopened that checkpoint in Chromium. A maintainer's cancellation preserved the saved output and confirmed removal made subsequent reader retrieval return 404. The interactive worker smoke observed a real button click, Vite source update, combined candidate and JSX source inspection. See the [runtime setup and commands](LIVE_PREVIEW_RUNTIME.md).

Both remaining worker scripts passed on this branch. `node scripts/smoke-runner.mjs <check-image-id>` ran passing and deliberately failing repository checks, enforced the candidate approval gate and recorded Pip evidence. `node scripts/smoke-team-passport.mjs <check-image-id>` used two signed clients, real Git and gVisor, state and candidate previews, human review and a controlled GitHub/AI provider boundary.

All four isolated worker smoke suites also passed on the account continuation. The React renderer served exact state and candidate revisions, retained a checkpoint across a restart and exercised a failing runtime. The interactive gVisor browser accepted input and reflected a source hot update. The check worker ran its offline suite. The signed two-user Passport scenario exercised real Git and gVisor with controlled external provider responses.

The controlled forecast benchmark on this host produced the following milliseconds. It ran alongside verification, so the measurements include contention.

| Selected states | First run (ms) | Three cached requests (ms) |
| --- | ---: | --- |
| 2 | 1900.3 | 65.7, 25.4, 27.4 |
| 3 | 1838.1 | 58.7, 60.8, 61.9 |
| 4 | 1466.3 | 76.4, 84.7, 49.3 |

### Reproduce the two-user combined React preview and publication journey

Use the pinned offline check and live-browser images built from the runner instructions. Docker must advertise the runsc runtime.

```sh
check_image=$(docker image inspect dualstate-check-runner:offline-smoke --format '{{.Id}}')
live_image=$(docker image inspect dualstate-live:local --format '{{.Id}}')
node scripts/smoke-team-passport.mjs "$check_image" "$live_image"
```

The signed maintainers and contributors in this fixture use real API grants and independent Git worktrees. They claim a feature, change a contract and its consumer, and obtain both source revisions in Pip. Chromium renders each state and the actual combined candidate in gVisor. The fixture denies contributor approval, refuses early maintainer approval, executes the configured worker check, then verifies the pushed review branch against the candidate. The GitHub API, JWT issuer and optional model are controlled fixtures. The destination Git repository is local. The fixture also verifies that an empty GitHub check page stays empty in the shared Passport. Omit the live image argument to run the static-preview variant.

## Connected development and feature assignment

The continuation from `420aa46` passed lint, strict TypeScript checks, a production build, **111 Vitest tests across 31 files**, and **40 Chromium journeys**, with no test failures or skips in the final local regression. Vite retained its existing large editor bundle warning. The production dependency audit at the proposal-rejection checkpoint reported zero known vulnerabilities.

The regression covers persistent Builder retry and rejection, authorization for private conversations, application comparison on pinned revisions, distinct maintainer review, exact-candidate Pip findings, and maintainer assignment of confirmed feature work. The original people-directory contract stayed unchanged. Assignment has a separate maintainer-scoped roster, and the integration tests verify rejection of reader assignees and contributors trying to delegate work.

The signed team smoke also passed with static previews, real Git, compiler and Pip evidence, and a real isolated gVisor check. It uses two signed members, review evidence, a local Git publication remote and controlled issuer, model and GitHub API responses.

The interactive variant passed with the offline gVisor check and Chromium images. Both signed members used independent Git worktrees. Chromium displayed both live source states, their combined React candidate, and frozen stable at the exact revisions. Pip linked the contract to its dependent module and identified the independent-review blocker. The isolated check passed, the second maintainer reviewed, and the fixture's Git remote received the approved candidate. The earlier Builder smoke also exercised real Vite hot updates, an explicit preview restart and a deliberate render failure.

The Coordinator regression verifies that a different contributor cannot finish another person's feature work, changing a linked path or assignee is rejected, and a maintainer can close an item after membership revocation without changing its original evidence. The Chromium journey starts the assigned item and completes it through Coordinator with its binding controls locked. In the first browser pass, the peer-review assertion matched both the approval notice and Pip's notification. The test now checks the notice inside the main review content.

## Atomic Builder proposals

The clean starting checkpoint reproduced 40 Chromium journeys and green push and PR checks. The focused Builder run passed 7 API/integration tests and 3 Chromium journeys. The API tests use real Git and SQLite with a controlled OpenAI streaming response. They cover mixed operations in one commit, a held worktree index lock, mismatched/stale revisions, rejection and restore, revocation, retry and receipt recovery after restart. The browser reviews a change and addition, requires explicit confirmation, reloads the receipt and opens the updated application in Code Studio's split view.

## Validation receipts and delivery recovery

The full atomic Builder checkpoint passed 113 Vitest cases across 31 files and 41 local Chromium journeys. Lint, TypeScript, and the production build passed. The isolated checks checkpoint passed both focused API cases. The real gVisor smoke passed the successful, deliberately failing, and cancelled candidate checks using the offline Node profile. With `--retry-result`, the server dropped the first acknowledgment after writing the result. The controller retried the same payload. The smoke verified the archived digest, elapsed time and stage evidence for the actual worker runs and kept approval blocked for the failed and cancelled candidates.

## Independent review at the organization boundary

Lint, TypeScript, the production build, 10 focused API cases and 7 Chromium journeys passed. Organization tests check opaque denial for outsiders, owner-only policy changes, stale policy version rejection, current maintainer access at approval, a restart and historical Passport evidence. The browser verifies that an owner can enable the requirement and a joined member can read it.

## Scheduled candidate checks from Pip

The focused run passed 16 Vitest cases across the companion and isolated check files, and three Chromium companion journeys. The tests cover real Git candidate dispatch, membership revocation, stale inputs, cross-user cancellation denial and recovery after a durable queue write. The browser scheduled and reopened the same queued check. It did not simulate a passing worker result.

## Stripe billing and organization allowance

The focused billing and preview tests passed, including signed bad/expired event rejection, mode separation, durable event deduplication, live-owner checks, authoritative cancellation, unknown plan handling and allowance consumption across the preview dispatch boundary. Chromium verified that an organization member can see usage and only the owner can explicitly continue to checkout. The transport and browser checkout destination were controlled fixtures. No Stripe charge, hosted event or real payment method was used.

## Organization-wide Intent Contracts

Lint, strict TypeScript, the production build, 11 focused API/rule tests and 7 Chromium journeys passed. Real Git fixtures evaluated changed, preserved and absent paths, prevented approval of a protected change, allowed a safe candidate, and retained policy evidence after the owner changed settings and the service restarted. The browser exercised owner editing and member read-only access. A full preceding Chromium run had a timeout in the existing narrow-screen companion journey. Three focused repeats of that journey passed.

## GitHub revocation and connection recovery

Seven GitHub API and Git tests and the focused Chromium publication journey passed. The signed fixture removed access for one linked repository, blocked only that link, denied remote operations before provider calls, and required authorized provider verification to restore access. A duplicate delivery did not undo recovery, a concurrent revocation prevented stale verification, and suspension blocked the sibling repository too. Chromium saw the control disable via the live event and revalidated it. The provider was controlled and Git state and branch transfer used a real local repository.

## Operational readiness

Five focused access and readiness cases passed with lint and TypeScript. The API tests distinguish liveness from 503 readiness, keep diagnostics privileged, and verify recovery after an authenticated runner heartbeat. Additional checks exercise low disk, missing storage, a failed database read, worker staleness and drain behavior.

## Revision-bound Vercel evidence

Lint, TypeScript, the production build, one scoped API integration test and one Chromium journey passed. The fixture verifies the published API's exact-SHA and team/project query, cross-tenant access denial, stale revisions, response scope, access revocation during I/O and safe build URLs. No hosted deployment was created or queried.

## Completion checkpoint regression

The final local regression passed 120 Vitest cases across 34 files and 44 Chromium journeys, with zero failures or skips. Lint, TypeScript, the production build and the production dependency audit passed. Vite retained its existing Monaco bundle-size warning. The binding, billing, readiness and tenancy cases are covered by the same run. The older narrow-screen timeout did not recur.

The standalone smoke initially caught a Node strip-only syntax error in newly added services. The services now use erasable syntax, the API TypeScript configuration enforces it, and importing the TypeScript server directly with Node passed.

The gVisor check fixture passed success, intentional test failure, sandbox timeout and cancellation. The first acknowledgment was dropped to verify a single durable result despite retransmission. An expired container was recovered from the same runner scope, and an unrelated scope's container survived. Run `node scripts/smoke-runner.mjs <offline-image-id> --retry-result --recover-orphan --cancel --timeout` on a configured gVisor host.

## Fifth BYOK adapter and final regression

The final provider checkpoint passed lint, strict TypeScript, the production build, **124 Vitest cases across 34 files**, and **44 Chromium journeys**. The production dependency audit reported zero known vulnerabilities. The multi-file browser journey selected xAI, used a controlled models/chat transport, reviewed a diff, applied it once and opened the updated preview. Transport cases cover the OpenAI completion bound, xAI and OpenRouter endpoints, ignored reasoning metadata and rejection of unsupported tool-action responses. No live vendor credentials or paid requests were used.

The isolated team run on the runner checkpoint passed with two signed clients, actual Git worktrees, both live states, the combined React candidate, frozen stable and the real offline check runner. Provider responses and the JWT issuer were controlled. Git publication went to a local remote.

## Batch 01 structured check evidence

The pre-change Vitest baseline passed 124 tests across 34 files. Five focused check and Pip tests passed after the change, including reader scoping, digest verification, stale revision rejection and partial evidence retention. The structured runner smoke executed real Node tests in offline gVisor and verified pass, fail and skip results, a revision-bound artifact and replay-safe result delivery.

Batch 01 Vue smoke ran a real Vue single-file component in offline gVisor Chromium, clicked its reactive counter, loaded a newly committed revision, stopped the session and rejected a missing entry point. The Vue image used a locked operator-installed toolchain and the existing broker limits.

## Batch 01 coordination, entitlements and test contracts

The gateway tests use two listening HTTP instances and a real Git-backed writer. They cover same-revision contention, streamed project updates, revocation from the other instance and recovery on the same writer volume. Separate SQLite connections share runner claim and heartbeat state and reject the stale lease after expiry.

Billing tests use a controlled Stripe protocol endpoint with signed delivery. They cover simultaneous seat admissions, transactional invitation consumption, quantity reconciliation, duplicate delivery, cancellation and Builder reservation rollback. The fixture does not establish a live Stripe integration.

Intent Contract tests cover unauthorized and stale policy edits, duplicate rules and test matches, changed-path applicability, skipped and incomplete evidence, stale approval fingerprints and exact approval receipts. The structured runner smoke verifies both failure and successful approval with actual Node results in gVisor.

Final Batch 01 regression passed 129 Vitest tests across 37 files and 45 Chromium journeys. Two focused browser journeys also passed on the final reference build. Lint, TypeScript and the production build passed. A separate three-process smoke preserved the single winning Git revision after the writer was forcibly terminated and restarted on its existing volume.

The isolated structured smoke also exercised an actual watchdog timeout and retained the completed cases as incomplete evidence. The Vue-enabled image passed the React interaction, HMR and candidate regression smoke. A separate billing fixture verified that downgrades suspend existing excess seats across project and channel access and that a confirmed capacity increase restores access.

## Batch 02 verification

The fetched baseline at `8ddb9fa` passed 129 Vitest tests. Batch 02 passed 135 Vitest tests in 38 files and all 45 Chromium journeys. Lint, TypeScript, the production build and runner syntax checks passed.

- The shared ledger test opened two database connections. The gateway test exercised two HTTP edges, replay after writer restart, stale writes and current membership revocation. A second writer is rejected by the existing local-volume lock. These tests do not establish cross-host failover.
- Actual offline gVisor Node and Vitest runs produced structured cases. The suite test enforced both successful and failing cases, and a plain reporter fixture verified that ordinary test stdout cannot produce structured evidence. Focused API tests covered expiry, corrupted artifacts, revision and lease binding, and scoped retrieval.
- Offline Chromium verified Vue template hot updates while preserving component state, Vue source inspection, visible compilation errors, clean restart, unchanged stable, and the React HMR regression. The Svelte 5 fixture verified interaction, blocked network access, and revision-bound reload.
- The policy tests exercised real module-graph differences, inherited organization requirements, candidate replacement authorization, and stale approval rejection.
- Pip tests exercised pause and resume across restart, retry exhaustion, cancellation, revocation, tenant isolation, quiet-hour deferral and acknowledgment. Chromium scheduled a real revision-bound review summary and acknowledged the persisted result.

## Batch 03 primary workstream verification

The verified starting point was `7499e32991a0cb150256d2069026313f44ed9d13`, with two successful GitHub checks. Local lint, TypeScript, the production build, all 141 Vitest cases across 39 files, and all 45 Chromium journeys passed for the primary workstream. An earlier concurrent regression run timed out in a team Builder fixture. The focused rerun and the complete sequential run passed with the existing timeout.

- `node scripts/smoke-writer-recovery.mjs` used the built CLI and separate writer processes. It verified that the same edge recovered after the original writer was killed, rejected the old epoch and a stale edit, and retained the winning Git revision.
- The replay and restore tests verified separate local edges, lineage reset after restoring a backup, denial after membership revocation, retirement of pre-backup runner leases, and preservation of candidate and stable revisions. Startup failure tests proved that the workspace lock was released for repair and promotion.
- The two-developer gVisor smoke rendered both developers' states and the combined candidate at their exact preview revisions. It used signed test identities, real Git, isolated Chromium and controlled provider responses.
- Cross-host storage fencing and routing were outside the local recovery drill. Validate those prerequisites on two staging hosts before relying on host failover.

## Batch 03 integration follow-up

The detached candidate `d3afef4fcd1cf89b4e4071de02e42f562c2deb12` combined Agent A `8fa7b270921abc2cf14ffd9c7e3e14b7aa95f91d` and Agent B `e5af173b0897d1577c0298bb0843db67ca3bf4fd`. The two workstreams touched disjoint files. Lint, TypeScript, production build and 159 Vitest tests across 40 files passed on that tree.

GitHub push run `47307985786` reported 44 Chromium passes and one failure. The narrow-screen Pip journey in `tests/persistent-companion.spec.ts:148` exceeded the 60-second test budget. The annotation contains no failing locator or assertion, and the runner log download returned HTTP 403. The pull request run for the same A SHA passed all 45 journeys. The hosted timeout has no confirmed root cause.

The earlier two-worker local candidate run passed 38 of 45 Chromium journeys. Git reported `Cannot fork` during the Vercel fixture push, one new Chromium page crashed and five cases timed out waiting for fixture UI controls. An isolated smoke started before the web build was available. A subsequent launch failed to create Chromium threads with `pthread_create` reporting `Resource temporarily unavailable`. These local failures and the hosted Pip timeout were observed in separate runs.

## Full-engine account/portability checkpoint

After the Batch 05 baseline, the full Vitest regression passed 202 tests across 50 files. Twelve focused erasure/account/Builder cases passed; lint, strict TypeScript and production build passed. The account-controls Chromium journey passed against the new reference build. Tests cover explicit provider-deletion consent, unconfigured pending status, local-cleanup gating, bounded retry/exhaustion, restart, duplicate ticks, identifier scrubbing, terminal retention, origin binding, provider rejection, paginated private history and unauthorized access. The initial SQL placeholder and export type-inference failures were corrected; original logs remain under `/workspace/dualstate-completion-evidence`.

No live provider deletion was performed. Isolated smokes and the full 47-journey browser suite retain their Batch 05 evidence; they were not rerun for this account-focused checkpoint. Heavy interactive workflows remain PENDING — REQUIRES LARGER RUNNER. Complete functionality remains unfinished; see the independent functional inventory and machine-actionable continuation.

## Account export manifest continuation

At implementation `0377977bc1d383a7212f81122f0cd388cb1d5d91`, all 206 Vitest tests across 50 files passed. Focused account/Pip store tests (9) and account/Builder tests (10), lint, strict TypeScript and production build passed. The account-controls Chromium journey passed against the final bundle. New cases cover a 120-room index, signed cursor expiry/tampering/cross-scope/cross-user rejection, restart persistence, current project access, closed accounts, private memory audit and retained finding responses, and attempt metadata. An initial prefer-const lint issue was corrected. Logs are retained under `/workspace/dualstate-portability-evidence`. Isolated smokes were not rerun and heavy interactive workflows remain PENDING — REQUIRES LARGER RUNNER.

## Durable application evidence and own shared messages

Implementation `07a07a66bdf42917d1bf60ddbd26893a07d1f67f` passed all 213 Vitest tests across 52 files, five Chromium journeys (account controls and all team/Builder cases), lint, strict TypeScript and production build. Focused journal/account/workspace validation passed 28 cases. Real local Git application tests exercised completion, idempotent replay, stale-source rejection and persisted interrupted preparation across restart. Tests verify read-only export, malformed/binding failures, private owner/project checks, signed pagination, journal retention/in-flight preservation, and current direct-conversation audience. Initial fixture/return-type TypeScript diagnostics were corrected; logs remain in `/workspace/dualstate-application-evidence`. No heavyweight builds or live vendor calls were used; isolated smokes were not rerun.

## Own organization and integration record export

Implementation `8b29dd86098321a625228659eb0254354d87d7aa` passed 214 Vitest cases across 52 files, 12 focused account cases, lint, strict TypeScript, production build and the account-controls Chromium journey. New regression covers own posts/notes/decisions, pagination and restart, cross-account/scope/tampered/expired cursors, restricted-team removal, owner-without-team denial, seat loss, organization removal, project revocation and closed accounts. An initial unchanged-state candidate fixture and SQL result type annotation were corrected before successful validation. Logs are retained under `/workspace/dualstate-final-export-evidence`. No heavy Docker build, deployment, PR #7 merge or isolated-runtime rerun occurred.
