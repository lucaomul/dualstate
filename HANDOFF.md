# DualState V2 developer handoff

The account-controls continuation is [PR #7](https://github.com/lucaomul/dualstate/pull/7). The reference client connects private Builder proposals to reviewed Git commits and live preview. Teams can assign confirmed source work, compare pinned applications, build their combined candidate and review it with Pip. Configured peer review requires a second named maintainer. Approved GitHub publication attaches the source revisions and check evidence. The work remains on its feature branch. [Handoff and contracts](docs/SHAY_INTEGRATION_HANDOFF.md)

The local continuation passed 111 Vitest cases, 40 Chromium journeys and a signed two-developer gVisor workflow. That workflow exercises real Git, Chromium, a configured isolated check and a local Git publication remote. It uses a controlled JWT issuer, model and GitHub API. Outstanding backend implementation and external service validation are tracked separately from Shay's frontend integration. [Test evidence](docs/TEST_EXECUTION_RESULTS.md#connected-development-and-feature-assignment) [Requirement inventory](docs/SPECIFICATION_TRACEABILITY.md) [Remaining work](docs/REMAINING_WORK_AND_BLOCKERS.md)

The Team view links confirmed features to actual source revisions, independent state ownership and Pip Coordinator work. [Feature map and API](docs/FEATURE_OWNERSHIP.md)

Named users can manage a versioned profile, export their personal summary and close local access. Organization owners can offer a confirmed handover to an existing member. [Account contracts, retention and recovery](docs/ACCOUNT_CONTROLS.md)

The continuation from `139f504` adds team-owned projects, GitHub device authorization, private Builder conversations, scoped BYOK, reviewed proposals and constrained candidates. [Current setup, access rules and API changes](docs/TEAM_WORKSPACES.md)


The V2 branch builds on the original foundation. It adds a workflow-oriented monochrome interface, one-time invitations, shared code editing, a project timeline, automatic impact analysis after commits, static application previews, and state-level isolated checks. It keeps Git worktree isolation, detached integration candidates, and explicit maintainer approval. This milestone adds an operator-configured GitHub App, explicit upstream synchronization, approved-candidate pull request publication, and revision-pinned Code Studio preview controls.

For the DualState 2 integration branch, start with [Shay’s handoff](docs/SHAY_INTEGRATION_HANDOFF.md), the [feature matrix](docs/FEATURE_IMPLEMENTATION_MATRIX.md), and the [execution results](docs/TEST_EXECUTION_RESULTS.md). The reference UI can export revision-linked Integration Passports and refresh GitHub publication status.

Start with the [review workbench walkthrough](docs/REVIEW_WORKBENCH.md) for organization and team channels, private conversations, hosted login, daily request limits, historical previews and bounded candidate simulation. See [Persistent Pip](docs/PIP_PERSISTENT_COMPANION.md) for scoped memory, scheduled jobs and returning-user briefings.

## Feature status

| Feature | Status | Verified behavior and limits |
| --- | --- | --- |
| Navigation, Home, Projects, Workspace, Activity | Implemented and tested | Searchable catalog, role-scoped activity, touch navigation, focused import flows, reloadable review links, keyboard quick switch, and an accessible startup status. |
| Executive Monochrome Dark and Light | Implemented and tested | Themes persist. Both use the same components. The header and startup view use the supplied 1380 × 72 transparent PNG. The Light header renders the wordmark in graphite. |
| Project creation and public imports | Implemented and tested | Empty projects, TypeScript and HTML starters, bounded ZIP, local folder and text file uploads, and public GitHub and GitLab snapshots. |
| GitHub App and private imports | Implemented, requires live credentials for provider verification | Organization-bound installations, a legacy operator installation, signed assertions, scoped read tokens, and repository and branch picker. Browser test uses mocked provider HTTPS responses and real Git repositories. |
| GitHub synchronization and webhooks | Implemented and tested against local repositories and fixtures | Manual fetch, file diff, recent commits, a worktree at the exact fetched revision, disconnection, signed push notices and bounded delivery deduplication. No in-place overwrite, background pull, or GitLab credentials. |
| GitHub PR publication | Implemented, requires live credentials for provider verification | Workspace-admin opt-in, approved and current revision, upstream ancestry check, create-only push, PR recovery and recorded link/state. The test uses a real Git push and a mocked provider. Live review and check status are available by opening GitHub. |
| Invitations and permissions | Implemented and tested | Owners can create, revoke and list hashed one-time codes. Codes expire in 24 hours. Named roles map Viewer, Editor, and Maintainer to existing reader, contributor, and maintainer grants. Owners administer the workspace. Hosted Supabase login is available when configured. Real mail delivery and provider callbacks need staging validation. |
| Shared editing and presence | Implemented and tested | Two named users converged after a transport interruption and browser reload. Relative cursors and selections, persisted Yjs drafts, and explicit Git commits work for supported LF text. See operating limits below. |
| Independent states and comparison | Implemented and tested | Isolated worktrees, archives, rebases, common base, revision-scoped checks, shared changed paths, and a Monaco text diff. Code Studio stages an earlier file version for normal review and commits it as a new revision. |
| Impact and change visibility | Implemented and tested | Deterministic JS and TS reports, graph, dependency notices for files changed or open in a separate state, and debounced analysis of committed revisions. Complex package resolution is partial. |
| Browser application preview | Implemented and tested for static HTML, CSS and local raster images | Code, Preview and resizable Split, two-state or candidate comparison, viewport presets, expanded view, and automatic refresh after a shared Git commit. |
| Active React/Vite preview | Implemented and tested on the offline profile | gVisor Chromium, interactive input, revision updates, JSX source mapping, combined candidates and saved SSR output. A dedicated worker is required. |
| Isolated state and candidate checks | Implemented and tested for one runner profile | Exact Git revision, lease, bounded archive, offline npm installation, stage results, elapsed time, retries, and cancellation. Per-test counts and raw repository logs are not collected. |
| Alignment and integration | Implemented and tested | Real conflict stages, notes with authors, advisory maintainer feedback pinned to the candidate, separate review and approval, and stale-input checks. |
| Operations and backups | Implemented and tested | Offline checksummed backup and relocation, project data persisted in SQLite, and Git worktree repair on restore. Dedicated pilot infrastructure and production monitoring are open. |
| Pip companion and Coordinator | Implemented and tested | Deterministic findings, exact-revision evidence and destinations, scoped work items and milestones, activity, acknowledgements and notification controls. |
| Pip starter imagery and motion | Implemented and tested | Approved board archived unchanged. Ten supplied transparent head crops drive eleven moods, with CSS floating, blinking, pose transitions, and notification entrances. Full-body and final 3D assets remain pending. |
| Personal BYOK providers | Implemented, requires live provider validation | OpenAI, OpenRouter, Anthropic and Gemini adapters, model discovery, streaming, cancellation, reviewed edits and daily caps. |

## Run the application

Use the Node version from `.nvmrc` and Git. Public remote import also needs Linux `prlimit`. Run `npm ci` and `npm run dev`, then open `http://localhost:3000`. The API listens on loopback at port 3001. SQLite files and managed repositories are created automatically under the data directory. No separate database or collaboration service is needed. Use an absolute `DUALSTATE_DATA` path to start with a clean fixture. In development, `DUALSTATE_PORT` and `DUALSTATE_WEB_PORT` can move both services together.

Set a high-entropy `DUALSTATE_TOKEN` of at least 24 characters in the environment to enable named members. Open **Settings → Workspace access** and enter the token. Use an authenticated TLS endpoint for other people. Docker Compose publishes the packaged app locally as documented in [README.md](README.md). See [OPERATIONS.md](OPERATIONS.md) for running and restoring the service, and [the runner guide](runner/README.md) for a dedicated check host.

## Exercise the two-person workflow

1. As owner, choose **Home → New project** and create a TypeScript example. Open **Project tools → Independent States** and create a shared state and a separate experimental state. For a preview example, choose the **HTML website** starter or import the public `https://gitlab.com/pages/plain-html` branch `main`.
2. Select the project. Open **Settings → Invite collaborators**, create an Editor invitation, and pass the code privately to the second developer. They can accept it under **Home → Join project** in another browser profile and copy their issued access token to a private password manager. A Maintainer grant is required to approve when using a named member credential.
3. Both people open the same state and file in Code Studio and choose **Shared editing**. Type at overlapping locations. Remote text and cursors settle after synchronization. To exercise recovery, interrupt the connection for one profile, edit, then reconnect. The browser suite also verifies recovery through a reload.
4. Choose **Commit shared draft** when the draft is ready. This creates a state commit. Changes in Local draft remain separate and follow diff, analyze, and save. An external edit to the same committed file is detected on shared publication. Preserve the shared text locally and reconcile before attempting another publication.
5. On another state edit a consumer of the shared file. Visit **Impact Analysis** to inspect a completed report, or choose **Run Analysis** to queue the selected revision. Workspace and Code Studio show qualified downstream notices when a current sibling report identifies an affected open or changed file.
6. In Code Studio use **Preview** or **Split** for an HTML project. Enter `public/index.html` for the public GitLab fixture, or use `index.html` for the starter. Compare against stable or another state. Choose **Run tests** to see isolated check availability and queue a revision on a configured runner.
7. Open **Integration**, select states or files, and build a candidate. Review the patch and supported analysis. The Alignment Room records notes and advisory maintainer feedback. After resolving Git conflicts, open the fresh candidate and recheck it. **Approve and update stable** advances managed stable only if authorization, inputs, and configured validation still pass.

## GitHub and preview pilot

- Follow [the GitHub setup](README.md#connect-github). Start with an organization-owned private App restricted to a disposable repository. Verify repository selection and private import, then commit a harmless upstream change on GitHub. In **Projects → GitHub synchronization**, fetch, compare a changed file, review the commit history and open a separate state. Local stable should retain its prior SHA.
- To test outbound publication, grant optional write permissions, enable the publish flag, edit a supported file inside a state, build and approve a candidate, and choose **Publish GitHub pull request**. Verify the review ref and PR head match the candidate SHA, that the upstream base stayed unchanged, and that GitHub applies branch rules. The public GitHub REST endpoint responded through the configured Node HTTPS proxy. Installation credentials and a hosted webhook delivery were unavailable in this task.
- To exercise the static collaboration path, create the HTML starter and invite a second developer. Open the same development state in **Shared editing** and in **Preview** in the respective browsers. Commit a shared HTML edit and confirm the second view updates to the new SHA while comparing against stable.
- To review a combined application, open **Integration**, select the report and choose **Preview candidate app**. The frame uses its immutable candidate SHA. Compare it with stable, and separately use **Run isolated checks** for a configured profile. The check runner supports Node projects whose dependencies are present in an approved offline cache.
- To run a live React/Vite preview, configure the offline gVisor worker and immutable image. Verify a click, a committed hot update, a combined candidate and a source-mapped JSX selection. [Worker requirements and smoke commands](docs/LIVE_PREVIEW_RUNTIME.md)

## Pip milestone

Open a project and select the Pip button or **Project tools → Coordinator**. Two participants can modify the same exported interface in separate committed states, read the AST and Git evidence, open a comparison pinned to the intended states and path, and acknowledge the warning independently. In Coordinator, assign work against an exact source path, link one prerequisite or active milestone, and use the work item and Pip history to coordinate follow-up. Pip takes no Git action itself.

The rule benchmark ran 30 timed in-process evaluations of 12 overlapping states with 500 changed paths each on Node 24.22.3. It measured 15.76 ms p50 and 54.47 ms p95 on this machine while other checks were active. The measurement excludes Git, the network, analysis jobs and browser rendering.

Local verification passed lint, strict TypeScript, both production builds, 43 Vitest tests, and all 24 Chromium Playwright tests. The browser suite covers two project members, real exported-interface overlap, exact comparison navigation, independent acknowledgements, milestone completion constraints, keyboard access, phone layout, quiet mode and project isolation. The shared Playwright API fixture uses a separate request allowance for concurrent loopback browsers. The API rate limit is still tested independently.

The starter artwork follow-up passed lint, strict TypeScript, both production builds, 44 Vitest tests, and all 25 Chromium Playwright tests. Character coverage includes manifest completeness, real mood selection, decoded artwork, blinking, floating, transitions, notification animation, both reduced-motion controls and quiet mode. The production pose images total 82,728 bytes and the original approved reference is preserved byte-for-byte.

The gVisor smoke test exercised real passing and failing isolated test stages. It checked the required failure shown by Pip at the exact candidate revision and the successful approval finding. Per-test counts remain unavailable in the runner contract. See [PIP.md](PIP.md) for rule conditions, supported commands, provenance, asset drop-in, and scope boundaries.

## Verification and performance

Run `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, and `npm run test:e2e`. Use `PLAYWRIGHT_CHROMIUM=/usr/bin/chromium` if system Chromium is installed. GitHub Actions supports Chromium, Firefox, and WebKit through its manual browser input.

The baseline passed 35 Vitest tests and 21 Chromium Playwright tests. This milestone passed lint, strict TypeScript, both production builds, 40 Vitest tests, and all 23 Chromium Playwright tests. Chromium covers the installation picker, privately scoped fixtures with real Git transport in a test repository, fetched file comparisons, shared preview refresh, mobile split mode, and stale preview rejection. Provider tests cover signed credentials, denied access without token disclosure, contaminated Git trees, webhook signatures and duplicate delivery, create-only publication and PR retries. The gVisor smoke script passed with candidate- and approval-bound results.

The 100-module benchmark on Node 24.22.3 measured 372 ms on the first run and 463–910 ms across five subsequent runs while other suites were active. The synthetic dependency graph reached 99 affected modules. This is a local baseline with no isolated latency comparison. Run `node scripts/benchmark.ts` to reproduce the fixture.

The packaged release drill exercised real gVisor state and candidate checks, named approval, offline backup, relocated restore, and a Git worktree edit after restoring. The local development services started together and imported the public GitLab fixture through the real API. Its committed `public/index.html` rendered through the preview runtime.

The synthetic SQLite collaboration fixture applied 250 single-client edits and measured server-side merge, persistence and response serialization. On Node 24.22.3 the 50 KB file recorded 1.46 ms p50 and 5.66 ms p95. The 200 KB file recorded 3.11 ms p50 and 10.05 ms p95. Both returned a 31-byte raw Yjs delta on the final edit before base64 and HTTP overhead. The benchmark excludes network and browser rendering. Run `node scripts/collaboration-benchmark.ts 50000 250` to repeat it. The original analysis and catalog fixtures remain in `scripts/benchmark.ts` and `scripts/catalog-benchmark.ts`.

## Operating boundaries and next work

- Shared editing supports committed regular LF text files up to 256 KiB. State files are scoped by project, branch and path. Server snapshots and browser outboxes survive restarts. Presence expires after 30 seconds. The API has one process, bounded documents and presence, and authenticated short polling with state-vector deltas. Multi-node transport and CRDT history compaction are open.
- Static preview renders a constrained set of HTML elements, committed local CSS and bounded PNG, JPEG and WebP files from the same Git revision, with an opaque sandbox, scripts disabled, and browser network restrictions. The separate offline live worker supports interactive React/Vite previews. Arbitrary application servers and unsupported dependency profiles need additional runtime work.
- The check profile requires `package-lock.json` and defined typecheck, build, and test scripts. Repository scripts run exclusively in the isolated check image. The report represents script exit outcomes. It does not collect per-test counts or capture raw project output.
- Named account authorization, the Git approval record, and local backups are appropriate for a trusted pilot. A public deployment needs stronger identity lifecycle, per-tenant resource isolation, durable audit retention, monitoring, and real-project load testing.
- Validate live App installation credentials, install/revoke behavior, webhook delivery and remote branch policies in a controlled GitHub pilot. Verify organization-bound installation ownership and provider-side PR status refresh against staging accounts.
- Run manual screen-reader and cross-device usability checks on a real team workflow.

[Architecture](ARCHITECTURE.md) · [Roadmap](ROADMAP.md) · [Security](SECURITY.md)

## Persistent Pip continuation

Fetch `feat/pip-persistent-companion` for the Team/Builder, isolated runtime and persistent companion stack. Run the signed-user browser and gVisor journeys before connecting staging accounts. [Companion contracts and limits](docs/PIP_PERSISTENT_COMPANION.md) · [Test execution](docs/TEST_EXECUTION_RESULTS.md) · [Shay integration](docs/SHAY_INTEGRATION_HANDOFF.md).
