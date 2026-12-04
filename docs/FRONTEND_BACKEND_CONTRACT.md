# Frontend and backend contract

## Workspace replay

`GET /api/events` is an authenticated event stream for invalidating cached workspace views. A reconnect sends the last numeric event ID in `Last-Event-ID` and the response's opaque `X-Dualstate-Event-Lineage` value. A `checkpoint` event initializes the cursor. A `reset` event replaces the cursor and requires a fresh read of authorized workspace data. Reset can follow a writer restart, a restore or retention expiry. Treat normal events as idempotent invalidations, and discard cursor state when switching credentials. API reads continue to enforce current roles, including after an existing stream closes on revocation.

A private Builder draft can be rejected or restored with `POST /api/projects/:project/spaces/:room/proposals/:message/disposition`. Send `{status:"rejected"}` or `{status:"draft"}`. The current contributor must own the conversation. Disposition persists in conversation history and leaves Git and existing local editor drafts alone.

The Integration and Alignment views share the same review discussion. `POST /api/projects/:project/integrations/:report/notes` accepts `{text, revision?}` and requires contributor access. Submit the displayed candidate SHA, or the stable base for a conflicted report. The response is the updated integration. Notes record their original report and revision, including when inherited after conflict resolution. A mismatched supplied revision returns 409. The original request shape remains valid.

Home can load a lightweight, cursor-paged project review inbox. Follow its report IDs to the existing integration or alignment page. [Inbox fields and filters](REVIEW_WORKBENCH.md#project-review-inbox)

Use the published-PR evidence fingerprint when sharing an inspected page. Project readers can display its revision-bound counts through the Passport. [Request and response contracts](GITHUB_INTEGRATION_DESIGN.md#sharing-github-evidence-with-project-readers)

The published candidate view can read GitHub check runs and pull request reviews for the recorded revision. [Endpoint, scopes and pagination](GITHUB_INTEGRATION_DESIGN.md#check-runs-and-review-evidence)

The Team view links confirmed features to actual source revisions, independent state ownership and Pip Coordinator work. [Feature map and API](FEATURE_OWNERSHIP.md)

Feature cards can display current Pip comparison evidence keyed by confirmed feature ID. [State Radar contract](FEATURE_OWNERSHIP.md#feature-state-radar)

An active feature claim can open Code Studio at its target or start a private, revision-checked Builder room through the existing conversation API. [Feature-to-Builder flow](FEATURE_OWNERSHIP.md#from-claimed-work-to-code-and-builder)

Named users can manage a versioned profile, export their personal summary and close local access. Organization owners can offer a confirmed handover to an existing member. [Account contracts, retention and recovery](ACCOUNT_CONTROLS.md)

The continuation from `139f504` adds team-owned projects, GitHub device authorization, private Builder conversations, scoped BYOK, reviewed proposals and constrained candidates. [Current setup, access rules and API changes](TEAM_WORKSPACES.md)


Use the [preflight API reference](FRONTEND_INTEGRATION_CONTRACT.md) for all existing endpoints. Send the session access token as a bearer header on same-origin requests. Project membership controls repository, revision and report access. Fetch or refetch after an authorization change.

| Method and route | Access | Request | Response |
| --- | --- | --- | --- |
| `GET /api/projects/:project/states/:state/repository-profile` | Project reader | `revision=<40-hex SHA>`. State may be `stable`. | `RepositoryProfile` with observed revision, language extension counts, known root manifest dependencies, path evidence and omitted signal count. |
| `GET /api/projects/:project/integrations/:report/passport` | Project reader | Optional `download=1` for JSON attachment | `IntegrationPassport` v1. Includes revisions, freshness, Git merge result, available analysis, current check status, preview capability, reviews, recorded local approval and publication. |
| `GET /api/projects/:project/github/integrations/:report/publication-status` | Workspace administrator and active matching GitHub installation | Existing approved, published report | `GitHubPublicationStatus` with observed time and verified open, closed or merged state. |

All routes are read-only and use `Cache-Control: no-store`. Invalid inputs return `400`. Missing permissions return `401`, `403` or opaque `404` according to the preflight API policy. Profile mismatch, disconnected GitHub project or mismatched PR identity returns `409`. GitHub access, rate-limit and transport errors use `403`, `429` and `502`. The client can retry by refreshing, never by altering the expected revision silently.

Source discovery detects filename conventions and explicit dependencies in the root manifest. Route, test and entry signals are inventory hints. They can exist even if project configuration overrides them. No source body or dependency version is returned.

Show Passport freshness separately from historical results. An integrated record stays integrated when the source branches advance. A stale record can keep its historical check outcome. Approval check evidence is optional for older persisted records. A static entry signal means the Git tree contains a regular, bounded HTML file. The dedicated preview route determines whether it renders. A recorded publication is the last persisted publication event. The separate GitHub status route performs the provider lookup.

Shared interfaces live in `packages/shared/src/index.ts`. Present empty and unavailable states explicitly. Keep advisory maintainer feedback separate from local stable approval and GitHub's review requirements.

For private developer conversations, hosted account config, personal request limits, historical checkpoints, retained output and ordered combinations, use the [review workbench contracts](REVIEW_WORKBENCH.md).

## Multi-file Builder proposals

In an owned assistant room, send the usual provider, model and prompt to `POST /api/projects/:project/spaces/:room/messages` with `changePaths` listing up to eight explicitly selected paths, including new files and rename destinations. Omit the single-file `path` and `draft` options. Supply `expectedRevision` when repeating a request. The server sends only selected existing files and the existing bounded conversation/analysis context. The same SSE endpoint handles the response. `BuilderAttempt` retains the selection and a safe failure code. Provider response text never supplies tools or permissions.

| Method | Suffix under the room | Contract |
| --- | --- | --- |
| GET | `/proposals/:message` | Owner with current project access. Returns `BuilderProposalReview` with base revision, stale status, before/after text and operation for each file, and receipt after success. |
| POST | `/proposals/:message/apply` | Owner with contributor access sends `{revision, confirm: true}`. Returns state, revision, receipt and `replayed`. |
| POST | `/proposals/:message/disposition` | Existing reject/restore operation. Applied proposals return 409. |

The server validates selected paths and file content, stages the complete change in an isolated Git worktree, then advances the selected development state in one fast-forward. Stable stays separate. Rejected, stale, conflicting and already-pending changes cannot mutate the state. A lost response can be retried with the same base revision. Git reachability recovers a pending receipt after an interruption. Only one successful application appears in the shared project timeline. Fetch the new state revision to refresh preview and analysis. Rename destinations must be free, and a batch may touch each path only once. The existing single-file draft and Studio workflow remain available.

## Batch 01 named-test Intent Contracts

A project maintainer can `POST /api/projects/:project/integrations/:report/test-intents` with `{ candidate, requirement: { file, name, whenChanged? }, confirm: true }`. Both file and name are exact matches against the structured runner. The optional changed path limits applicability to that file. Organization owners can configure reusable `tests` on `PUT /api/organizations/:org/intent-policy` alongside `paths`, expected `version` and `confirm: true`. Omitting `tests` preserves prior requirements. An explicit empty list removes them.

The candidate checks and Passport responses expose optional `testIntents` with results and a fingerprint. Review Queue exposes the count of blocked test requirements. Approval submits the fingerprint from the displayed evidence as `testIntentFingerprint`. Read the latest result before retrying a 409. The server independently re-evaluates the exact candidate and active policy. An old fingerprint, missing report, skipped test, failed test, duplicate match or incomplete passing report cannot satisfy an applicable contract. Approved Passports retain the evidence reference used for approval.

This checks the approved test profile’s result. Repositories control their test source. Use file-preservation contracts when particular existing test sources must remain unchanged.

### Suite and dependency requirements

The existing Intent Contract payload also accepts `kind: "suite"` for a Vitest suite and `kind: "dependency"` for a resolved internal module edge. A suite requires a complete artifact and a passing result for each descendant case. The optional `suites` array is the exact parent hierarchy. For a dependency, `file` is the importer and `name` is the canonical target source path. An optional `whenAffected` path restricts applicability to a changed file or a reverse dependency found by static analysis. The Passport identifies module-graph results separately from runner artifacts.

Maintainers can replace a candidate's own list using `PUT /api/projects/:project/integrations/:report/test-intents` with `candidate`, `requirements`, `fingerprint` (or null for a candidate with no current policy), and `confirm: true`. The update is audited and invalidates earlier approval fingerprints. Organization rules remain mandatory and combine with candidate rules. Organization administrators can read `GET /api/organizations/:org/intent-policy/history` to see policy versions and actors.

Account closure now adds an `erasure` status object without changing `closed` or `cleanupPending` semantics. Provider deletion requires explicit `deleteIdentity:true`; omitting it preserves local-only behavior. Private assistant transcript export is cursor-paged, owner-only and current-project-authorized. [Consent, endpoints, retention and recovery](ACCOUNT_CONTROLS.md#durable-upstream-erasure-coordination). This is an engine checkpoint, not a declaration that the full frontend handoff is ready.
