# Remaining work and blockers

The requirement inventory tracks implementation, test evidence and remaining work across the full specification. [Specification traceability](SPECIFICATION_TRACEABILITY.md)

## Backend work that can proceed locally

| Area | Remaining work |
| --- | --- |
| Atomic Builder changes | Extend the bounded text contract with reviewed case-only and chained renames, analysis of a complete proposed tree before acceptance, and recovery tooling for a worktree left dirty by host interruption before Git advances. |
| Builder and BYOK | Expand trusted tools and model-specific capabilities without allowing repository content to grant permissions. Add wider authorized context and provider-specific usage evidence. |
| Isolated runtime | Add further reviewed dependency/framework profiles and wider source provenance. Structured Node/Vitest artifacts are implemented. Define retention and cleanup for application images, builds, and historical outputs. |
| Future State and validation | Supported reusable deterministic Intent Contracts and four-scope test-policy inheritance are implemented. Expand state-combination evidence and additional language/invariant adapters. Expand candidate retention and cross-project analysis under explicit sharing policy. |
| Pip | The trusted analysis/check/review catalog, bounded recurrence controls, project/team grants, retries, history and durable private in-app preferences are implemented. External delivery, additional explicitly authorized task types and distributed scheduler continuity remain open. |
| Teams and identity | Expand organization/project lifecycle, upstream identity erasure and complete exports. Exercise grant revocation and collaborative editing at multi-instance scale. |
| GitHub and integrations | Dynamic App webhooks, durable revocation/reactivation, branch-deletion observations and a trusted GitHub/Vercel capability registry are implemented. Validate live protected repositories and accounts; broader history scale and additional provider adapters remain open. |
| Commercial operations | Seat entitlements are implemented. Add further resource meters and approved trial policy. Stripe checkout and subscription reconciliation are implemented and require hosted test-mode validation. |
| Production infrastructure | Separate the Git writer from horizontally scaled clients, make job and event transport shared, and validate backup restoration, capacity and incident recovery. |

## External validation

| Dependency | Validation required |
| --- | --- |
| Hosted Supabase Auth | With two staging users in one project and a third in an independent tenant, run sign-in, session refresh, account recovery and access revocation using real identities. Verify invalidated access through collaboration and previews. |
| GitHub App | With a scoped installation on a disposable protected repository, verify authorized private import, fetch, branch advancement, controlled PR publication, provider check and review reads, and revoked installation access. Verify the review ref contains the approved candidate revision. |
| BYOK providers | With authorized staging credentials, exercise model discovery, streaming and cancellation, failure reporting, account-specific capabilities and key rotation for each supported provider. |
| Isolated runner and storage | Deploy approved worker images on an operator-managed gVisor host. Validate capacity, artifact retention, isolation, restart and cleanup under concurrent workloads. |
| Vercel | Bind a real staging project and team, read status for a known Git SHA and verify revoked access and an empty revision. |
| Billing | Configure a payment-provider test account and verify subscription lifecycle events, entitlement propagation and replay handling without charging customers. |

The local reference client exercises the development workflow with signed identities, Git and isolated execution. Controlled provider fixtures cover transport behavior. [Commands and test evidence](TEST_EXECUTION_RESULTS.md)

## Shay’s frontend integration

Integrate the production frontend after the backend requirements are complete. Verify ownership and evidence routes, private Builder conversations, source and preview selection, review and Pip actions, and GitHub publication against the same revisions in both clients. The remote inspected for this milestone did not contain Shay’s separate frontend. [Typed contract](FRONTEND_BACKEND_CONTRACT.md) [Integration handoff](SHAY_INTEGRATION_HANDOFF.md)

Batch 01 added structured pass, fail and skip evidence for the approved isolated Node test profile. Other test frameworks, downloadable build outputs and independent attestations require separate runner profiles and policy.

## Batch 01 boundaries

- Structured candidate check artifacts currently cover the trusted Node test reporter profile. Build logs, additional test frameworks and independently attested results remain separate work.
- The Vue 3 single-file component profile runs in the isolated browser. Additional frameworks, external package installation and Vue HMR remain unsupported.
- Multiple gateway instances share one durable Git writer. Active-active writers, shared replayable event delivery and automatic cross-host failover still require a distributed storage and recovery design.
- Signed Stripe reconciliation enforces configured seat counts and Builder limits locally. Live Stripe test-mode quantity changes and checkout, portal and cancellation verification still require staging credentials. Additional CPU, storage and provider cost metering remain open.
- Named-test Intent Contracts are enforced for complete structured evidence. Contracts for other assertions need their own deterministic evidence adapters.

## Batch 02 boundaries

- Serving edges replay scoped workspace invalidations from the writer's durable event store. Same-volume restart is verified locally. Automatic writer relocation across hosts still needs an infrastructure fence and failover validation.
- Approved Node and Vitest profiles report structured tests. Additional test frameworks, richer build artifacts and independent test attestations remain open.
- Vue supports live template updates and literal-element source inspection. Svelte supports isolated rendering and revision-bound reload. Additional frameworks and Svelte-specific hot update instrumentation remain open.
- Candidate and organization policies can require cases, suites and resolved source dependencies. Additional invariant types and policy inheritance remain open.
- Pip has durable scheduled review summaries and an in-app quiet-hours inbox. Recurrence, external notification delivery and cross-host scheduler continuity remain open.

## Batch 03 infrastructure checkpoint

The primary workstream has operator-managed writer epochs, restored-volume activation, replay lineage and tested same-volume process recovery. A cross-host failover still needs an infrastructure control plane that can revoke old-host storage and network access before replacement activation. Test that fence and edge routing on two staging hosts with a single attached data volume. Validate post-backup membership reconciliation and key rotation before exposing any restored deployment. The five independent product improvements are assigned to the separate Agent B workstream. [Ownership and integration](AGENT_WORKSTREAMS.md)

The continuation added credential-bound promotion receipts, a boot replay checkpoint, idempotent runner invalidations, staged restore and private operational metrics. Remaining infrastructure work includes fencing an old host during an actual network partition, testing storage-controller exclusivity and edge cutover, shipping restart-sensitive counters to durable monitoring, and reconciling revocations that postdate a backup. The event feed is a bounded invalidation channel backed by the authoritative application stores. Full external notification delivery and shared cross-host worker orchestration remain open.

## Batch 04 continuation

Development continues under an explicit [lightweight validation profile and full handoff](LOCAL_VERIFICATION_LUCA_SHAY.md). Live-browser, Vue, Svelte and simultaneous-preview workflows remain **ENVIRONMENT BLOCKED — REQUIRES LARGER RUNNER**, visibly PENDING. Do not retry the oversized build on this 7.84 GiB environment or treat that block as an application failure.

The new [read-only agent tool boundary](AGENT_TOOLS.md) provides explicit expiring grants and bounded, revision-pinned execution. Native provider tool-call loops, provider-specific controls and client consent remain B-coordinated work on draft PR #8; no B-owned files were changed. The new forbidden dependency invariant uses existing organization inheritance. Project/team hierarchy expansion, more invariant adapters, GitHub synchronization/extension capabilities, lifecycle completion and Pip operational tasks remain open. No specification package or external staging requirement is dropped.

## Batch 05 development integration and next priorities

PR #8 was normally merged into `feat/dualstate-account-controls` at `86448a2d626e30e8db6781bf651eb502dcd5abf0`. The five-task implementation with its receipt-cap correction is `46595efdb281a7cbff25d68aa12af401683760fc`. The historical Batch 01–04 boundaries above describe those checkpoints; current capabilities and remaining work are the inventory and the following updates.

Native tool loops, explicit contextual skills/consent, bounded provider controls, private receipts, dynamic operator-keyed GitHub webhook coverage, lifecycle/replay guards, trusted provider capability metadata, Pip operations and four-scope deterministic Intent Contracts are implemented. The general tool/skill/control and deterministic Intent/review acceptance packages are locally complete. No new subsystem was labelled complete based only on documentation or fixtures standing in for live credentials.

The next engineering batch should prioritize complete account portability/upstream-erasure adapter contracts, safe candidate/artifact cleanup and retention, broader source/feature discovery with real repository fixtures, reviewed proposal rename/interruption recovery, and durable notification delivery through controlled transports. Cross-host writer fencing and scheduler transport require a provisioned infrastructure pilot before their guarantees can be claimed. Additional provider/plugin operations must retain explicit permissions and current authorization.

Combined interactive React, Vue, Svelte and simultaneous-preview gVisor workflows remain **PENDING — ENVIRONMENT BLOCKED — REQUIRES LARGER RUNNER**. Use the [current executable handoff](LOCAL_VERIFICATION_LUCA_SHAY.md) later with at least 20 GiB usable total storage (25 GiB preferred), 16 GiB free before full builds and the documented gVisor prerequisites. The sizing is an operational estimate, not a measured peak. Live service sign-off, production capacity/recovery and Shay's separate frontend remain external gates. Development integration does not authorize PR #7 merge or a production release.

## Full-engine execution checkpoint

Durable, explicitly consented upstream-erasure coordination and private Builder transcript pagination are implemented. They do not close complete portability or account/organization lifecycle. [Independent functional checklist](FUNCTIONAL_COMPLETION.json) separates functional audit from the historical external-blocker inventory. [Machine-actionable continuation](FULL_BACKEND_CONTINUATION.json) specifies the next cross-store export task, files, authorization and acceptance tests. Notification delivery, protected artifact/candidate cleanup, suspension, remaining discovery/profile support, quotas and distributed contracts still require engineering; live verification remains separately pending. Do not declare Shay's functional handoff ready.
