# Persistent Pip

Pip records observed work on the API host. The companion can collect a finding while everyone has closed their browser. Project members can then inspect the originating states, commit hashes, paths and observation time. An observation can outlive the problem it describes. Open the comparison or current report before deciding what to do.

## Run and integrate

Use Node 24, Git, `npm ci`, `npm run build` and `npm run dev`. Authentication and local runtime setup are documented in [Team workspaces](TEAM_WORKSPACES.md) and [Preview runtime](LIVE_PREVIEW_RUNTIME.md). Opening Pip in a project exposes **Briefing & memory**. Team memory appears under **Team → Selected team** for assigned members. Deterministic monitoring, memory and scheduled analysis need no provider credentials.

1. With two signed-in contributors, create one state per person. Change an exported TypeScript interface in one, then change an importing file in the other. Close one user's browser. Keep the API process running.
2. Open that user's briefing. Each dependency observation carries source and consumer revisions. Follow **Open related work** to compare current states. **Mark briefing read** advances only that user's cursors through the displayed page. Older observations can refer to revisions that have since moved.
3. Save a private preference or a shared project decision with a source and retention period. Link the selected state revision if appropriate. Team members can use the separate team notebook without holding a project grant.
4. Schedule a state analysis now or later. A result includes the exact commit, changed-file count, unsupported-path count and up to 20 compiler diagnostics. The diagnostic file shortcut requires the state to still have that revision. The check is static. Separate isolated candidate tests remain in Integration.
5. On a current file finding, use **Draft a team question** to open a project discussion, edit the draft and optionally mention a project member. **Post message** sends it. **Fix with Pip** requires a personal provider connection and a contributor role. Confirm the provider request, inspect the replacement in Code Studio, analyze and explicitly accept or discard the draft. The normal candidate, check and approval workflow still applies.
6. In Integration, open Pip and **Explain this combined candidate** for its current passport. In an isolated browser preview, inspect a JSX element and expand **Pip · evidence for this source**. Only matching paths at the instrumented revision qualify.

## Storage and authorization

`companion.sqlite` lives under the existing runtime data directory. Initialization is additive. The normal workspace backup includes it and checks SQLite integrity at restore. The API's exclusive workspace lock owns the worker.

| Data | Access and lifetime |
| --- | --- |
| Personal notes | Signed-in identity only. Supabase scope derives from trusted issuer and immutable subject. Other users, including project maintainers, cannot access the personal notebook through the API. |
| Project notes | Project readers can read. Contributors can create and edit their own. Maintainers can moderate. A scope and record version protect edits and deletion. |
| Team notes | Actual current team assignment required for every access. An organization manager must also be on the team to moderate. Removing the assignment denies the next API call. |
| Notes and their sources | Explicit human entries only. 100 notes per space, up to 600 characters plus a 180-character source, bounded 7/30/90-day retention renewed explicitly on save. Pinning changes sort order. Common key formats are rejected. Arbitrary free text can still contain sensitive information. Never enter credentials. |
| Memory audit | Create, update and deletion record opaque identity, note ID and time in the same transaction. The audit omits note content. Retained up to 250 recent operations per scope for 30 days. Backups have their own operator-controlled retention. |
| Watch observations | Up to 250 per project, retained 30 days. A project change queues a durable, coalesced refresh. Git reads and completed analysis feed the existing rule engine. Duplicate observations at the same evidence revisions share one fingerprint. The journal excludes per-user finding dispositions and private chats. |
| Briefing | Project-authorized observations and the existing 500-entry activity timeline are delivered in chronological pages of up to 25 each. Accounts have independent durable high-water marks. Quiet hours use UTC, support midnight crossings and suppress interruptions. Snooze lasts at most seven days. |
| Scheduled analysis | One immutable state revision per task. The read-only worker takes one task at a time, with up to 12 pending per principal or project and 100 total. Grants expire within 24 hours or the originating Supabase JWT lifetime. Local token rotation invalidates outstanding grants. Completed task history is retained 30 days. |

The watch queue coalesces bursts. An intermediate change can be superseded before collection. It records the current rule set's highest-priority 100 observations per evaluation. Activity and journal retention bound how far back a returning user can look. Changes made outside DualState need a supported synchronization operation. An offline API resumes queued work at startup. Periodic processing runs in the API and expensive analysis uses the existing bounded compiler worker. Horizontal multi-host scheduling needs a shared execution/lease architecture.

Scheduled work rechecks expiry, project role and identity mapping during execution and before recording success. Moved revisions fail closed. The worker aborts on timeout or cancellation, retries temporary worker saturation up to three attempts, and recovers interrupted work within the same attempt limit. Job history records real status transitions. Scheduled tasks cannot access BYOK credentials, send messages, run repository scripts, approve integrations or publish code.

## Client API

Use the usual bearer header and same-origin project requests. Shared types are in `packages/shared/src/companion.ts`. Authorization errors and stale versions use the existing API error envelope.

| Method and route | Contract |
| --- | --- |
| GET /api/pip/memories | List signed-in user's private notes. |
| GET /api/projects/:project/pip/memories | List project notes and the caller's edit permission. |
| GET /api/organizations/:org/teams/:team/pip/memories | List member-visible team notes. |
| POST to any memory collection | Submit note, source, days and pinned. Project notes may include a state ID and its current revision. |
| PUT or DELETE collection/:memory | Update fields or delete with the displayed integer version. A stale write returns 409. |
| GET collection/history | Read the authorized scope's 50 latest content-free audit entries. |
| GET /api/projects/:project/pip/briefing | Returns events, activity, through, more, policy and current quiet state. |
| PUT …/briefing/acknowledge or …/briefing/policy | Send the displayed through object or start/end UTC hours plus snooze epoch in milliseconds. Readers can change their own settings. |
| POST or GET …/pip/jobs | Schedule with state, revision and optional delaySeconds, or list the caller's latest 50 tasks. |
| DELETE …/pip/jobs/:job or GET …/pip/jobs/:job/history | Cancel one's own pending task or inspect recorded transitions. |

## Boundaries for evaluation

Voice is off by default. Only a browser voice reporting local synthesis is eligible. Availability depends on installed system voices. The approved starter head poses remain in use. Full-body movement, external push/email delivery, automatic preference inference and unattended paid AI repairs remain open. No private notebook is automatically sent to a provider. The reference client is independent of Shay's frontend.

Run `npm test` and `PLAYWRIGHT_CHROMIUM=/usr/bin/chromium npm run test:e2e` with the production bundle built first. The two-user browser acceptance uses real authenticated HTTP sessions, Git and compiler analysis. Its generated replacement comes from a controlled provider stream. Live provider sign-off requires a staging account.

## Schedule an isolated candidate check

With a configured runner, open an unapproved, current integration candidate, then **Pip → Briefing & memory → Scheduled analysis**. Choose when to enqueue its checks. The schedule records the exact report, revision, runner image and authorizing session. At dispatch, Pip rechecks membership and candidate freshness. The check queue records a durable dispatch receipt so a restarted Pip job cannot enqueue a second run. The job reports the request and links to the candidate. Only the runner can record a check outcome.

`POST /api/projects/:project/pip/jobs/candidate-check` accepts `{report, revision, delaySeconds}` from a current project contributor. `GET …/pip/jobs` includes the optional `kind: "candidate_check"`, `report`, and `checkId`. The existing list and cancellation operations remain scoped to the scheduling user. After dispatch, cancel pending isolated execution from Integration Sandbox.

## Batch 02 scheduled review and recovery

Pip can schedule a read-only candidate review summary against a frozen revision. It records the actual review, discussion and isolated-check status observed at execution. It does not enqueue a check or change Git. A changed candidate or revoked grant blocks the task.

Pending jobs can be paused, resumed or cancelled by their owner. Review, analysis and candidate-check schedules accept a scoped `requestKey` for retries. Execution transitions and history are committed together, and resumed check dispatches keep the same receipt. Timeouts, temporary worker unavailability and queue pressure use bounded backoff. An interrupted writer is recovered through the existing single-writer restart path.

Completed results enter the private project briefing when the owner opens it outside quiet hours. Availability and acknowledgment are persisted separately. Completion also writes a scoped workspace invalidation for connected clients. Delivery is in-app and the API remains subject to current project access. Batch 05 adds bounded recurring review management and private delivery preferences below; external delivery remains open.

## Batch 05 task operations

The trusted `GET …/pip/task-catalog` lists only analysis, isolated candidate-check dispatch, and read-only candidate review. It reports current scheduling permission, runner availability and eligible teams. No model or repository text can register a task. Analysis/checks are one-shot; review series have 2–8 occurrences, at least 60 seconds apart, with the entire horizon inside the original session grant. Downtime schedules the next occurrence after completion rather than replaying missed intervals.

All three scheduling routes accept an optional `team` ID. That scope requires a current seat, actual membership and a contributor/maintainer grant through that specific team at scheduling and execution. Another project grant cannot rescue a revoked selected-team grant. Results and controls remain private to the scheduling account; team scope is an additional authorization restriction, not a shared inbox. Team-bound authority fields fail closed on older workers. Existing project-only grants remain compatible.

`POST …/pip/jobs/series/:series` accepts `{revision, action: "pause" | "resume" | "cancel", confirm: true}`. Pause lets an already running occurrence finish and pauses its successor. Cancellation stops pending/active work and prevents successors. Resume rechecks original authorization; single-occurrence controls cannot bypass a paused series. `POST …/pip/jobs/:job/retry` accepts `{revision, confirm: true}` for failed/cancelled work below three total attempts, obtains fresh same-owner/same-team authorization and revalidates the current source/candidate. Retry cannot revive a cancelled series, widen scope or reuse a stale revision. Temporary failures still use bounded automatic backoff. Shutdown/revocation interrupts waiting even when an underlying read is uncooperative; late results cannot become success evidence.

`GET/PUT …/pip/notifications` reads or replaces the caller's private per-project `{version, enabledKinds}`. Updates use compare-and-swap; duplicate/unknown kinds are rejected. Muted results remain in task history and become inbox-eligible if re-enabled within retention. Quiet hours and snooze continue to take precedence. These preferences stop notifications, not execution. Account export includes bounded preference records and local erasure removes them. Histories retain at most 100 transitions per task, with existing 30-day terminal-task cleanup; active work sorts first in the latest-50 list.

The reference companion provides a scope selector, result preferences, task history, explicit retries and remaining-series controls. External push/email delivery, distributed scheduling and unattended paid AI repairs remain open. No task can approve, publish, mutate source or access provider credentials.

### Scheduled task notifications

Completing or failing a task records a pending in-app event in the same SQLite update.
The worker checks the original project/team grant, expiry, enabled task kinds and quiet
hours before publishing an actor-scoped invalidation to the workspace event stream.
A retry uses the same event-store effect ID. Muted or quiet events are reconsidered
within a minute, subject to grant expiry. Transport failures retry after 1, 2, 4 and
8 seconds, with a five-attempt limit. Explicit task retry resets the prior event state.

The private task list and paged metadata export include `eventStatus` (pending, held,
retrying, published, suppressed or failed), `eventAttempts`, `nextEventAt` and
`eventUpdatedAt`. Published means the workspace event store accepted the invalidation.
The existing `notifiedAt` and `acknowledgedAt` track briefing availability and
acknowledgment separately. Older terminal jobs have no event receipt. Receipt retention
and account erasure follow their parent job. External push and email remain open.
