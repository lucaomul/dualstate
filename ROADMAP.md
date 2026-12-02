# Roadmap

| Phase | Working now | Remaining |
|---|---|---|
| A · Foundation | Typed monorepo, Fastify, React, two persistent themes, SQLite, Compose, role-scoped member tokens, request limiting, operations status, verified backup/restore and CI checks | SSO and account lifecycle, tenant quotas, external monitoring and PostgreSQL if operationally justified |
| B · Code workspace | Project creation, bounded GitHub snapshot import with commit provenance, UTF-8 ZIP and individual uploads, Monaco, staged replacements, draft diff, Git diff, local durable drafts, revision-checked saves, renames and deletions | Cross-device drafts, Git hosts beyond GitHub, and remote refresh |
| C · Parallel states | Up to 12 isolated worktrees, state creation and rename, reversible archives, Git history, comparisons, live update events, and detached rebase previews with conflict resolution and clean copies | Richer attribution for state edits and collaboration |
| D · Impact intelligence | JS/TS AST relationships, removed exports, transitive consumers, test-path discovery, selected compiler diagnostics, upstream/downstream graph, direct tsconfig aliases, batched Git reads, and durable, cancellable analysis jobs | Incremental compiler snapshots, config inheritance, external package resolution, richer export/member resolution, and finer-grained progress |
| E · Integration | Detached merge preview, Git conflicts with stored base/candidate/incoming text, alignment notes, guided stage selection and file removal, inline text resolution, merge ordering, per-file patches, isolated checks with an optional approval requirement, and attributed stale-safe approvals | More check profiles, independent test attestation and tamper-resistant audit retention |
| F · Product polish | Touch navigation, keyboard quick switch, reloadable routes, graph and patch inspection, lazy editor, and Chromium accessibility smoke coverage and synthetic profiling to 1,500 modules | Firefox/WebKit and manual assistive-technology validation, real-project load testing |
| G · Extensions | Safe source archive import and a language adapter interface | Remote Git sync, additional languages, optional credential-scoped AI adapters |

## Next milestone

Deploy a dedicated runner for the first real project profile, rehearse operations in the target environment, and verify Firefox, Safari and assistive technology flows. Follow [SECURITY.md](SECURITY.md) for the controls required before hosted collaboration or execution of repository code.
