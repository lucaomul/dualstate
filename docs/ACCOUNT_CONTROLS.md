# Account controls and organization ownership

A signed-in member can change their display name, claim a unique handle, download a personal account summary and close their account on this DualState installation. Open **Settings → Personal account**. The same controls support local member tokens and verified Supabase users. The shared operator identity has a separate administrative lifecycle.

## How to hand over an organization

1. Open **Team**, select the organization and expand **Organization ownership**. The recipient must already be a member.
2. Disconnect its GitHub installation first. A fixed operator binding requires an operator configuration change. The new owner can authorize their own installation after the handover.
3. Choose the recipient and confirm **Offer ownership**. The offer expires after 24 hours. Both parties can cancel it.
4. In their own session, the recipient opens the same section and confirms **Accept ownership**. The server rechecks the binding, active offer, ownership limit and current owner. One transaction transfers ownership and removes redundant admin grants. Existing project and team grants continue independently.
5. The former owner can leave by closing their account once all their organizations have a new owner.

## API contract

All routes use the existing bearer authentication middleware. Account routes derive identity from the verified principal. Organization privileges and repository grants are separate. JSON errors include a readable message.

| Method and path | Input | Result and authorization |
| --- | --- | --- |
| GET /api/account | None | Current member identity, display name, handle, integer version, ownsOrganization. New profiles start at version 0. |
| PUT /api/account | name, handle, version | Updated profile. Handles are case-insensitive, 3–24 ASCII characters and start with a letter. Duplicate handles and stale versions return 409. |
| GET /api/account/export | None | Attachment containing the caller's profile, memberships, effective project grants, personal Pip memories, connected provider names and current UTC Builder usage. |
| POST /api/account/closure | None | Single-use challenge and expiry, scoped to this actor and identity for five minutes. Organization owners receive 409. |
| DELETE /api/account | challenge, confirmation equal to CLOSE | Revokes access. 200 confirms private cleanup finished. 202 means access was revoked and private cleanup will retry. Anonymous and operator requests have no personal account controls. |
| POST /api/organizations/:org/ownership | recipient member ID | Owner creates or replaces an offer. Returns id, recipient and expiry. |
| GET /api/organizations/:org | None | The existing directory includes the active transfer for its sender and recipient only. |
| POST /api/organizations/:org/ownership/:offer/accept | confirm equal to true | The intended recipient accepts once. An expired, revoked or superseded offer returns 404. A connected GitHub binding returns 409. |
| DELETE /api/organizations/:org/ownership/:offer | None | Sender or recipient cancels the offer. Removal of either member also invalidates the offer. |

## Retention and recovery

Account closure commits the access revocation and a cleanup queue in the access database before erasing private records in the companion, Pip and Builder databases. A failure leaves a retryable task. The service drains pending work on startup and every minute while running. A digest of the closed identity prevents a freshly issued hosted JWT from recreating access. The deployment must retain the revocation ledger when restoring backups.

Closure removes personal Pip notes, personal responses, scheduled tasks, briefing preferences, private assistant conversations, saved provider credentials and Builder usage. Team and direct conversations shared with other people, shared Git revisions, review and audit records retain their attribution. The web client clears its tab session and removes the departing user's Code Studio and shared editing drafts from this browser where the storage APIs allow. Other devices or browser profiles may still hold offline copies.

The JSON download is a personal summary. Private chat transcripts, repository contents, shared history and browser drafts are outside its scope. Closing a workspace account does not delete the upstream Supabase Auth, GitHub or BYOK provider account. Administrator recovery, erasure from backups and provider-side deletion require an operator retention policy before external onboarding. Staging hosted identity and mail flows still require real configuration.

## Reproduce

Run the standard installation and build from the repository root. The API tests use temporary SQLite stores, Git projects and locally signed ES256 credentials. The browser journey uses two independently authenticated Chromium contexts, exercises the ownership handover, opens the real downloaded file and checks that the other member retains project access.

```sh
npm ci
npm run build
npx vitest run apps/api/src/account-controls.test.ts
npx playwright test tests/account-controls.spec.ts
```

[Desktop Settings screenshot from the two-member Chromium journey](screenshots/review/personal-account.png)

## Durable upstream erasure coordination

Upstream deletion requires an explicit `deleteIdentity:true` in the confirmed DELETE request; legacy callers retain local-only closure and report `not_requested` for hosted identities. No provider identifiers are retained for non-consenting requests. New closures transactionally record an erasure request before deleting identity mappings. The additive `erasure` response distinguishes `local` cleanup from `upstream` (`pending`, `running`, `failed`, `acknowledged`, or `not_applicable`). `cleanupPending` still refers only to local cleanup. Missing provider configuration never becomes an acknowledgment. Legacy closures have no recoverable provider identifiers; operators must reconcile those separately rather than infer upstream erasure.

An operator may configure `DUALSTATE_SUPABASE_ERASURE_KEY_FILE` alongside Supabase authentication. Keep this dedicated administrative credential outside the repository and browser. The adapter binds DELETE to the configured HTTPS Auth origin and exact subject, disables redirects, requests hard deletion and treats only success or already-absent 404 as acknowledgment. Tests use controlled transports; no live identity has been deleted by this verification. This does not delete GitHub/BYOK accounts or backups.

The single writer processes locally cleaned requests on startup/every minute, with 15-second attempt bounds, ten attempts and capped exponential backoff. Interrupted attempts recover after restart; request IDs remain stable across retries. Administrator-only `GET /api/operations/account-deletions`, `GET …/:request`, and `POST …/:request/retry` (with `confirm:true`) expose redacted status/audit and explicit exhausted-request retry. Provider identifiers are scrubbed after acknowledgment. Terminal metadata/audit expires after 30 days; unresolved requests retain only identifiers needed for retry until resolved. Closed-identity digests remain the necessary access-revocation ledger. Shared Git, review attribution and team assets are preserved.

Private Builder transcript portability uses `GET /api/projects/:project/spaces/:room/export?after=0&limit=4`. Only the assistant-room owner with current project access can export. Follow `next` until null. Pages contain revision-bound messages, integrity-checked tool receipts and requested controls/skills; credentials are excluded. This is live keyset pagination, not a frozen snapshot: quiesce conversation writes for a stable export. Revocation applies on every page. Shared/direct conversation export and complete cross-store portability remain separate unfinished criteria.

## Pip task portability

`GET /api/projects/:project/pip/jobs/export?limit=10` returns the requesting identity's task metadata and up to 100 retained execution transitions per task. Pages allow 1–20 tasks in UUID binary order. Follow opaque `next` using `?cursor=...`; changing a bound page size, modifying a signature, reusing another account/project cursor, or using an expired cursor returns 400. Cursor signing material is server-only in the backed-up companion database and survives restart. Cursors expire after one hour and never grant access: current account and project authorization are checked on every page.

The export also includes this account's current per-project notification and quiet-hour preferences, including when there are no tasks. It excludes execution grants, provider credentials, raw diagnostic/source content and free-text result bodies. This is live keyset pagination: concurrent insertion/deletion can change the set; it is not a frozen export snapshot. Existing summary and job-list endpoints are unchanged. Retained history cannot reconstruct previously expired/deleted tasks.

`GET /api/builder/usage/export?limit=20` exports the caller's retained 30-day usage ledger and provider-reported token receipts beyond the existing summary's 50-row limit. Follow `next` as `after` (a caller-editable UUID position), with 1–20 rows per page. This is live keyset pagination, not a signed authorization token or snapshot; arbitrary positions cannot change the mandatory owner filter. Rows omit credentials, owner identifiers and organization aggregates. Each request authenticates the current account; missing token counts remain null. Existing usage/summary APIs are unchanged. This exports recorded provider evidence, not independent billing attestation.

## Account export discovery

`GET /api/account/export/manifest` requires a current named account and lists supported collections, endpoints/discovery links, availability, completion, pagination and limitations. The existing summary adds its manifest link without removing fields. A manifest is a coverage report, not a claim that the full account package is complete.

`GET /api/account/export/projects` discovers current authorized project IDs and their Pip export links. `GET /api/account/export/conversations` enumerates owned private assistant rooms across those projects, bypassing the UI conversation-list cap, with transcript links. Both accept `limit` 1–20 and opaque `cursor`. Signatures bind account, collection, expiry and page size; cross-user/scope, changed, expired or malformed cursors return 400. Signing keys remain private in backed-up SQLite and survive restart. Access is recalculated on each page; removed projects and other owners' rooms are excluded. Transcript retrieval independently rechecks project access. Both indexes use live keyset semantics, not a frozen snapshot.

The audit still finds missing shared-authored-record portability and broader account lifecycle acceptance. Browser drafts are client-local, not server-held. Previously expired/deleted records and backups are not reconstructed by export. Project revocation intentionally limits retained project-content export; it does not grant historical access through a cursor.

Personal finding data is available through `GET /api/projects/:project/pip/responses/export` and `GET …/pip/history/export`. Both use bounded, collection/account/project-bound signed cursors and require current project access. The former exports retained finding/disposition pairs; the latter exports only that actor's retained acknowledgment/dismissal events, not other users' history or shared task actions. The project discovery index links both collections. Findings/history may already have expired under existing retention.

`GET /api/account/export/memory-history` exports the named account's retained content-free personal-memory audit, with signed bounded pagination and a 30-day retention disclosure. Other users' audit records and deleted/expired content are excluded. The manifest now lists these available collections. Existing private preference arrays are bounded by the workspace's 100-project limit; per-project Pip export additionally supplies current preferences without requiring task records.

Private transcript pages additionally include retained model/request metadata, draft/impact flags, change scopes and failure taxonomy alongside existing controls, skills and tool receipts. Durable workspace proposal-application receipts are a separate collection and are explicitly marked missing by the manifest; normal proposal-review APIs remain available. Shared authored project/organization records also remain unexported. These are concrete locally implementable portability gaps, not external-credential blockers. Complete account portability and the combined lifecycle package remain PARTIAL.

## Read-only Builder application evidence

`GET /api/account/export/builder-applications` exports bounded signed-cursor pages of the named account's retained private proposal/request markers across currently authorized projects. Each item binds account, project, state, source revision and proposal ID (`room-message`). The manifest links it. Private transcript items also add `application` evidence without changing their existing pagination.

Receipt state is authoritative: `completed` means the persisted completed bit, with `verification: persisted_only`; `recorded_incomplete` carries `recovery: requires_explicit_validation`. Export never invokes Git or the normal recovery method, never marks a receipt complete, and never claims the candidate can actually be recovered. Proposal rejection is separately exported from the message status. Failed/cancelled/interrupted generation without an application receipt is labelled as the generation stage, not a failed Git mutation. An `applied` message without a receipt does not become verified completion.

Receipt JSON is bounded and validated against exact actor/state/source revision and known fields. Malformed or mismatched evidence returns 409. Export omits prompt text, credentials and grants. Current owner/project authorization applies to every page; cursor scope, account, page size and expiry are authenticated and survive restart. Historical coverage is explicit: the existing table stores the latest durable receipt per proposal, not a complete preflight/retry journal. Export cannot reconstruct overwritten/unrecorded attempts. Original audit rows and Git refs remain unchanged.

`GET /api/account/export/authored-messages` exports bounded signed-cursor pages of the caller's own user-authored project discussion/direct messages. The export recalculates project access and current direct-conversation audience for every page, including after restart. Private assistant rooms, AI/system messages, other authors and inaccessible direct conversations are excluded. It reads no credential or provider/system-prompt stores. The manifest marks shared-authored coverage PARTIAL: organization channels and review records are not yet included. Existing conversation APIs are unchanged.

### Retained application-attempt journal

New authorized application requests record a bounded durable journal, including completion, idempotent replay, rejection/failure codes and prepared candidate receipts. No provider prompts or error bodies enter this journal. A process restart marks a still-running journal entry interrupted; this does not assert whether its Git candidate was applied. Prepared receipts remain recovery candidates requiring explicit validation. Authoritative canonical application receipts remain unchanged by journal retention.

Each application index/transcript item links `GET /api/projects/:project/spaces/:room/proposals/:message/applications/export`. It requires current project access and private-room ownership and uses account/proposal-bound signed pagination. Pages contain up to 20 attempts; the last 100 per proposal are retained, preserving in-flight attempts. Export reads only the stored journal and validates receipt account/state/source bindings. It performs no Git operations or completion recovery. Older writers and pre-journal history cannot be reconstructed. This journal begins with the supporting API revision; rollback to older writers stops new journal capture without fabricating coverage.

## Own organization posts and integration records

`GET /api/account/export/organization-posts` returns only the account's authored posts, with original post/org/channel/thread IDs, timestamp and own title/text. Every page checks current organization membership and seat; restricted channels additionally require actual team membership. Owner/admin status alone never grants restricted-channel export. The 90-day root-thread retention window is preserved. Pages scan at most 20 own records and can be empty with a signed continuation after access loss; clients must follow `next` until null. Export does not purge or alter shared posts.

`GET /api/account/export/reviews` returns only notes and current retained review decisions with the account's exact actor ID, in projects it can currently access. It returns project/report/revision, original report where recorded, timestamp and own text/decision; unrelated report payloads and other authors are excluded. The contextual `recordKey` uses report/kind/array position because these legacy entries have no separate durable event ID. Inherited notes can appear in more than one context; replaced/deleted decisions are not reconstructed. Both collections use live keyset pagination, signed account/collection/limit/expiry binding, restart-persistent signing keys and current authorization on every page. Existing export APIs are unchanged; the manifest lists the new collections.

## Source-bearing Pip task results

The separate opt-in collection `GET /api/projects/:project/pip/jobs/results/export` exports the caller's retained task detail and diagnostic results. Project discovery supplies `pipResults`. The response binds each original task ID and source revision to its project. Existing metadata export and cursors retain their original format. Source cursors add an authenticated collection discriminator and retain account, project, page limit and one-hour expiry binding across restarts. Every page requires current project reader access.

Only diagnostic path, line, code and message and task detail are exported. Unknown persisted diagnostic properties are discarded. Text fields containing recognized private-key headers, common provider/GitHub key prefixes, JWTs, bearer tokens or credential assignments are omitted in full and replaced with null. Each omitted field appears in `omitted`. This is a conservative pattern policy, with explicit disclosure that unrecognized secrets can remain. Consumers must treat source as private, untrusted text. Credentials, grants and provider/system prompts are never queried for this collection.

Detail is limited to 8192 UTF-8 bytes, serialized analysis to 65536 bytes, diagnostics to 20 entries, and a page of result items to 262144 bytes. Malformed or oversized persisted fields return 409. An oversized aggregate page returns 413 and can be retried with a smaller limit. Export reads stored jobs/history without executing or recovering tasks, writing audit records, marking notifications, or accessing Git. Coverage follows retained live records, including failed/cancelled tasks, and cannot reconstruct purged results.

### Portability acceptance audit

The retained personal-data collections now cover summary/preferences, current project discovery, private conversations, provider usage, durable application evidence and attempt journal, personal memory and finding history, authored project/direct/org messages, integration notes/reviews, and metadata plus opt-in source-bearing task results. Existing retention and current access fences apply to all content. Historical purged data, overwritten pre-journal attempts and client-local drafts have explicit coverage disclosures. Source credentials use the omission policy above. Export routes preserve authorization, private ownership and read-only state. Consent-based upstream erasure coordination, retry/status evidence and local closure are implemented separately. On this retained-data contract the account portability/erasure implementation package is COMPLETE. Hosted-provider verification remains pending, as do the other account/organization lifecycle packages.

Named accounts can GET or PUT `/api/account/presence-visibility` with
`{mode}`. The existing `workspace` mode allows project collaborators to see
shared state/file and editor cursor metadata. `online` shares only client and
actor on the project roster. `hidden` suppresses presence across projects
and devices, including shared-document heartbeats. Changing modes clears
existing entries immediately. The next heartbeat uses the new preference.
Personal export includes `presenceVisibility` and closure erases the preference.
A project reader can disconnect an individual client with
`DELETE /api/projects/:project/collaboration/presence?client=<uuid>`.
This affects only the caller's entry. A subsequent heartbeat reconnects it.
