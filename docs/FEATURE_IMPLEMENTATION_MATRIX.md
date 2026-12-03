# Feature implementation matrix

| Product area | Status | Evidence or open requirement |
| --- | --- | --- |
| Project access, JWT and invites | Implemented and tested | Signed CPU-local JWT fixtures, explicit project grants, Yjs expiry and membership-revocation tests |
| Supabase email, social login and account lifecycle | Blocked by an external dependency | Deployed provider, account-management UI and staging credentials required |
| Organizations, teams and tenant onboarding | Designed but not implemented | Workspace-scoped project grants exist. Organizations, seats and role delegation need a tenant model. |
| GitHub import, fetch, preview ref, PR publication and status | Implemented but requiring live validation | Browser/API fixtures, real local Git transfers and exact PR identity checks. Live installation and provider policy still need staging. |
| Technical repository discovery | Implemented and tested | Immutable tree path evidence and selected package declarations. Business feature naming and assignment from findings remain open. |
| Worktrees, diffs, history and rebase | Implemented and tested | Existing Vitest and browser scenarios use real Git |
| Collaboration and team presence | Partially implemented | Existing Yjs, reconnect, presence and project activity are tested. Team preview gallery and messaging are open. |
| State and candidate static application previews | Implemented and tested | Sanitized HTML/CSS and bounded raster images from exact revisions |
| React/Vite runtime, HMR and visual source mapping | Blocked by an external dependency | Dedicated runtime and preview origin are required. Vite detection already reports worker unavailable. |
| State Radar, Future State and review | Partially implemented | Real isolated Git merges, static analysis, dependency findings, conflict resolution, checks and approval. Cross-project dashboards and formal intent policies remain open. |
| Integration Passport API and export | Implemented and tested | JSON evidence, approval-time check snapshot, private download and reference client |
| Pip Core and Coordinator | Implemented and tested | Existing deterministic rules, project assignments, navigation, quiet and motion settings |
| Pip Agent, AI chat, providers and skills | Partially implemented | Bounded internal proposal policy with a controlled adapter. No deployed provider, secret store, streaming or active tools. |
| Historical preview retention and Compatibility Forecast | Designed but not implemented | Git history and current candidate previews exist independently. |
| Vercel integration, billing and production multi-tenancy | Designed but not implemented | No payment or production deployment was performed. |
