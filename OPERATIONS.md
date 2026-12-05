# Private deployment operations

## Backup and restore

Run backups while the DualState API is stopped. The same SQLite maintenance lock protects API startup and source backup, so a backup rejects a live workspace and the API rejects a concurrent backup. Upgrade running deployments to this release before relying on the lock. The data directory contains the Git repositories, membership records, approval history, and job state. Keep backups private and encrypted at rest.

Set an absolute data directory. Create a backup outside it, verify the manifest, then restore to a fresh directory for a drill:

```sh
npm run backup -- create /srv/dualstate/data /srv/backups/dualstate-2026-12-02
npm run backup -- verify /srv/backups/dualstate-2026-12-02
npm run backup -- restore /srv/backups/dualstate-2026-12-02 /srv/dualstate/restore-drill
```

The packaged service image also includes `node /app/api/backup-cli.js` with the same arguments. For Compose, stop the API and run the CLI with the workspace volume and a private writable backup mount. The restore destination must be a new directory. Plan enough capacity for the full data directory. The inventory includes SHA-256, modes, and sizes for regular files. A manifest verifies copy integrity. Use trusted storage with independent access controls to protect the backup and its manifest from tampering.

Restore verifies the archive directory before copying, repairs Git worktree links at the new absolute location, checks SQLite databases and Git refs, and leaves the source intact. Checks leased before the backup are retired on restore and can be requested again. Start the restored instance with the new `DUALSTATE_DATA`, the administrator token and any runner settings. Browser-local drafts are stored on the device. Proxy settings, tokens, runner images and package caches should be maintained separately. Spot-check a state file, a candidate patch, and recent approvals before moving traffic.

## Membership and approval history

Set a strong `DUALSTATE_TOKEN` and use HTTPS for network access. The administrator can enroll named members in **Settings → Project members**, assign reader, contributor, or maintainer access per project, revoke a grant, and replace a member's credential. DualState shows each generated token once. Share tokens securely. Members enter them in **Settings → Workspace access**. Each token authenticates a named account, rather than a state ownership label.

Readers can inspect granted projects. Contributors can propose and edit changes, create integration previews, and request checks. Maintainers can also approve integration. Only the administrator can create projects, import repositories, and manage members. Project access is checked on the API as well as exposed in the UI. Members receive live invalidations for granted projects. The server rechecks the grant and token before publishing an event to a member. Approval records show the authenticated actor, commit and time. Older approvals created before this migration have no actor information.

## Monitoring and request limits

**Settings → Workspace operations** shows catalog counts, free disk space, pending checks, last runner activity, and server errors since startup. An administrator can also poll `GET /api/operations`. Public `GET /api/health` is a liveness probe. Public `GET /api/ready` returns 200 with `ready` or 503 with `not_ready`. It checks local storage, the workspace database and the shutdown state. Set `DUALSTATE_READINESS_MIN_FREE_BYTES` to enforce the deployment's minimum free disk threshold. The optional `DUALSTATE_READINESS_RUNNER_MAX_AGE_MS` threshold requires recent check-runner contact and a configured runner. Enable it when your deployment deliberately gates API traffic on check availability. Use admin-only `GET /api/operations/readiness` for reasons and observed disk space. These probes are inputs to your monitoring, not a substitute for staging failover and restore tests.

The API limits requests to 600 per source IP per minute by default and sends `Retry-After` on 429. Set `DUALSTATE_REQUESTS_PER_MINUTE` to fit the deployment. The API uses the socket peer IP by default, so traffic behind one proxy shares that budget. Use trusted ingress controls for per-client and per-tenant limits. Set a filesystem quota on the data volume if capacity must be enforced.

These controls cover a trusted workspace. Public or multi-tenant deployment still requires identity lifecycle management, tamper-resistant retention, rate limits and data quotas, monitoring, and an independent infrastructure review.

## V2 collaboration and previews

Collaboration runs inside the existing API. Keep the whole data directory in the same backup boundary. V2 stores shared drafts in `collaboration.sqlite` and the bounded activity feed in `timeline.sqlite`. Invitation records live in `access.sqlite`. Browser outboxes reside in each profile and are not part of a server backup. Active presence is recreated by clients after restart.

Treat project invitations as private credentials. An owner creates them under Settings, and a collaborator redeems them through Home. Revoke a pending code if it is shared with the wrong person. Remove the project grant or rotate the issued member credential to revoke access after redemption.

Static HTML previews require no runtime service. In Code Studio, the Tests view can use the same configured runner as Integration. Candidate approval continues to consult the exact candidate's validation record.

## Multiple serving instances and one workspace writer

An API process with `DUALSTATE_WORKSPACE_WRITER` set to a fixed HTTP(S) origin runs as a stateless edge. Set `DUALSTATE_HOST` and `DUALSTATE_PORT` to configure the listener. Route all edges to the same trusted writer. Use TLS outside loopback and restrict direct writer access to trusted networks. Run the filesystem and SQLite workspace at the writer only. Edges stream requests, browser events and downloads while the writer performs authorization, Git mutations, lease reconciliation and durable state storage. The existing workspace lock still rejects a second writer.

On a writer outage edges return 502. Reconnect after the writer restarts on the same local volume. Runners retain the existing bounded lease timeout and retry count. Their last heartbeat is stored across API restarts. This topology does not provide active-active Git writers, external durable event replay or automatic cross-host failover.

## Workspace event replay

The single writer stores scoped invalidations in `events.sqlite`. Both serving edges forward `Last-Event-ID` to the writer. Replay rechecks current authorization and returns only invalidations that the subscriber can still read. These events refresh snapshots and never replay Git mutations. The queue retains up to 10,000 events for seven days and admits at most 24 subscribers per process. A cursor outside the replay window of 512 events triggers a snapshot reset. The operations endpoint reports retained events and subscribers.

Compose restarts the writer on process failure. The SQLite write lock stays held for the life of a writer and the OS releases it on exit. This requires a volume with reliable SQLite locking. Moving the writer to another host still requires storage fencing, routing coordination, and a deployment recovery drill.

## Writer epoch activation on a fenced volume

For writer relocation, first have the infrastructure operator hard-fence the old host from the data volume. Confirm the storage control plane has revoked access. Attach the volume exclusively to the replacement host. DualState's local SQLite lock cannot prove this across a partition. An epoch activation does not replace that storage fence.

With DualState stopped on the attached volume, activate the next epoch:

```sh
npm run writer -- activate /srv/dualstate/data 0 1
```

Use zero only on a volume that has never been activated. Subsequent activations require the recorded epoch and a higher epoch. Start the writer with `DUALSTATE_WRITER_EPOCH` set to the activated value. Reusing an old deployment configuration or omitting the epoch cannot start a writer on an activated volume. The local exclusive lock remains held throughout the writer's lifetime and also blocks backup and activation while the API owns the volume. Active epoch is visible in the administrator operations endpoint. A packaged image can use `node /app/api/writer-cli.js` with the same arguments.

Restore of a fenced backup preserves the recorded epoch but disarms the restored writer. Activate the restore at an epoch higher than both the backup's recorded epoch and the last deployment's epoch before routing traffic. The operator must obtain the last deployment epoch from outside the backup. A legacy unfenced backup can still start in legacy mode and should be activated before joining a fenced deployment.

For cross-host operation, supply `DUALSTATE_WRITER_CREDENTIAL` to the activation command and only to the replacement writer. Generate a fresh random 32-byte value encoded as lowercase hex in the deployment secret store. The volume records a digest and a time-stamped promotion receipt. After credential binding, subsequent promotions require an unused credential. Keep prior deployments away from new credentials and hard-fence their storage and routing before promotion. Before routing staging traffic, exercise replacement after forced termination, reject the old epoch and credential, and compare the last committed revision and event cursor from both edges.

Event IDs are numeric within an event ledger. The API also returns `X-Dualstate-Event-Lineage`, which the reference client sends with its saved cursor on reconnect. A same-volume restart preserves this value. A restore issues a new lineage, so a client with an old or legacy cursor reloads its snapshot even when the sequence numbers overlap. Stream replay uses the current authenticated project grants.

A writer boot publishes a recovery checkpoint. Reconnecting clients refresh their authorized views even when the prior writer stopped after committing a change and before recording its invalidation. The ledger retains at most 10,000 sequence positions and sweeps entries older than seven days. The runner's result receipt and retained invalidation ID let a result retry recover delivery without a duplicate retained event. Clients reconnect or refresh when lag exceeds replay capacity.

Run `npm run build -w @dualstate/api` followed by `node scripts/smoke-writer-recovery.mjs` to exercise local process replacement. The drill kills a fixture writer with a committed revision, observes an outage at the same serving edge, activates a higher epoch, and verifies that the old epoch and a stale edit cannot return. Run the backup API tests to verify that a relocated restore preserves the exact candidate and rejects an old runner lease and revoked project member.

Before exposing a restored backup, reconcile memberships and rotate credentials whose revocation may postdate the snapshot. A passing copy-integrity check cannot establish that the restored authorization data is newer than the incident.

Restore stages the copy under a private sibling directory on the destination filesystem. The destination appears only after integrity checks, worktree relocation, lease retirement, heartbeat reset and writer disarm. Restore commands sharing a parent directory serialize. A forced process termination can leave a private `.dualstate-restore-*` staging directory. Confirm all restore commands have stopped before removing abandoned staging data. Keep the parent directory under operator control.

Scrape `GET /api/operations` with an administrator credential over the private management route. `writer` reports epoch mode and credential binding. `workspaceEvents` reports subscriber count, replay lag in sequence positions, resets, suppressed duplicates and delivery failures. `runnerQueue` reports oldest queued age, expired leases, retained retry counts, infrastructure errors and archive concurrency. `liveSandbox` reports active sessions, capacity denials, broker connection failures and cleanup failures. Stream and live-sandbox counters reset on writer restart. Public `/api/health` and `/api/ready` return only status.

### Inspect and reclaim orphaned candidate refs

On the offline data root, run `node apps/api/dist/candidate-cli.js inspect <data-root> <project-id>`. Each page covers up to 100 integration refs in refname order. Pass the returned `next` UUID as the fourth argument to continue (pagination uses Git's `for-each-ref --start-after`). A mismatch between an existing report ID and its pinned SHA requires investigation. The scan preserves refs for existing reports, stable, and commits referenced by other candidate reports.

Use `prune` in place of `inspect` to remove catalogless candidate refs with the same checks and an exact old-OID comparison. Each call obtains the workspace maintenance lock. A stopped pass can resume from the beginning. This command handles interrupted candidate creation. It leaves object packing and the retention policy for recorded, superseded candidates to separate maintenance.

To expire a recorded candidate whose stable base or input head has advanced, or whose input was archived, stop the API and run
`node apps/api/dist/candidate-cli.js expire <data-root> <project-id> <report-id> <expected-commit> <created-before-UTC>`.
Supply the exclusive creation-time cutoff as an ISO timestamp. The operator chooses
the cutoff. Candidates with fully current inputs and base, stable or approved revisions, approval
intents, publications, notes, reviews, matching references in other reports or
active checks/Pip jobs are protected. A legacy report without a verifiable creation
time requires manual inspection.

The command records the original revision and expiration time before deleting the
exact pin. Rerun the same command after interruption. The inspector labels a
remaining pin with a matching receipt `pending_expiration`. Git object reclamation
remains subject to normal Git reachability and garbage collection. Authorized
readers can use `review-queue?view=expired` to find retained reports. Their
Passports retain historical analysis and merge revision. Candidate preview returns
410, while frozen input previews remain available within their existing retention.

Backup creation and staged restore check each cataloged candidate against its direct
Git commit ref in pages of 64. An interrupted expiration may have either the exact old
pin or a completed deletion. A mismatched live candidate blocks backup or restore
even when all referenced Git objects are individually valid and file digests match.

### Candidate creation under storage pressure

Each project can retain up to 1,024 candidate refs by default. The project Git
object store has a default candidate admission threshold of 1 GiB. Operators can
override these limits with `DUALSTATE_CANDIDATE_PIN_LIMIT` (1–100,000) and
`DUALSTATE_CANDIDATE_OBJECT_KIB` (positive integer KiB). These are local storage
controls, independent of subscription entitlements.

Creating an integration or uncached forecast checks capacity under the project
writer lock before merge work and before pinning the resulting commit. All
integration refs count, including orphan pins. Git's loose object, pack and
garbage sizes count toward the byte threshold, including objects shared with
states and stable. HTTP 507 identifies the exhausted resource. Existing reports,
approvals and evidence remain readable. Expiring an eligible candidate releases
a ref slot. Physical space is reclaimed through normal Git maintenance when
objects are unreachable. A merge that crosses the threshold can leave unpinned
objects for that maintenance.

A current project maintainer can inspect `GET /api/projects/:project/integrations/capacity`.
It returns the configured limits, the bounded ref count, loose/packed/garbage sizes in
KiB and a point-in-time `canAdmit` value. A truncated ref count means the project
already has more refs than the configured maximum. Candidate creation always measures again.
