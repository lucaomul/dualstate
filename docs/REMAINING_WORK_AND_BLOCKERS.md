# Remaining work and blockers

The requirement inventory tracks implementation, test evidence and remaining work across the full specification. [Specification traceability](SPECIFICATION_TRACEABILITY.md)

## Backend work that can proceed locally

1. Expand trusted Builder skills and model-specific controls. Atomic multi-file proposals now have an explicit acceptance gate and recoverable Git receipts. Extend proposal analysis, including additional rename patterns and multi-file checks before acceptance.
2. Expand the isolated runner profiles and improve structured check artifacts, including per-test outcomes and durations. Extend source inspection to supported project layouts beyond the managed React entry. Add retention controls for preview artifacts and exact-revision history.
3. Extend Intent Contracts beyond exact-file preservation to reviewed test-backed invariants. Organization-wide file preservation and independent review now retain their governing policy versions at approval. Broaden authenticated GitHub synchronization and repository connection lifecycle coverage. Add larger-repository and additional-language analysis evidence.
4. Extend Pip's authorized job catalog beyond static analysis and isolated candidate-check dispatch. Expand notification settings and long-running task recovery. Validate memory, project revocation and cleanup on a multi-instance deployment.
5. Extend organization billing to seat entitlements and resource meters beyond interactive preview starts. Stripe checkout and subscription reconciliation are implemented and need live test-mode validation. Extend identity erasure and portability to upstream records, artifacts and backups. Test restores, sustained collaboration load and runtime capacity.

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
