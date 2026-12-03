# Feature implementation matrix

| Product area | Status | Evidence or open requirement |
| --- | --- | --- |
| Project access, JWT and invites | Implemented and tested | Signed CPU-local JWT fixtures, explicit project grants, Yjs expiry and membership-revocation tests |
| Hosted account entry | Implemented but requiring live validation | Email, password, recovery, PKCE, persisted sessions, logout and configured Google/GitHub controls. Signed fixture browser flow tested. Staging email and external provider callbacks pending. |
| Personal profile, export and local account closure | Implemented and tested | Versioned handles, personal JSON, durable erasure, session revocation and two-party organization handoff. Upstream identity deletion and backup expiry require operator integration. [Account controls](ACCOUNT_CONTROLS.md) |
| Organizations, teams and tenant onboarding | Implemented and tested | Persistent ownership, delegated organization admins, invitations, team grants, revocation and signed-user restart test. Seat billing remains open. |
| GitHub import, fetch, preview ref, PR publication and status | Implemented but requiring live validation | Browser/API fixtures, real local Git transfers, exact PR identity checks and revision-bound GitHub check runs and review history. Live installation and provider policy still need staging. |
| Technical repository discovery | Implemented and tested | Immutable Git path evidence and manifest signals. Contributors confirm feature names and claim work in independent states. Coordinator and Pip reflect the same work and claim revisions. [Feature ownership](FEATURE_OWNERSHIP.md) |
| Worktrees, diffs, history and rebase | Implemented and tested | Existing Vitest and browser scenarios use real Git |
| Collaboration and team presence | Partially implemented | Existing Yjs, reconnect, presence and project activity are tested. The Team gallery, revision-linked discussions and member mentions are available. Two named project members can exchange private revision-linked messages. Organization-wide and team-restricted channels support paginated threads, mentions, idempotent replies and removal during an active session. |
| State and candidate static application previews | Implemented and tested | Sanitized HTML/CSS and bounded raster images from exact revisions |
| React/Vite runtime, HMR and visual source mapping | Partially implemented | Offline gVisor browser and SSR profiles run real React/Vite. Chromium tests cover interactive input, a managed entry hot update, combined candidate startup and JSX source inspection. Additional dependencies, framework profiles and operating-scale validation remain open. |
| State Radar, Future State and review | Partially implemented | Real isolated Git merges, static analysis, dependency findings, conflict resolution, checks and approval. Cross-project dashboards and candidate-scoped file preservation requirements are enforced. Organization-wide intent policies remain open. |
| Integration Passport API and export | Implemented and tested | JSON evidence, approval-time check snapshot, private download and reference client |
| Pip Core and Coordinator | Implemented and tested | Existing deterministic rules, project assignments, navigation, quiet and motion settings |
| Persistent Pip | Implemented and tested | Scoped notebooks, audited edits, revision-linked event journal, per-user briefing and quiet hours, scheduled static analysis, and a supervised Pip-to-diff browser workflow. See [Persistent Pip](PIP_PERSISTENT_COMPANION.md). |
| Pip Agent, AI chat, providers and skills | Partially implemented | Personal encrypted credentials, four provider dialects, SSE, scoped file and impact reads, cancellation and user-reviewed proposals. Live provider sign-off and richer skills remain open. |
| Code Time Machine and render retention | Implemented and tested | Reachable historical checkpoints, static comparisons, retained sanitized React output, expiry and maintainer deletion. Full historical runtime replay is unsupported. |
| Compatibility Forecast | Implemented and tested | Revision-keyed, ordered combinations of two to four states, cached reports, conflict detection and quota. [Workflows and API](REVIEW_WORKBENCH.md) |
| Builder usage limits | Implemented and tested | Per-user UTC budgets, actual byte counts, cancellation/failure accounting and restart persistence. |
| Vercel integration, billing and production multi-tenancy | Designed but not implemented | No payment or production deployment was performed. |
