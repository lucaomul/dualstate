# Roadmap

| Phase | Working now | Remaining |
|---|---|---|
| A · Foundation | Typed monorepo, Fastify, React, two persistent themes, SQLite, Compose and CI checks | Multi-user identities, roles and a PostgreSQL deployment if operationally justified |
| B · Code workspace | Project creation, bounded GitHub snapshot import with commit provenance, UTF-8 ZIP and individual uploads, Monaco, staged replacements, draft diff, Git diff, local durable drafts, revision-checked saves, renames and deletions | Cross-device drafts, Git hosts beyond GitHub, and remote refresh |
| C · Parallel states | Up to 12 isolated worktrees, state creation and rename, reversible archives, Git history, comparisons and live update events | Rebase states and authenticated activity attribution |
| D · Impact intelligence | JS/TS AST relationships, removed exports, transitive consumers, test-path discovery, selected compiler diagnostics, upstream/downstream graph, and durable, cancellable analysis jobs | Incremental compiler snapshots, project aliases, richer export/member resolution, and finer-grained progress |
| E · Integration | Detached merge preview, Git conflicts with stored base/candidate/incoming text, alignment notes, bounded inline text resolution, file selection, static report and stale-safe approval | Binary and delete/modify resolution, isolated builds/tests, and auditable individual approvals |
| F · Product polish | Responsive workspace, keyboard controls, lazy editor and graph, paginated file picker and Chromium flows | Cross-browser and assistive-technology validation, scale profiling and richer conflict resolution |
| G · Extensions | Safe source archive import and a language adapter interface | Remote Git sync, additional languages, optional credential-scoped AI adapters |

## Next milestone

Next, add a state rebase preview with conflict inspection and design a separate restricted runner for project checks. Extend conflict resolution beyond textual conflicts where both sides exist. Follow [SECURITY.md](SECURITY.md) for the controls required before hosted collaboration or execution of repository code.
