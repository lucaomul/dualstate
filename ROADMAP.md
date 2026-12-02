# Roadmap

| Phase | Working now | Remaining |
|---|---|---|
| A · Foundation | Typed monorepo, Fastify, React, two persistent themes, SQLite, Compose and CI checks | Multi-user identities, roles and a PostgreSQL deployment if operationally justified |
| B · Code workspace | Project creation, UTF-8 ZIP and individual uploads, Monaco, staged replacements, draft diff, Git diff, local durable drafts, revision-checked saves, renames and deletions | Remote Git import and cross-device drafts |
| C · Parallel states | Up to 12 isolated worktrees, state creation and rename, ownership display, comparisons and five-second status refresh | Archive/rebase states, change history, event stream, live activity attribution |
| D · Impact intelligence | JS/TS AST relationships, removed exports, transitive consumers, test-path discovery, selected compiler diagnostics and graph | Incremental compiler snapshots, project aliases, richer export/member resolution, durable jobs and progress |
| E · Integration | Detached merge preview, Git conflicts, alignment notes, static report, stale-safe explicit approval | Candidate conflict resolution UI, partial change selection, isolated builds/tests, auditable individual approvals |
| F · Product polish | Responsive workspace, keyboard controls, lazy editor and graph, paginated file picker and Chromium flows | Cross-browser and assistive-technology validation, richer activity and conflict views, scale profiling |
| G · Extensions | Safe source archive import and a language adapter interface | Remote Git sync, additional languages, optional credential-scoped AI adapters |

## Next milestone

Continue Phase B with bounded, read-only remote Git import. Preserve commit provenance and validate repository size, host scope and source paths before creating state worktrees. Before adding hosted collaboration or executing repository commands, complete the isolation and authorization requirements in [SECURITY.md](SECURITY.md).
