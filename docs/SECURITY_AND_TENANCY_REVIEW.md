# Security and tenancy

The continuation from `139f504` adds team-owned projects, GitHub device authorization, private Builder conversations, scoped BYOK, reviewed proposals and constrained candidates. [Current setup, access rules and API changes](TEAM_WORKSPACES.md)


This branch preserves the preflight identity model and project access. Added authenticated reads recheck authorization before returning evidence gathered from Git or the provider. Provider status uses the configured installation and repository-scoped read permission. It rejects changed head SHAs or changed refs and does not initiate publication. Passport exports omit runner leases, credentials and conflict blob bodies. The evidence still contains private source paths, diagnostics and reviewer names, so keep downloads within the project trust boundary.

The approval check snapshot is persisted before stable is updated. A recovery still requires matching approval intent. Unavailable checks remain distinguishable from any recorded result. Repository discovery inspects bounded root manifest text and does not execute project code or return its dependency versions.

The isolated smoke uses a purpose-built fixture and the existing gVisor check profile. The profile's existence does not establish safety for a public preview service. Keep separate operational credentials, tenant-scoped runner routing and a separate preview origin as deployment work. The current single-installation and SQLite workspaces constrain tenant onboarding. [Existing controls](BACKEND_SECURITY_REVIEW.md)

Direct conversation contents and inbox entries are restricted to two named participants with current project access. Workbench tests cover unauthorized reads, revoked recipients and a failed catalog write after a Git pin. Retained renders accept only server-produced sanitized output and enforce per-project bounds, expiry, and maintainer deletion. The package lock pins the patched DOMPurify dependency used by Monaco. [Storage and access controls](REVIEW_WORKBENCH.md)

Organization discussions require an active organization membership. Team discussions require the specific team assignment on every read and append. Organization administrators have no implicit team channel access. Messages record the authenticated actor and server time. Duplicate retries cannot create another reply or overwrite a prior message, and expired thread identifiers cannot be reused.

Multi-file Builder output is untrusted. Strict schemas, a user-authorized set of source and destination paths, and an active project grant constrain its effects. The application rejects collisions and stale state revisions, stages all changes before moving the state ref, and never passes model-supplied commands to a shell.

Billing webhooks validate raw bytes, timestamp and test/live mode, then reconcile the server-created customer against Stripe. Only an exact configured Price can grant an allowance, and only the active organization owner can create checkout or portal sessions. Vercel status endpoints check current project access after provider I/O and discard evidence outside the pinned team, provider project and Git revision. GitHub revocation events block the affected linked repository until a fresh repository-scoped read verifies recovery.

Hosted provider behavior, tenant-level capacity, long-running worker saturation and multi-instance isolation still require staging or independent security verification.
