# DualState backend contract

This documents the routes implemented by the DualState runtime. It describes the backend interface independently of Shay's UI and Supabase client. Request validation is in [server.ts](../apps/api/src/server.ts). Response shapes are defined in the [shared types](../packages/shared/src/index.ts) and [Pip types](../packages/shared/src/pip.ts).

## Transport and authorization

Serve the UI and `/api` behind the same origin. On each protected request, send `Authorization: Bearer <access-token>` and JSON content type for JSON bodies. This also applies to SSE. In Supabase mode, use a current Supabase access token. Health probes and separately authenticated runner and webhook routes use distinct contracts. Bearer tokens must stay out of query strings, logs and activity records.

| Symbol | Minimum access |
| --- | --- |
| Session | Any verified session, including users awaiting project access |
| Reader | Reader, Contributor, Maintainer or workspace administrator for the project |
| Contributor | Contributor, Maintainer or workspace administrator |
| Maintainer | Maintainer or workspace administrator |
| Admin | Workspace administrator |
| Public | Endpoint with its own narrow ingress rules |

Resource IDs are UUIDs unless noted. Revisions are full 40-character lowercase Git SHAs. Paths are normalized repository-relative UTF-8 paths, up to 240 characters. URL-encode query paths. Source writes accept up to 256 KiB. Responses generally return `200` with JSON. Presence and accepted provider webhook transmissions return `204`.

Handle `400` validation errors, `401` session renewal, `403` insufficient role, `404` missing or inaccessible resource, `409` stale revision or conflict, `413` input size, `415` unsupported text or archive input, `422` rejected remote or invalid assignment, `429` capacity and rate limits, and `503` unavailable key service or feature infrastructure. Errors use `{ message, issues? }`. Reload authoritative revisions and review again after `409`. Avoid blindly retrying writes; GET and an explicitly idempotent approval retry are safer refresh paths.

## Identity, membership and events

| Method and path | Access | Input and output |
| --- | --- | --- |
| `GET /api/health` | Public | `{ status: "ok" }` |
| `GET /api/access/session` | Session | `WorkspaceAccess { actor: { id, name }, admin, membershipEnabled, roles }`. This is the runtime profile and source of truth for project permissions. |
| `GET /api/projects` | Session | `Project[]` scoped to project grants for a regular user. Empty is valid. |
| `POST /api/projects` | Admin | `{ name, files?: [{path,content}] }` → `Project` |
| `GET /api/projects/:project` | Reader | `Project` with stable SHA and independent states |
| `GET /api/projects/:project/members` | Admin | `WorkspaceMember[]` including nullable project role |
| `POST /api/projects/:project/members` | Admin | `{ name, role, subject? }` → `{ member, token? }`. In Supabase mode `subject` is the user UUID and `token` is absent. Local mode issues a one-time display of the bearer. |
| `PATCH /api/projects/:project/members/:member` | Admin | `{ role: ProjectRole or null }` → updated member. Null removes the project grant. |
| `PUT /api/access/members/:member/identity` | Admin | Supabase mode. `{ subject }` → `{id,name}`. A conflicting member/subject binding returns `409`. |
| `DELETE /api/access/members/:member/identity` | Admin | Supabase mode. Detach the identity from the workspace member → `{revoked:true}`. Project role rows remain available for controlled relinking. |
| `POST /api/access/members/:member/rotate` | Admin | Local mode only. Returns a new local credential. |
| `GET /api/projects/:project/invitations` | Admin | Active `ProjectInvitation[]` |
| `POST /api/projects/:project/invitations` | Admin | `{name,role}` → `{invitation,code}`. Code expires after 24 hours and is returned once. |
| `DELETE /api/projects/:project/invitations/:invite` | Admin | `{revoked:true}` |
| `POST /api/access/invitations/accept` | Session in Supabase mode | `{code}` → `{project,token?}`. Supabase returns the project only. Local mode also supports redeeming without a bearer for a named local credential. Changes commit atomically. |
| `GET /api/events` | Project member or Admin | Fetch SSE with the bearer header. A `data: workspace` frame invalidates authorized views. No entity payload. Reconnect and refetch after interrupted connections. Streams end at JWT expiration or when the last grant is removed. |
| `GET /api/projects/:project/activity?before=` | Reader | `ProjectActivity[]`, up to 25 entries. Use the last ID as the next cursor. |
| `GET /api/operations` | Admin | `OperationsStatus` for this runtime instance |

Use the API member ID for app-level assignments. Supabase user UUIDs are for verified linking and sign-in only. Read project grants again after revocation or invitation redemption. Account labels come from runtime provisioning, not mutable JWT metadata.

## Repositories

Paths below project scope are relative to `/api/projects/:project`. All routes in this section require Admin unless noted.

| Method and path | Request → response |
| --- | --- |
| `POST /api/import/git` | `{name,url,branch}` → `Project`. Canonical public HTTPS GitHub or GitLab only. |
| `POST /api/import/zip?name=` | Binary `application/zip` body → `Project`. The UI can use project creation with explicit files for folder upload. |
| `GET /api/github/status` | `{configured,publish}` |
| `GET /api/github/repositories?page=` | `GitHubPage<GitHubRepository>` |
| `GET /api/github/repositories/:repository/branches?page=` | `GitHubPage<GitHubBranch>`. Repository ID is a positive integer. |
| `POST /api/import/github` | `{name,repository,branch}` → `Project`. Requires the selected installation's repository grant. |
| `POST /github/fetch` | `GitHubComparison`. Fetch and inspect without advancing stable. |
| `GET /github/file?stable=&fetched=&path=` | `{left,right}` with string or null. Both expected revisions must match. |
| `POST /github/state` | `{revision,name,owner}` → worktree `State` pinned to that fetched revision |
| `POST /github/integrations/:report/publish` | `{candidate}` → `GitHubPublication`. Requires enabled write mode and exact local approval. Creates a review ref and PR, with retries recovering the prior result. |
| `DELETE /github` | `{connected:false}`. Detaches the local source link. |
| `POST /api/github/webhooks` | Signed GitHub ingress. Raw HMAC, supported push body and unique delivery ID. Returns `204`. |

## States, source, analysis and preview

`P` means `/api/projects/:project`, and `S` means `P/states/:state`.

| Method and path | Access | Input and output |
| --- | --- | --- |
| `POST P/states`, `PATCH S` | Contributor | `{name,owner}` → `State`. Owner is a label, while access comes from project roles. |
| `PATCH S/archive` | Contributor | `{archived,revision}` → `State` |
| `GET S/history?offset=&limit=&path=` | Reader | `StateHistory`, optionally restricted to one file |
| `GET S/file-version?path=&revision=` | Reader | `SourceFile` at a reachable previous revision |
| `GET P/compare?left=&right=&path=` | Reader | `StateComparison`. Both states belong to the same project. |
| `POST S/rebase`, `POST S/rebase/resolve` | Contributor | No body for the first, `{preview,edits}` for resolve → `RebasePreview` |
| `POST S/rebase/copy` | Contributor | `{preview,name,owner}` → separate `State` |
| `GET S/files`, `GET S/file?path=` | Reader | File paths or `SourceFile`. These support `stable` as a read target. |
| `PUT S/file` | Contributor | `{path,content,revision}` → `SourceFile` at the resulting SHA |
| `POST S/file-operation` | Contributor | `{operation:"delete" or "rename",path,to?,revision,preview}`. Preview returns `Impact`; apply returns `{path}` with null for deletion. |
| `GET S/diff?path=` | Reader | `{diff}` between worktree revisions, optionally per file |
| `POST S/impact` | Contributor | Optional `{path,content,revision}` draft → `Impact` |
| `POST S/analysis-jobs`, `GET S/analysis-jobs/latest` | Contributor for POST, Reader for GET | `AnalysisJob` or null from latest read; reports apply to that exact state head. |
| `DELETE S/analysis-jobs/:job` | Contributor | Cancels an applicable analysis job. |
| `GET S/impact-notices?path=` | Reader | `ImpactNotice[]` for current sibling revisions |
| `GET S/application-preview?entry=&revision=` | Reader | `ApplicationPreview`. Include expected SHA. Defaults to `index.html`. |
| `GET S/application-preview/runtime?revision=` | Reader | `PreviewRuntimeAvailability`. Detection can report unavailable. |

Treat compiler diagnostics as evidence for supported checks, downstream edges as potential impact, and unsupported languages or unavailable runtimes as unknown. Render the static preview with a blank iframe sandbox, no referrer and no added execution permissions. The core API contains no Vite execution route.

## Collaboration

| Method and path | Access | Input and output |
| --- | --- | --- |
| `GET P/collaboration/people` | Reader | Scoped presence records |
| `PUT P/collaboration/presence` | Reader | `{client,state?,path?}` → `204`. Actor is derived on the server. |
| `POST S/collaboration/document` | Contributor | `{path}` → opens a `SharedDocument` from the committed file |
| `GET S/collaboration/document?path=&known=&vector=` | Reader | `SharedDocument`, using version and optional base64 Yjs state vector |
| `PUT S/collaboration/document` | Contributor | `{path,known,client,update?,cursor?,vector?}` → current `SharedDocument`. Yjs binary updates and cursor relatives are base64. |
| `POST S/collaboration/document/publish` | Contributor | `{path,version}` → committed revision. Stale draft versions or external file changes are rejected. |

A shared draft is scoped to project, state and path. Poll or fetch updates after workspace invalidation and recover the authoritative document on a version conflict. Offline updates need vector-based reconciliation. A synchronized Yjs draft remains distinct from the committed Git revision.

## Integration, checks and Pip

`I` means `P/integrations/:report`.

| Method and path | Access | Input and output |
| --- | --- | --- |
| `GET P/integrations`, `GET I` | Reader | `Integration[]` or a selected `Integration` |
| `POST P/integrations` | Contributor | `{states,selected?}` → `Integration`. Ordered, distinct state IDs. Optional selected map from state IDs to paths. |
| `POST I/notes` | Contributor | `{text}` → updated report with an attributed note |
| `GET I/diff?path=` | Reader | `{diff}` for a file in the frozen candidate |
| `POST I/resolve` | Contributor | `{edits}` → a new replay result. Each edit is `{path,content}` or `{path,use:"candidate" or "incoming" or "delete"}`. |
| `GET I/application-preview`, `GET I/application-preview/runtime` | Reader | Same query and output as state preview, applied to this report. |
| `GET S/checks`, `GET I/checks` | Reader | `CandidateCheckStatus` for the state revision or pinned candidate |
| `POST S/checks`, `POST I/checks` | Contributor | State takes `{revision}`. Candidate takes no body. Returns the queued `CandidateCheck`. |
| `DELETE S/checks`, `DELETE I/checks` | Contributor | State takes `{revision}`. Candidate takes no body. Requests cancellation. |
| `POST I/review` | Maintainer | `{candidate,decision:"looks_good" or "needs_changes"}` → `Integration` with advisory review |
| `POST I/approve` | Maintainer | `{candidate}` → approved `Integration`. Reads current grants, revisions and required check result. |
| `GET P/approvals?limit=&offset=` | Reader | Recent approved integrations |
| `GET P/pip` | Reader | `PipSnapshot` with evidence, tasks, milestones, history and member references |
| `PUT P/pip/findings/:finding` | Reader | `{disposition:"acknowledged" or "dismissed"}` → personal disposition. Blockers can be acknowledged. |
| `POST P/pip/tasks`, `PUT P/pip/tasks/:task` | Contributor | `{title,target,state?,assignee?,status?,milestone?,dependsOn?,criteria?,decision?,pullRequest?}` → `PipTask`. Update also needs `updatedAt`. |
| `POST P/pip/milestones`, `POST P/pip/milestones/:milestone/complete` | Contributor | Create takes `{title}`. Completion requires eligible task status. Both return the milestone. |

Required checks must pass for the exact revision and configured profile. No runner or a missing result is unavailable. Use activity or SSE to invalidate status, then refetch. Approval advances stable only after the backend checks the frozen inputs.

## Proposed integrations

There is no public AI-provider configuration endpoint, subscriptions endpoint, Supabase database gateway, or remote runtime serving endpoint. The internal proposal policy has no ability to invoke tools or change a project. Agree the deployment and client contracts separately before wiring these features.
