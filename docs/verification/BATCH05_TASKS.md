# Batch 05 engineering task evidence

The unified development base is merge `86448a2d626e30e8db6781bf651eb502dcd5abf0`. [Integration evidence](BATCH05_DEVELOPMENT_INTEGRATION.md). Heavy combined live workflows remain PENDING — ENVIRONMENT BLOCKED — REQUIRES LARGER RUNNER throughout this batch.

## Task 1 — Native provider tool calling

Implemented native tool schemas, streamed call assembly and native results for OpenAI, OpenRouter, xAI, Anthropic and Gemini. Execution uses only explicit human-issued read grants, validates arguments at use, checks current permissions/revision/expiry/cancellation, bounds calls/rounds/bytes and records private auditable receipts. Every provider round consumes the existing personal/organization request quota transactionally. Provider-supported terminal usage is retained; missing evidence remains null. Restart/erasure and explicit fresh-grant retry are supported. Existing atomic proposals and no-tool transport behavior remain intact.

Validation: 40 focused Vitest tests across six files; lint, TypeScript and production build; all three team/Builder Chromium journeys passed. Tests include all five dialects, streamed fragments, malformed/repeated/excessive calls, partial-stream cancellation, prompt-injected skill denial, private result integrity, quota exhaustion before a follow-up vendor call, interruption and erasure. Logs are preserved under `/workspace/dualstate-integration05/task1` and `task1-browser.log`. Controlled transports do not establish live vendor/model sign-off.
