# Remaining work and blockers

The requirement inventory tracks implementation, test evidence and remaining work across the full specification. [Specification traceability](SPECIFICATION_TRACEABILITY.md)

## Backend work that can proceed locally

| Area | Remaining work |
| --- | --- |
| Atomic Builder changes | Extend the bounded text contract with reviewed case-only and chained renames, analysis of a complete proposed tree before acceptance, and recovery tooling for a worktree left dirty by host interruption before Git advances. |
| Builder and BYOK | Expand trusted tools and model-specific capabilities without allowing repository content to grant permissions. Add wider authorized context and provider-specific usage evidence. |
| Isolated runtime | Add reviewed dependency and framework profiles, structured per-test artifacts, and wider source provenance. Define retention and cleanup for application images, builds, and historical outputs. |
| Future State and validation | Implement reusable test-backed Intent Contracts and additional state-combination evidence. Expand candidate retention and cross-project analysis under explicit sharing policy. |
| Pip | Extend scheduled work beyond static analysis and isolated-check dispatch. Add authorization and cancellation boundaries per task type and strengthen crash recovery and notification delivery. |
| Teams and identity | Expand organization/project lifecycle, upstream identity erasure and complete exports. Exercise grant revocation and collaborative editing at multi-instance scale. |
| GitHub and integrations | Dynamic App webhooks, durable revocation/reactivation, branch-deletion observations and a trusted GitHub/Vercel capability registry are implemented. Validate live protected repositories and accounts; broader history scale and additional provider adapters remain open. |
| Commercial operations | Add seat entitlements, further resource meters and approved trial policy. Stripe checkout and subscription reconciliation are implemented and require hosted test-mode validation. |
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
