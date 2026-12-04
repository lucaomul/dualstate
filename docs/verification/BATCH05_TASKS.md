# Batch 05 engineering task evidence

The unified development base is merge `86448a2d626e30e8db6781bf651eb502dcd5abf0`. [Integration evidence](BATCH05_DEVELOPMENT_INTEGRATION.md). Heavy combined live workflows remain PENDING — ENVIRONMENT BLOCKED — REQUIRES LARGER RUNNER throughout this batch.

## Task 1 — Native provider tool calling

Implemented native tool schemas, streamed call assembly and native results for OpenAI, OpenRouter, xAI, Anthropic and Gemini. Execution uses only explicit human-issued read grants, validates arguments at use, checks current permissions/revision/expiry/cancellation, bounds calls/rounds/bytes and records private auditable receipts. Every provider round consumes the existing personal/organization request quota transactionally. Provider-supported terminal usage is retained; missing evidence remains null. Restart/erasure and explicit fresh-grant retry are supported. Existing atomic proposals and no-tool transport behavior remain intact.

Validation: 40 focused Vitest tests across six files; lint, TypeScript and production build; all three team/Builder Chromium journeys passed. Tests include all five dialects, streamed fragments, malformed/repeated/excessive calls, partial-stream cancellation, prompt-injected skill denial, private result integrity, quota exhaustion before a follow-up vendor call, interruption and erasure. Logs are preserved under `/workspace/dualstate-integration05/task1` and `task1-browser.log`. Controlled transports do not establish live vendor/model sign-off.

## Task 2 — Advanced Builder capabilities

Added explicit per-request consent and path/action selection, bounded literal search and ranged reads, provider-specific output/temperature controls and OpenAI reasoning effort, persisted controls/skill history without grant tokens, private receipt UI and distinct permission/argument/stale/budget/context failure guidance. Underlying reads can be cancelled and late results are suppressed. Atomic proposals remain unchanged.

Validation: 29 focused Vitest tests across five files; lint, TypeScript and production build; all four team/Builder Chromium journeys, including a new native consent/control/history journey, passed. Logs are retained under `/workspace/dualstate-integration05/task2` and `task2-browser.log`. No Docker image was rebuilt. The general native-tool/skill/options acceptance package is locally complete; live account/model behavior remains the separate provider validation gate.

## Task 3 — GitHub integration and synchronization

Added operator-configured dynamic App webhook coverage, durable binding revocation with qualified owner reactivation and replay/race guards, branch-deletion observations that preserve local refs, and a trusted provider-neutral GitHub/Vercel capability catalog. Metadata uses current server policy and respects disabled publication. The organization UI shows blocked bindings and explicit verification. Existing Git fetch, stale selection, candidate publication/readback and revocation enforcement remain intact.

Validation: 16 focused Vitest tests across five files; lint, TypeScript and production build; both GitHub/Vercel Chromium journeys passed. Existing webhook regressions caught an initial fallback key-array bug; it was corrected and all affected checks rerun successfully. The initial failure is retained in `task3/initial-webhook-regression.log`. Final logs and browser JSON are under `/workspace/dualstate-integration05`. No production credentials, remote webhook-setting writes, deployment or heavy rebuild were used. Live provider sign-off remains external validation.

## Task 4 — Pip operational completeness

Implemented the trusted current-policy task catalog, selected-team grants in addition to project authority, series-wide pause/resume/cancel, explicit fresh authorization for scope-preserving retries, durable private per-kind inbox preferences, execution history and reference companion controls. Cancellation/shutdown/revocation bounds waiting and discards late results; retries retain the three-attempt and global/actor/project queue limits. Preferences participate in account export and erasure. No source mutation, provider access, approval or publication is available to scheduled tasks.

Validation: 25 focused Vitest tests across two files; lint, TypeScript and production build; all three persistent-companion Chromium journeys passed. A new history assertion initially selected an exact text node although the UI includes its timestamp; the locator was corrected and the affected journey passed. The initial result and successful rerun are retained under `task4/initial-chromium-locator.log` and `task4/chromium-mobile.log`; other journeys passed unchanged. External delivery and distributed scheduling remain open, so the broader Pip operational package stays PARTIAL.

## Task 5 — Close deterministic Intent Contracts acceptance

Selected the existing PARTIAL deterministic Intent Contracts/organization review package. Added exact declared-export evidence, immutable operator requirements, additive versioned project policy and bounded actor/time audit, a shared project mutation fence, union inheritance across all four test/invariant scopes, approval-fingerprint invalidation and reference policy/history UI. Existing file preservation, current-input conflicts, required isolated checks and peer-review gates remain enforced. The finite supported registry and boundaries are documented in [Integration intelligence](../INTEGRATION_INTELLIGENCE.md); broader binary/language work stays in the parent roadmap.

Validation: 22 focused Vitest tests across four files, including existing required-check, team and peer-policy regressions; lint, TypeScript and production build; the new project-policy Chromium journey passed. Positive/negative cases cover exact/missing/unavailable exports, all four scopes, current-role denial, duplicate/unsafe rules, stale and concurrent writes, revocation during authorization, restart/audit, immutable operator configuration, child-clear bypass denial and retained approval evidence. A new component's initial TypeScript query-data access was corrected before the successful validation; its diagnostic is preserved in `task5/initial-typecheck.log`. No application defect was worked around by weakening an approval gate. The acceptance inventory now has 12 COMPLETE, 9 PARTIAL and 4 EXTERNAL BLOCKER packages out of 25; production gates and heavy deferrals are unchanged.

## Final-review correction — receipt retention bound

A direct SQLite reproduction at `401dbff` found 1,003 records with four active streams although metadata advertised 1,000. Eviction now counts in-flight receipts, preserves every running audit record and fails closed if capacity cannot be freed. Four focused receipt/Builder route tests passed, including concurrent-stream retention and a full active store; lint and TypeScript passed. This is a confirmed application defect, unrelated to storage-heavy image builds. Only the final clean corrected-revision summary certifies this source; the earlier in-progress regression is retained as pre-correction evidence. All heavy workflows remain PENDING regardless of the lightweight command exit code.
