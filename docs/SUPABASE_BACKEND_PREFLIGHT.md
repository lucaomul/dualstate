# Supabase backend preflight

The baseline is `feat/project-pip` at `482fd392a7c99815f62b1fec65504342553be4ab`. The maintained preflight branch is `feat/supabase-backend-preflight`.

## Baseline capability audit

| Capability | Status at baseline | Evidence and remaining work |
| --- | --- | --- |
| Local authentication, scoped invitations, project roles | Implemented and verified | `access.ts`, API and browser enrollment, rotation and role tests. Workspace administration uses a trusted local token. |
| Supabase sessions, Postgres and entitlements | Missing | Current milestone adds JWT identity. Postgres, subscriptions and tenant provisioning remain separate. |
| Git worktrees, state comparison, protected integration | Implemented and verified | `workspace.ts`, `git.ts`, API and Chromium coverage for exact revisions, conflict replay, rebase and approval. |
| Public import and GitHub App flows | Implemented but incompletely verified | Controlled Git repositories and GitHub provider fixtures cover private import, revocation, fetch, publication and webhook validation. Live App credentials remain an external dependency. |
| JS and TS impact | Partially implemented | `impact.ts` and `module-resolution.ts` cover supported compiler errors and downstream evidence. Unsupported languages, external package resolution and runtime breakage remain outside coverage. |
| Collaboration and activity | Implemented and verified locally | `collaboration.ts` persists scoped Yjs drafts and tracks expiring presence. Local two-browser reconnect and commit tests pass. Multi-node transport and fleet load remain unverified. |
| Static and active previews | Partially implemented | `application-preview.ts` renders committed HTML and locally bounded resources. `preview-runtime.ts` detects Vite. Active serving is blocked by isolated runtime infrastructure. |
| Isolated state and candidate checks | Implemented and verified locally | `checks.ts`, worker, and gVisor fixture cover lease, outcome and approval gates. Production hosting and per-test reporting are open. |
| Pip | Implemented and verified | `pip-rules.ts` and `pip-store.ts` use Git, compiler, checks and scoped coordination data. Current milestone leaves this behavior intact. |
| AI provider execution and BYOK | Missing | Internal bounded proposal policy added in this milestone. Live providers and credential storage remain open. |
| Shay’s frontend | External dependency | No UI source or confirmed frontend API shapes were available in this repository. |

The baseline passed lint, strict TypeScript, the production build, 44 Vitest tests and 25 Chromium tests. See [the execution report](TEST_EXECUTION_REPORT.md) for final evidence.

## Enable Supabase on a disposable preflight instance

1. Configure a non-production Supabase project with an asymmetric ES256 or RS256 signing key. Use verified user access tokens and configure the exact issuer from the project. Set `DUALSTATE_AUTH_MODE=supabase`, `DUALSTATE_SUPABASE_ISSUER=https://<project-ref>.supabase.co/auth/v1`, and `DUALSTATE_SUPABASE_ADMINS` to the verified administrator user UUIDs, comma-separated. The audience defaults to `authenticated`. Leave `DUALSTATE_TOKEN` unset.
2. Start the API with a fresh `DUALSTATE_DATA` or an offline backup restored into a separate path. Use Compose or the documented local backend command. Put a TLS proxy in front for remote access. The API needs HTTPS egress to the configured issuer's JWKS endpoint. Deploy the web client and API behind the same origin.
3. Sign in through Supabase and call `GET /api/access/session` with the access token as a bearer credential. A confirmed administrator sees `admin: true`. A regular signed-in user begins with an empty `roles` object until invited, provisioned, or linked.
4. An administrator creates a disposable project and issues a project invitation. Redeem it with the intended user's JWT. For existing SQLite workspaces, explicitly attach the previously verified Supabase subject to the existing member UUID. See the [API contract](FRONTEND_INTEGRATION_CONTRACT.md).

The verifier pins the issuer and public keys, validates the signature, audience, required expiration and UUID subject, and admits only the signed `authenticated` role for a non-anonymous session. There are no Supabase admin keys on the API. It supports JWKS rotation with a five-minute cache lifetime and a five-second unknown-key refresh cooldown. Allow provider key overlap during rotation. A configured JWT mode rejects local administrator and member credentials at the API boundary. Runner authorization and signed provider webhook ingress remain isolated.

## Persistence boundaries and recovery

The runtime remains a single workspace running a single API process per data directory. Project grants and identity mappings live in `access.sqlite`. The additive `external_identities` table uses a composite issuer/subject primary key, a unique member ID and a foreign key. Its startup DDL is repeatable and member provisioning and invitation consumption commit together. Existing user and project IDs remain stable. Supabase-linked users created in this mode receive no legacy bearer.

Supabase owns login and session issuance. The browser has no direct access to runtime data. Git worktrees, revisions, candidates, leases, drafts and Pip data remain tied to the local runtime and offline backup. This milestone creates no Postgres tables or exposed data APIs. A future Postgres migration must define a tenant key, row-level policies and cross-tenant policy tests before browser access. Keep runtime ownership and job coordination explicit. Subscriptions, billing and entitlement data require a separately agreed schema.

To roll back, stop the API, verify the offline backup, and restart the earlier build against the restored directory. If choosing to reuse the current directory with trusted local authentication, review the remaining legacy account grants and rotate legacy secrets as appropriate. Switching modes does not delete pre-existing local hashes. Use a separate copied directory for rehearsal and keep deployments on known releases.
