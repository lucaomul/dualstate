# Integration handoff for Shay

Use `feat/supabase-backend-preflight` as the backend reference. Keep your frontend branch as the integration base. Compare the backend branch against `feat/project-pip` to isolate the preflight changes. The implementation uses the existing HTTP and collaboration endpoints, with additive authentication and identity-link routes.

```bash
git fetch https://github.com/lucaomul/dualstate.git feat/supabase-backend-preflight
git log --oneline 482fd392a7c99815f62b1fec65504342553be4ab..FETCH_HEAD
```

1. Provision a Supabase staging project using an ES256 or RS256 signing key. Configure the API with `DUALSTATE_AUTH_MODE=supabase`, the canonical HTTPS Auth issuer, the expected audience and the administrator subject allowlist. Keep `DUALSTATE_TOKEN` unset for this deployment. [Preflight setup](SUPABASE_BACKEND_PREFLIGHT.md)
2. Route your frontend's `/api` calls through a same-origin HTTPS gateway. Attach the current Supabase access token in the bearer header. Load `GET /api/access/session` and `GET /api/projects` after login and refresh. Reconnect authenticated SSE when rotating tokens. Treat the runtime role map as authoritative. [HTTP contract](FRONTEND_INTEGRATION_CONTRACT.md)
3. As the configured operator, invite two real staging users or link their verified UUIDs. Check that the signed-in user awaiting an invite sees an empty project list, a reader cannot mutate, and project data disappears immediately after revocation. Keep profiles and feature entitlements separate from code access. [Identity contract](FRONTEND_INTEGRATION_CONTRACT.md#identity-membership-and-events)
4. Wire state history and comparison, revision-aware saves, then shared editing. Reuse the Yjs binary protocol from the existing client and commit shared drafts explicitly. Exercise offline convergence with both accounts. [Source and collaboration contracts](FRONTEND_INTEGRATION_CONTRACT.md)
5. Wire Impact, Pip, checks and review against server findings. Preserve separate availability, running, failed, passed and stale states in the UI. With a configured isolated runner, run a failing candidate, then a passing candidate, and verify that only a maintainer can approve the current candidate. [Test evidence](TEST_EXECUTION_REPORT.md)
6. Validate installed GitHub access and the PR workflow on a controlled repository using explicit write scope where needed. Keep preview limited to verified runtime capabilities. [Security and deployment review](BACKEND_SECURITY_REVIEW.md)

Shay's source code, deployed Supabase and GitHub credentials, Postgres/RLS, subscriptions, provider credential storage and live Vite preview were outside the verified integration. The internal proposal policy is a future backend extension and has no frontend route.
