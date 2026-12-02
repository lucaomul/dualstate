# Architecture

The npm workspaces contain a Fastify modular monolith, a React/Vite client and shared TypeScript contracts. The client uses TanStack Query for fetching, React state for view preferences, and lazy chunks for Monaco and XYFlow. Project and integration status refresh every five seconds and immediately after local mutations. SQLite in WAL mode stores project, state and integration metadata. This keeps local setup dependency-free beyond Node and Git. One application process owns each data directory.

## Git and state

Each project owns a bare Git repository. Files are committed to a managed, local stable branch on project creation. Each state has a Git branch, a linked worktree, an owner label and a permanent base SHA. State file lists and reads come from committed tree objects. Drafts are stored in browser IndexedDB, keyed by project, state and path. Analysis leaves Git untouched. A blocked or full browser store falls back to in-memory drafts with a visible error. The save endpoint accepts an expected state head and serializes project mutations. Each successful save, rename or delete commits to the target state. Rename and delete previews apply an overlay to the analysis snapshot before any filesystem mutation. A comparison uses Git merge-base and a real tree delta.

An integration preview merges the selected state SHAs into a detached temporary worktree based on stable. A conflicted merge records Git's conflicted paths. A clean merge runs the impact engine and preserves the preview's commit under a dedicated Git ref. The worktree is removed in either case. SQLite persists the report and alignment notes. Approval rechecks the candidate SHA, stable SHA and selected state heads. It rejects new supported compiler diagnostics and uses Git compare-and-swap to advance stable. If the ref advanced before the approval record was written, a retry can finish persisting that approval.

## Analysis

`Workspace.report` loads bounded baseline and candidate snapshots and obtains changed paths from Git. It caches up to 300 immutable blobs by object ID. A worker runs the language adapter and TypeScript compiler against in-memory sources. The adapter extracts top-level declarations, static ES imports and explicit exports. The report traverses reverse edges from both snapshots, so it can still find consumers of deleted modules. The compiler compares supported candidate diagnostics with the baseline. Its host supplies source files from the snapshots and cannot read project dependencies or load plugins.

The API returns shared JSON report types to the impact page, Code Studio and Integration Sandbox. The graph displays changed files and downstream modules, grouped by hop count. The workspace can run two analyses concurrently and rejects excess requests. Each compiler worker has a heap cap and a 12-second timeout. Reports for integrations persist across restarts. On-demand analysis requests run synchronously from the client's perspective and have no durable job queue.

## Boundaries for future work

Keep Git/ref operations in `workspace.ts`, tool invocation and path rules in `git.ts`, and compiler logic in `impact.ts`. Preserve the snapshot-only interface when adding a language adapter. Separate any eventual build and test execution behind a runner interface and isolation boundary. SQLite can be replaced when a multi-user deployment has a concrete need for a server database and shared job coordination.
