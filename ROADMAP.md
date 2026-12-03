# Roadmap

| Area | V2 milestone | Remaining |
|---|---|---|
| Product and identity | Executive Monochrome Dark and Light, approved wordmark, simpler navigation, responsive project workflow, keyboard quick switch and editor layout controls | Validate with users and assistive technology on desktop and phones. |
| Projects and imports | Local creation, HTML and TS starters, ZIP, directory and file uploads, bounded public Git snapshots, installation-scoped private GitHub imports | Multiple installations, user OAuth, authenticated GitLab, large project ingestion. |
| GitHub | Repository and branch picker, manual fetch and revision comparison, secure webhook notices, opt-in PR publication of approved candidates | Validate with live App credentials, richer upstream history, PR review/check refresh, bidirectional state synchronization. |
| Collaboration | Expiring single-use invites, scoped roles, presence, persistent shared Yjs editing, reconnect recovery and revision-scoped Git commits | Account lifecycle and SSO, CRDT history compaction, multi-instance transport, richer assignment and review workflows. |
| Impact | Deterministic JS/TS reports, dependency graphs, debounced committed analysis, cross-state notices and revision comparison | Incremental compiler snapshots, package/config inheritance, richer call-site and contract analysis, real-repository scale measurements. |
| Preview | Static HTML/CSS and bounded local raster images for committed states and integration candidates, comparison, split view, viewport controls and Vite preflight | Isolated active Vite and server runtime, a dedicated preview origin, worker lifecycle/logs and hot reload. |
| Testing and integration | Isolated checks for states and candidates, revision-bound stage outcomes, real conflict resolution, draft-based file restoration, attributed advisory review and stale-safe approval | Additional check profiles, structured per-test evidence, independent attestation and tamper-resistant retention. |
| Pip | Deterministic findings backed by Git, impact and check evidence, project command panel and Coordinator | Supply approved transparent poses, extend exact-revision provider evidence, and validate coordination with a team. |
| Operations | Scoped authentication, audit-like activity, bounded services, container deployment, health metrics and offline backup/restore | Hosted pilot, quotas, monitoring, recovery drills and PostgreSQL if multi-instance operation calls for it. |
| Optional extensions | Deterministic product works without AI | Additional language adapters and credential-scoped optional AI extensions. |

The next release gate is an end-to-end pilot with two developers, a real GitHub App installation, a dedicated runner host, a separate preview serving boundary, and a browser-accessible private deployment. See [HANDOFF.md](HANDOFF.md) for the setup and current test evidence.
