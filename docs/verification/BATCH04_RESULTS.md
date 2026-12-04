# Batch 04 lightweight implementation evidence

Agent A continuation from `20f1c91f3339c5d1a43998c90f6325fd177d0776`, on `feat/dualstate-account-controls`. Agent B remains `e5af173b0897d1577c0298bb0843db67ca3bf4fd`, untouched and unmerged. The original combined candidate/bundle remain preserved separately. These results do not certify a new combined tree.

Implemented three tasks: explicit light/full validation and recoverable handoff; bounded human-issued read-only agent tool capabilities; forbidden direct dependency Intent Contracts using existing organization inheritance. [Inventory](../SPECIFICATION_TRACEABILITY.md#constrained-work-continuation--batch-04)

`DUALSTATE_VALIDATION_OUTPUT=/workspace/dualstate-batch04-validation PLAYWRIGHT_CHROMIUM=/usr/bin/chromium npm run validate:light` exited zero for selected checks. Overall summary is PENDING, not PASSING.

| Selected check | Result |
| --- | --- |
| Vitest | 149 passed, 41 files |
| Lint / TypeScript / production build | Passed; existing bundle-size advisory |
| Chromium | 45 passed, zero skipped/unexpected/flaky |
| Static team passport | Passed with two signed clients, real Git, gVisor and controlled provider fixtures |
| Default runner | Passed success/test-failure fixtures, retry/orphan cleanup and rejection of ordinary stdout as structured evidence |
| Structured runner | Passed success/test-failure/cancellation fixtures, retry and scoped orphan cleanup |
| React SSR and Chromium UI | Passed on existing immutable renderer image |
| Live-browser rebuild, interactive React/Vue/Svelte, simultaneous live previews | PENDING — ENVIRONMENT BLOCKED — REQUIRES LARGER RUNNER |

The extended structured timeout path was already verified in the preserved Batch 03 evidence; the lightweight profile intentionally avoids repeating that long-running fixture. No image was rebuilt or pulled in this run. No fixture containers remained afterward. No application test failed.

The run began with uncommitted implementation changes, so BATCH04_LIGHT.json accurately records the parent HEAD and `dirty:true`. BATCH04_SOURCE_MANIFEST.json hashes the actual source/config bytes tested; these were unchanged through the three implementation commits. Logs and Chromium JSON are in `/workspace/dualstate-batch04-validation`; its archive also includes the manifest. Do not mistake the summary's parent HEAD for a clean exact-head run.

Native provider tool-call parsing, model-specific options and client grant UI remain coordinated B work on draft PR #8. Broader policy hierarchy/invariants, provider-neutral extensions and GitHub synchronization, account/organization lifecycle and Pip notifications/operations remain subsequent implementation packages. Hosted Supabase/BYOK/GitHub/Vercel/Stripe validation, production continuity, Shay's separate frontend and full live gVisor capacity checks remain external validation blockers. No package is declared complete solely from constrained validation. No CI/approval gate was weakened; no merge, deployment, force-push or production-frontend edit occurred.
