# Backend security review

This review covers the designated preflight branch with local Git repositories, controlled signing keys and the existing runtime safeguards. See the [execution report](TEST_EXECUTION_REPORT.md) for what was exercised.

| Area | Finding and control |
| --- | --- |
| Authentication | Supabase deployments use a configured HTTPS issuer and pinned JWKS endpoint with asymmetric signatures and signed issuer, audience, role, subject and expiration. JWKS redirect responses are rejected. Provider failures produce a bounded, sanitized service error. Local admin credentials are rejected at startup in this mode. |
| Project authorization | External identity links are scoped by issuer and subject. Project grants remain authoritative in SQLite. Anonymous sessions and forged application roles confer no access. Signed test users with no grant cannot read project code, preview output or shared documents. |
| Revocation | Sensitive Git writes and integration approval recheck current rights before advancing refs. Event fanout checks current grants. Streams close at JWT expiry or when no project grants remain. Role and identity revocation remove related collaboration presence. |
| Integration replay | A second report describing the same candidate SHA cannot claim approval after stable has advanced. Recovery requires an existing approval intent bound to the candidate. A real Git test verifies competing maintainer approvals and stale inputs. |
| Logs and credentials | User JWTs stay in bearer headers. Runner tokens remain separate. Use a proxy configuration that excludes authorization headers and invitation bodies from request logs. No Supabase service-role key is needed. |
| Files, imports and Git | Existing path, ZIP and remote import guards remain in place. The regression suite exercises guarded source and import flows. A dedicated independent fuzzing and resource-exhaustion review remains open. |
| Preview and runner | Static preview requires project access and remains revision-pinned. Repository checks use the separate runner. Browser and API checks cover project scoping and runner availability. This review does not certify tenant isolation for a public preview deployment. |
| Future AI providers | The internal policy permits only revision-bound review or draft results. It has no execution tools, write credentials or mutation route. Tests cover unauthorized input, invalid provider output, bounded waiting and sanitized errors. |

A provider sign-out alone may leave a previously issued JWT usable until expiry. For immediate project cutoff, revoke the membership or detach the identity. Removing an operator from the deployment allowlist requires reconfiguring all running instances. Use a dedicated API origin behind a same-origin application gateway and keep the runtime data root and runner private. Configure short access-token lifetimes and verify key rotation and session behavior against the real Supabase project before onboarding teams.

Remaining deployment work includes credential rotation drills, gateway and log review, database backup and restore, load measurement, and audit of live GitHub and runner deployments. Local SQLite remains the permission source of truth. Any later Supabase Postgres migration will need its own tenant model, RLS policy tests and reconciliation plan.

## State and repository authorization during work

State creation, copies of clean rebase previews and states created from a GitHub tracking revision recheck the active grant after preparing the worktree and before registering it. Losing the grant rolls back provisional catalog and Git state. Rename and delete operations recheck before committing staged changes. The same check applies when returning their speculative analysis and an unchanged save.

A GitHub fetch first validates the remote tree in quarantine. Supported objects are copied without moving the tracked ref. The connection and project role are checked before the compare-and-swap updating that ref. Rejected updates leave the stable branch and previously recorded tracking revision intact. Unreferenced Git objects can remain until normal garbage collection.

The local tests exercise real Git worktrees and SQLite role removal at the authorization boundaries. These checks apply to the listed operations. Hosted revocation propagation, multi-host locking and external organization permissions still need staging verification.
