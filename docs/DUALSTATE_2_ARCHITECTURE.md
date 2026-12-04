# DualState 2 architecture

The continuation from `139f504` adds team-owned projects, GitHub device authorization, private Builder conversations, scoped BYOK, reviewed proposals and constrained candidates. [Current setup, access rules and API changes](TEAM_WORKSPACES.md)


The project uses React, Vite and Monaco in the reference client, Fastify on Node.js, shared TypeScript contracts, local SQLite stores and Git worktrees. A deterministic compiler worker analyzes JS/TS changes. Yjs supports shared editing before explicit Git commits. GitHub access uses a configured App installation. The existing worker claims exact candidate snapshots and runs checks inside a separate gVisor container.

The verified preflight revision contains the published foundation, V2, GitHub/runtime and Pip history. The integration branch builds on that revision. The three additive read contracts let Shay integrate independently.

- Repository Profile reads the current state at an expected SHA. It inspects Git tree metadata and a bounded root manifest for technical signals.
- Integration Passport joins immutable input and candidate SHAs, current heads, static evidence, available check status, persisted approval, and the publication record. The enclosing report persists the approval-time check snapshot alongside the intent before stable is advanced. Older records remain readable.
- GitHub publication status reads and verifies the recorded PR against its exact candidate, repositories and branch targets. Live status is kept separate from the local publication record.

Keep one API process per runtime data root. The current workspace lock coordinates that topology. A multi-tenant control plane, Postgres migrations, provider brokerage and preview workers need separate lifecycle and isolation decisions. [Security and tenancy](SECURITY_AND_TENANCY_REVIEW.md)

## Completion branch service boundaries

Builder proposals are stored with the private conversation. Only the explicit, authorized apply operation can stage the proposal in detached Git and advance the named state. Workspace SQLite records the proposed result before the Git advance. After interruption, reachability of that candidate commit reconciles the receipt. Stable approval stays a separate operation.

Organizations keep policy versions alongside membership. The approval service re-evaluates the current owner-defined file requirements and separate-maintainer policy against the actual candidate, then captures the results in the Passport. Pip schedules exact candidate checks through the existing durable runner queue. The scheduler records a separate dispatch receipt so a recovered job cannot queue a duplicate check.

The optional Stripe and Vercel adapters use fixed provider hosts and server-only credentials. Stripe billing controls an organization allowance for new interactive preview starts. Vercel supplies observed build evidence only. Both remain disabled without configuration. The workspace lock still enforces a single API writer to the Git runtime, even though individual background checks may execute independently.
