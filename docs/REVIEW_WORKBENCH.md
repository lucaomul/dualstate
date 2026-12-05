# Review workbench

The Integration screen can combine selected development states, preserve the resulting evidence and take a reviewer back to the code and application output they reviewed. The same branch includes hosted account entry, private developer conversations and a personal Builder request budget.

## Try it with two people

1. Run `npm ci`, `npm run build` and `npm run dev` with Node 24. Use two named project members and an HTML or supported React project. Give both contributor access. A third member with read access is useful for checking the review experience. [Project and team setup](TEAM_WORKSPACES.md)
2. In Workspace create two independent states. Commit a change on each. In Builder select **One project member**, choose the other contributor, select the state and start a conversation. A message can reference a source path. The message records the state revision at send time. Replies and inbox entries are visible only to the two people with current project access. Workspace administration alone does not grant access to the conversation. A shared operator credential represents one identity and cannot start a direct conversation.
3. In Integration expand **Compatibility forecast**, select two to four states in the desired merge order and choose **Simulate combination**. Open **Review this combination** to inspect Git conflicts, static impact, isolated checks and the Integration Passport. In Pip choose **Explain this combined candidate**. Simulation leaves the stable ref in place. Approval and GitHub publication remain separate authorized actions.
4. Commit another change to one of the source states. In Activity inspect the earlier checkpoint and choose **Compare with → Current state**. For a supported HTML entry each pane shows its own Git revision. A checkpoint also links to up to twenty reports that actually referenced it. Available analysis and check results are specific to the selected revision.
5. On a configured renderer choose **Render React component**, then **Save this render for seven days**. A reader can later open the saved output from the checkpoint, including after an API restart with the renderer disconnected. A maintainer can remove the saved render. The stored document contains sanitized server-rendered markup. The interactive worker's browser process, JavaScript state and network history are ephemeral. [Worker setup and supported profiles](LIVE_PREVIEW_RUNTIME.md)
6. In a private assistant conversation open **Personal provider → My daily request limit**. Set a limit from zero to one hundred. The default is twenty-five requests per UTC day. Each provider dispatch reserves one request, including failures and cancellations. Output bytes and serialized context bytes are available by provider and status. Provider billing and token counts are separate.

## Organization and team discussions

Open **Team → Organization and team channels**. Choose **Everyone in this organization** or one of your assigned teams. Start a thread, optionally mention a channel member, and send replies. The list identifies threads that mention you. Membership in an organization or team is sufficient for its channel. Repository access remains governed by separate project grants. Team channels require current team assignment even for the organization owner. The reference UI checks for new replies every four seconds while open.

Routes start at `/api/organizations/:org/channels/:channel/threads`. Use `general` for the organization channel, or the selected team UUID.

| Method | Path suffix | Contract |
| --- | --- | --- |
| GET | collection | Returns `{threads,before}`, newest threads first, with reply counts and recipient-specific mention flags. Optional `before` is a numeric cursor. |
| POST | collection | Takes `{nonce,title,text,mention?}`. Returns the persisted message ID. A retry with the same author, channel, UUID nonce and payload returns the original ID. A different payload using that nonce returns 409. |
| GET | `/:thread` | Returns the opening message and up to 25 replies. Use the returned `before` cursor to load preceding replies. |
| POST | `/:thread` | Takes `{nonce,text,mention?}`. The server binds the author and timestamp, verifies both channel scope and mention eligibility, and appends the reply. |

Thread records live in the backed-up `access.sqlite`. A channel is bounded to 250 threads, a thread to 100 replies, and a message to 4,000 characters. Threads expire after 90 days without a reply, with cleanup on startup and channel access. Replies expire with their parent. IDs are monotonic so a stale link cannot refer to a subsequently created thread. Private project discussions and AI conversations keep their separate storage and audience.

## Hosted sign-in

The reference client uses the official Supabase Auth library with PKCE. Configure the API with `DUALSTATE_AUTH_MODE=supabase`, the canonical HTTPS `DUALSTATE_SUPABASE_ISSUER` ending in `/auth/v1`, the expected audience, and the project's `sb_publishable_` browser key as `DUALSTATE_SUPABASE_PUBLISHABLE_KEY`. Configure optional `DUALSTATE_SUPABASE_LOGIN_PROVIDERS=github,google` only for enabled providers. Set Supabase's allowed web redirect to the application origin and pathname, and configure each provider's Supabase callback. Access and refresh tokens stay in the tab's session storage. Short-lived, issuer-scoped PKCE verifiers can be consumed by an email callback in another tab of the same browser profile. Shay can also use his existing Supabase client and send its access token to the API.

Settings supports email links, password sign-in, signup, reset and recovery, account sign-out and configured social providers. DualState verifies the signed token using the configured issuer and JWKS, then evaluates project grants. GitHub sign-in and GitHub App repository installation are separate authorizations. Live mail delivery, OAuth callbacks and refresh against a real issuer need staging verification.

## Contracts

Paths below start at `/api`. All project routes require current membership. Project and state identifiers are server-issued. Revisions are full Git commit SHAs.

| Operation | Request and permission | Result |
| --- | --- | --- |
| Discover account UI | Public GET `/auth/config` | `{hosted:null}` or trusted issuer, publishable key and enabled provider names |
| Simulate | POST `/projects/:project/forecasts` as contributor with `{stable, states:[{id,head}, …]}` | `{report,reused}`. Changed inputs return 409. Duplicate inputs or invalid counts return 400. Each project can generate twelve fresh combinations per rolling hour. Existing exact combinations can be reused. |
| Read recent forecasts | GET the same path as reader | Latest twelve, each with frozen inputs, candidate or conflicts, diagnostic count when available, approval and check status |
| Inspect checkpoint | GET `/projects/:project/states/:state/checkpoints/:sha` as reader | Commit date, subject, up to 200 changed paths, retained analysis/checks and linked reports. A commit outside this state’s history returns 404. |
| Historical preview | Append `/application-preview`, `/application-preview/runtime`, `/react-preview` or the supported live session endpoint to the checkpoint path | Same contracts and permissions as current state preview. A mismatched requested revision returns 409. |
| Retain SSR output | POST `/react-preview/saved` on a supported preview target, with `{revision}`, as contributor | Stores recent server-generated sanitized output. Missing fresh output returns 409. Browser-provided HTML is never accepted. |
| Read or remove retained output | GET `/react-preview/saved?revision=<sha>` as reader, DELETE the same path with `{revision}` as maintainer | Exact document or 404. Deletion is immediate. The reference UI confirms removal. |
| Private conversation | POST `/projects/:project/spaces` with `{kind:"direct",recipient,title,state,revision}` | Two distinct named members. Creator requires contributor. The conversation, history, file references and recipient inbox use the existing spaces endpoints. Each reply checks both participants’ project access. |
| Personal request budget | GET or PUT `/builder/usage` as a signed identity. PUT takes `{maximum}`. | UTC date, configured limit, used count and per-provider totals. Limit violations return 429 before conversation append or dispatch. |

## Storage and recovery

Forecast records are additive to `workspace.sqlite`. Each cache key includes the ordered state IDs and SHAs, stable SHA and key format version. The report and catalog entry commit together. A failed catalog write releases its temporary Git pin. The normal integration engine verifies current revisions and approvals again before advancing stable. No automatic enumeration of every possible combination runs.

`saved-previews.sqlite` stores at most 16 documents per project, 128 across the runtime, with a 512 KiB per-document cap. Older documents may be evicted early. Expired entries stop being served immediately and are purged at startup, at save and hourly. The offline backup utility includes this database when present. Backup retention is a separate operator policy. Restore the complete data directory and separately protected operator keys as described in [Operations](../OPERATIONS.md).

Direct-message recipient bindings, inbox entries and personal request counters live in `builder.sqlite`. Existing project discussions keep their original audience. Assistant sessions remain private to their creator. This deployment uses a single writer per data root. A multi-region or shared-database deployment requires a separate design.

## Desktop screenshots

Captured in Chromium using a temporary local project with two real Git worktrees. The example HTML headings make it easy to distinguish the historical revision from the current revision.

| Compare and review | Inspect and collaborate |
| --- | --- |
| [Select a state combination](screenshots/review/forecast.png) | [Compare a checkpoint to the current app](screenshots/review/checkpoint.png) |
| [Ask Pip about the combined candidate](screenshots/review/candidate-pip.png) | [Exchange a private revision-linked message](screenshots/review/private-conversation.png) |

[Open the team channel and threaded reply screenshot](screenshots/review/team-channel.png)

To regenerate these screenshots after building the reference client, run the focused workbench test suite.

```bash
DUALSTATE_REVIEW_SCREENSHOTS=docs/screenshots/review PLAYWRIGHT_CHROMIUM=/usr/bin/chromium npx playwright test tests/review-workbench.spec.ts --workers=1
```

## Project review inbox

Home opens the project's pending reviews. Switch to **Integrated history** for human-approved candidates that advanced the local stable branch. Each row opens the original report, including older reports outside the integration selector's recent list. Pending reviews can show a changed input revision, conflict, maintainer request for changes, or compiler diagnostics. Open the report for current check results, approval gates and GitHub publication.

`GET /api/projects/:project/review-queue` requires project reader access. Query parameters are `view=open|integrated`, `limit=1..30` (default 8) and an optional `before` cursor. Use `next` from the previous page. The cursor is a project-scoped report ID. Ordering by creation is stable when a new candidate arrives or a previously open candidate moves to the integrated view. Refresh the first page to see new items.

Each item contains report ID, stable base, candidate revision (nullable), state IDs and revisions, conflict count, whether a maintainer requested changes on that candidate, and compiler diagnostic count (nullable). The reference client compares the recorded revisions with the project's latest loaded Git heads to label stale inputs. The result is a read-only summary. All review, check, publication and integration actions keep their existing server-side revision and permission checks.

[Desktop inbox with a real maintainer decision](screenshots/review/review-inbox.png) · [Measured SQLite read latency](PERFORMANCE_BASELINE.md#project-review-inbox-reads)


Pending rows also include `validation` for the currently configured isolated-runner profile. Only a run for that row's exact candidate revision is eligible. The field distinguishes unavailable checks, no candidate, a run that has yet to be requested, and each actual worker status. Integrated history links to the original Passport for approval-time evidence. GitHub checks remain in the publication view.

## From a comparison to a combined candidate

Contributors can build a combined candidate directly from **Compare states**, including when arriving from Feature State Radar. The request keeps the comparison order and the two displayed commit IDs, along with the loaded stable revision. The existing forecast endpoint checks all three revisions under the project mutation guard and reuses an identical forecast. Open the returned report in Integration Sandbox to review its actual Git conflicts or inspect the combined preview and checks. Stable advancement still requires authorized human approval.

## Compare running applications

Choose **Preview compared applications** to open both development snapshots at the commits shown in the comparison. Start one or both isolated browsers when configured. Building a combined candidate from this view uses the pinned input revisions. If a state advances, close and reopen the paired preview to review its new head. The existing forecast gate rejects stale inputs.

In the original report, compare the combined candidate with the report's frozen stable or either frozen input. The output stays tied to that report even as current worktrees change. The interactive worker allows two active sessions per instance, so stop unused sessions before opening another comparison.

Candidate Passport, diff, preview, isolated checks, review and approval verify
the report's direct Git ref against its recorded commit. A missing, indirect or
mismatched pin returns HTTP 409. An operator can inspect these failures offline.
A revision remaining reachable through a different ref does not repair the pin.

A maintainer can preserve a previously saved React render for an approved report
using `POST /api/projects/:project/integrations/:report/react-preview/archive`
with `{revision,confirm:true}`. Capture requires the exact approval and direct
Git pin. Legacy saved HTML passes through the sanitizer before capture. The
first capture is immutable and repeated requests return its receipt. Readers
replay it with `GET` at the same path and `?revision=<approved-commit>`.
The digest binds the project, report, revision, capture time and serialized output.
The protected store accepts 16 frames per project, 128 overall and 512 KiB per
frame. A full store returns 507. Ordinary saved-render deletion and expiry
affect the transient copy. Backup includes the archive in saved-previews.sqlite.
