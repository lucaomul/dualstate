# Existing component audit

The remote exposed five branch heads. The latest verified commit, `a67fde27279a10ee42c4728a3a8c42842b455955`, incorporates all five lines of work. The separately developed frontend was not available on this remote. No default branch was used as an integration baseline.

| Published branch | Head at audit | Contribution |
| --- | --- | --- |
| `feat/dualstate-foundation` | `9420a85` | Git-backed workspaces, deterministic impact, guarded integration, runner |
| `feat/dualstate-v2` | `f32a324` | Collaboration, review navigation, sources and responsive reference UI |
| `feat/dualstate-github-runtime` | `70a6e5c` | GitHub App import, fetch and PR publication, preview layout |
| `feat/project-pip` | `482fd39` | Pip Core, Coordinator, approved mascot assets and transparent wordmark |
| `feat/supabase-backend-preflight` | `a67fde2` | Supabase JWT verification, SQLite identity grants and revocation tests |

PRs [#1](https://github.com/lucaomul/dualstate/pull/1), [#2](https://github.com/lucaomul/dualstate/pull/2) and [#3](https://github.com/lucaomul/dualstate/pull/3) were open and reported clean merge status. The preflight commit's [GitHub Actions run](https://github.com/lucaomul/dualstate/actions/runs/47129210963) succeeded.

A clean local baseline passed lint, type-checking, production builds, 53 Vitest cases and 26 Chromium cases. The React design uses Executive Monochrome themes and the existing transparent logo. The reference frontend does not contain a complete Supabase sign-in UI. This branch preserves the JWT backend, project scoping, Git worktrees, Yjs documents, check runner, static preview, Pip rules and the current design.

Known gaps at audit included general app runtime hosting, multi-installation tenant ownership, direct messaging, real BYOK providers and account lifecycle. [Status matrix](FEATURE_IMPLEMENTATION_MATRIX.md)
