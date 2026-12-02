# DualState V2 developer handoff

The V2 branch builds on the original foundation. It adds a workflow-oriented monochrome interface, one-time invitations, shared code editing, a project timeline, automatic impact analysis after commits, static application previews, and state-level isolated checks. It keeps Git worktree isolation, detached integration candidates, and explicit maintainer approval.

## Feature status

| Feature | Status | Verified behavior and limits |
| --- | --- | --- |
| Navigation, Home, Projects, Workspace, Activity | Implemented and tested | Searchable catalog, role-scoped activity, touch navigation, focused import flows, reloadable review links, keyboard quick switch, and an accessible startup status. |
| Executive Monochrome Dark and Light | Implemented and tested | Themes persist. Both use the same components. The header and startup view use the approved artwork as a 1280 × 426 PNG. |
| Project creation and imports | Implemented and tested | Empty projects, TypeScript and HTML starters, bounded ZIP, local folder and text file uploads, GitHub snapshots, and public GitLab snapshots. Private remotes and remote synchronization remain open. |
| Invitations and permissions | Implemented and tested | Owners can create, revoke and list hashed one-time codes. Codes expire in 24 hours. Named roles map Viewer, Editor, and Maintainer to existing reader, contributor, and maintainer grants. Owners administer the workspace. SSO and email delivery are open. |
| Shared editing and presence | Implemented and tested | Two named users converged after a transport interruption and browser reload. Relative cursors and selections, persisted Yjs drafts, and explicit Git commits work for supported LF text. See operating limits below. |
| Independent states and comparison | Implemented and tested | Isolated worktrees, archives, rebases, common base, revision-scoped checks, shared changed paths, and a Monaco text diff. Code Studio stages an earlier file version for normal review and commits it as a new revision. |
| Impact and change visibility | Implemented and tested | Deterministic JS and TS reports, graph, dependency notices for files changed or open in a separate state, and debounced analysis of committed revisions. Complex package resolution is partial. |
| Browser application preview | Implemented and tested for static HTML, CSS and local raster images | Render a state or frozen candidate, compare against another state, expand the preview, and refresh after commits. JavaScript and app-server execution remain unavailable in preview. |
| Vite and server preview runtime | Not implemented | Requires a dedicated isolated runtime and an authenticated preview origin before serving active code. |
| Isolated state and candidate checks | Implemented and tested for one runner profile | Exact Git revision, lease, bounded archive, offline npm installation, stage results, elapsed time, retries, and cancellation. Per-test counts and raw repository logs are not collected. |
| Alignment and integration | Implemented and tested | Real conflict stages, notes with authors, advisory maintainer feedback pinned to the candidate, separate review and approval, and stale-input checks. |
| Operations and backups | Implemented and tested | Offline checksummed backup and relocation, project data persisted in SQLite, and Git worktree repair on restore. Dedicated pilot infrastructure and production monitoring are open. |
| AI providers | Not implemented | Core workflows require no provider or model token. |

## Run the application

Use the Node version from `.nvmrc` and Git. Public remote import also needs Linux `prlimit`. Run `npm ci` and `npm run dev`, then open `http://localhost:3000`. The API listens on loopback at port 3001. SQLite files and managed repositories are created automatically under the data directory. No separate database or collaboration service is needed. Use an absolute `DUALSTATE_DATA` path to start with a clean fixture. In development, `DUALSTATE_PORT` and `DUALSTATE_WEB_PORT` can move both services together.

Set a high-entropy `DUALSTATE_TOKEN` of at least 24 characters in the environment to enable named members. Open **Settings → Workspace access** and enter the token. Use an authenticated TLS endpoint for other people. Docker Compose publishes the packaged app locally as documented in [README.md](README.md). See [OPERATIONS.md](OPERATIONS.md) for running and restoring the service, and [the runner guide](runner/README.md) for a dedicated check host.

## Exercise the two-person workflow

1. As owner, choose **Home → New project** and create a TypeScript example. Open **Project tools → Independent States** and create a shared state and a separate experimental state. For a preview example, choose the **HTML website** starter or import the public `https://gitlab.com/pages/plain-html` branch `main`.
2. Select the project. Open **Settings → Invite collaborators**, create an Editor invitation, and pass the code privately to the second developer. They can accept it under **Home → Join project** in another browser profile and copy their issued access token to a private password manager. A Maintainer grant is required to approve when using a named member credential.
3. Both people open the same state and file in Code Studio and choose **Shared editing**. Type at overlapping locations. Remote text and cursors settle after synchronization. To exercise recovery, interrupt the connection for one profile, edit, then reconnect. The browser suite also verifies recovery through a reload.
4. Choose **Commit shared draft** when the draft is ready. This creates a state commit. Changes in Local draft remain separate and follow diff, analyze, and save. An external edit to the same committed file is detected on shared publication. Preserve the shared text locally and reconcile before attempting another publication.
5. On another state edit a consumer of the shared file. Visit **Impact Analysis** to inspect a completed report, or choose **Run Analysis** to queue the selected revision. Workspace and Code Studio show qualified downstream notices when a current sibling report identifies an affected open or changed file.
6. In Code Studio use **Preview app** for an HTML project. Enter `public/index.html` for the public GitLab fixture, or use `index.html` for the starter. Compare against stable or another state. Choose **Run tests** to see isolated check availability and queue a revision on a configured runner.
7. Open **Integration**, select states or files, and build a candidate. Review the patch and supported analysis. The Alignment Room records notes and advisory maintainer feedback. After resolving Git conflicts, open the fresh candidate and recheck it. **Approve and update stable** advances managed stable only if authorization, inputs, and configured validation still pass.

## Verification and performance

Run `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, and `npm run test:e2e`. Use `PLAYWRIGHT_CHROMIUM=/usr/bin/chromium` if system Chromium is installed. GitHub Actions supports Chromium, Firefox, and WebKit through its manual browser input.

The V2 local verification passed lint, strict TypeScript, both production builds, 35 Vitest tests, and 21 Chromium Playwright tests. Browser coverage includes two-person editing and recovery, mobile navigation, accessibility smoke scans, invite redemption, folder import, real revision diffs, historical file restoration, source selection and ZIP import, narrow-screen onboarding and catalog layout, review-link recovery, phone-width branding and approval, and sandboxed state and candidate previews.

The packaged release drill exercised real gVisor state and candidate checks, named approval, offline backup, relocated restore, and a Git worktree edit after restoring. The local development services started together and imported the public GitLab fixture through the real API. Its committed `public/index.html` rendered through the preview runtime.

The synthetic SQLite collaboration fixture applied 250 single-client edits and measured server-side merge, persistence and response serialization. On Node 24.22.3 the 50 KB file recorded 1.46 ms p50 and 5.66 ms p95. The 200 KB file recorded 3.11 ms p50 and 10.05 ms p95. Both returned a 31-byte raw Yjs delta on the final edit before base64 and HTTP overhead. The benchmark excludes network and browser rendering. Run `node scripts/collaboration-benchmark.ts 50000 250` to repeat it. The original analysis and catalog fixtures remain in `scripts/benchmark.ts` and `scripts/catalog-benchmark.ts`.

## Operating boundaries and next work

- Shared editing supports committed regular LF text files up to 256 KiB. State files are scoped by project, branch and path. Server snapshots and browser outboxes survive restarts. Presence expires after 30 seconds. The API has one process, bounded documents and presence, and authenticated short polling with state-vector deltas. Multi-node transport and CRDT history compaction are open.
- Static preview renders a constrained set of HTML elements, committed local CSS and bounded PNG, JPEG and WebP files from the same Git revision, with an opaque sandbox, scripts disabled, and browser network restrictions. App servers, Vite execution, JavaScript interaction, video, audio, SVG and hot module replacement require their own runtime work.
- The check profile requires `package-lock.json` and defined typecheck, build, and test scripts. Repository scripts run exclusively in the isolated check image. The report represents script exit outcomes. It does not collect per-test counts or capture raw project output.
- Named account authorization, the Git approval record, and local backups are appropriate for a trusted pilot. A public deployment needs stronger identity lifecycle, per-tenant resource isolation, durable audit retention, monitoring, and real-project load testing.
- Run manual screen-reader and cross-device usability checks on a real team workflow.

[Architecture](ARCHITECTURE.md) · [Roadmap](ROADMAP.md) · [Security](SECURITY.md)
