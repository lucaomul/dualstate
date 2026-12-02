# Roadmap

| Phase | Working now | Remaining |
|---|---|---|
| A · Foundation | Typed monorepo, Fastify, React, two persistent themes, SQLite, Compose and CI checks | Multi-user identities, roles and a PostgreSQL deployment if operationally justified |
| B · Code workspace | Project creation, bounded GitHub snapshot import with commit provenance, UTF-8 ZIP and individual uploads, Monaco, staged replacements, draft diff, Git diff, local durable drafts, revision-checked saves, renames and deletions | Cross-device drafts, Git hosts beyond GitHub, and remote refresh |
| C · Parallel states | Up to 12 isolated worktrees, state creation and rename, reversible archives, Git history, comparisons, live update events, and detached rebase previews with clean copies | Interactive rebase conflict resolution and authenticated activity attribution |
| D · Impact intelligence | JS/TS AST relationships, removed exports, transitive consumers, test-path discovery, selected compiler diagnostics, upstream/downstream graph, and durable, cancellable analysis jobs | Incremental compiler snapshots, project aliases, richer export/member resolution, and finer-grained progress |
| E · Integration | Detached merge preview, Git conflicts with stored base/candidate/incoming text, alignment notes, guided stage selection and file removal, inline text resolution, merge ordering, per-file patches, and stale-safe approval | Isolated builds/tests and auditable individual approvals |
| F · Product polish | Touch navigation, keyboard quick switch, reloadable routes, graph and patch inspection, lazy editor, and Chromium accessibility smoke coverage | Firefox/WebKit and manual assistive-technology validation, large-project profiling |
| G · Extensions | Safe source archive import and a language adapter interface | Remote Git sync, additional languages, optional credential-scoped AI adapters |

## Next milestone

Design a restricted runner for project checks, extend rebase conflict handling, and validate the frontend on Firefox, Safari and assistive technologies. Follow [SECURITY.md](SECURITY.md) for the controls required before hosted collaboration or execution of repository code.
