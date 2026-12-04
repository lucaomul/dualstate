# Batch 03 integration notes

Agent B branched from `7499e32991a0cb150256d2069026313f44ed9d13`. The branch is `feat/dualstate-parallel-batch03`. PR #8 records the exact B head and CI results for Agent A’s combined review.

## Historical isolated renders

A project reader can list up to 16 receipts at `GET /api/projects/:project/react-preview/saved`, newest first, and append an exact 40-character revision to replay its document. A maintainer can delete that same revision. The reference preview selector works from the current state after its head has advanced. The existing target-bound routes still check the requested state, integration or checkpoint. Responses use the existing no-store API policy. The sandboxed iframe discards a saved document when its expiry arrives.

Each receipt carries the revision, save and expiry times in Unix milliseconds, and the SHA-256 of the serialized stored render. The digest covers storage integrity. Replay verifies the bytes, schema and embedded revision. At migration the existing unexpired rows receive a digest based on the bytes available then. The server sanitizes those legacy documents again at replay. Seven-day expiry, 16-per-project and 128-global limits apply. The SQLite side table `frame_integrity` leaves the original five-column frame layout usable by an older binary. A delete trigger removes the companion receipt. If a rollback writer replaces an already indexed payload, verification fails closed on return to the new binary until a contributor renders and saves it again.

## Svelte

The existing locked Svelte 5 profile uses Vite’s client update and compiler-error events. A single changed component needs a browser acknowledgment for its accepted path. Other edits and missing confirmations fall back to a revision-bound page reload. If Vite's own HTML navigation supersedes that reload, the worker waits for a main-frame commit and DOM readiness. The smoke edits a child component while its parent owns the counter, then checks the label and retained count. It also checks a broken component, fresh restart, network denial, updated HTML shell and frozen stable SHA. Sandbox setup and broker actions use the existing profile contract.

## Recurring Pip reviews

`POST /api/projects/:project/pip/jobs/candidate-review` accepts an optional `recurrence` object with `occurrences` (2–8) and `intervalSeconds` (60–86400). The requested schedule must fit the current grant. The reference client offers three reviews at five-minute intervals. Each occurrence has its own persistent job ID, inbox acknowledgment and audit trail. The first job ID identifies the series. Committing a completed review also inserts its sole successor, protected by a unique series/occurrence index. Intervals start at completion, so restarts do not create catch-up bursts.

Each execution rechecks the original grant expiry, actor and project membership and uses the pinned candidate review read path. Pausing or cancelling the pending occurrence controls the remaining series. Quiet hours and snooze hold private inbox delivery under the existing policy. A failed or cancelled occurrence ends the chain. SQLite changes are nullable columns and one index in `companion.sqlite`. Pause active series before running an older worker, which can execute the pending review but cannot create its successor.

## Provider evidence

`GET /api/builder/usage` retains daily request and byte aggregates and adds up to 50 recent requests for the credential owner. Each history row carries request ID, UTC day, provider, terminal or in-progress status, and a `usage` object or explicit null. Each accepted count is an integer from zero through one billion. OpenAI, OpenRouter and xAI use chat completion prompt/completion counts. Anthropic uses input tokens at message start and cumulative output at message delta. Gemini uses prompt and candidate counts from usageMetadata. The source field preserves the API dialect. These are native fields whose treatment of caching and reasoning varies by provider. Billing totals are outside this contract.

Receipts are captured at successful stream termination. Interrupted streams without terminal evidence have null usage. A failed downstream proposal can still retain a completed provider receipt. The ledger status and receipt commit together. The `provider_receipts` side table follows existing request retention and account erasure through a delete trigger. Model discovery, credentials, origins and the client text stream keep their original interfaces.

## Personal export

`GET /api/account/export` keeps version 1 and adds up to 100 personal briefing policies, their truncation flag, and up to 100 active incoming or outgoing ownership offers. Offer metadata exposes organization, direction and expiry. The route derives both actor and private scope from the authenticated account and serves a private no-store download. Legacy members can export with a null handle and empty preference or transfer lists. This reads existing account and Pip stores without an account schema migration. Local closure and hosted-provider identity erasure have separate lifecycles.

## Verification fixtures

Use Node 24.22.3, `npm ci`, `npm run lint`, `npm run typecheck`, `npm run build`, `npm test` and the configured Playwright Chromium suite. Browser tests use real local Git and SQLite. Builder tests inject controlled HTTPS-response transports for all five adapters. Account tests use local members and locally signed hosted-identity fixtures.

The isolated smoke scripts are `scripts/smoke-react-preview.mjs`, `scripts/smoke-live-browser.mjs` and `scripts/smoke-vue-preview.mjs` (with and without `--svelte`). Set `PLAYWRIGHT_CHROMIUM=/usr/bin/chromium` for the reference-client paths. The final live worker image for this checkout is `sha256:1f8571c945d51e83bde4a07515c6b67531414228d6cbc8a7bce083459024dc8a`. The SSR image is `sha256:492d934c91a2c1ca0faabeefd93e69031eb0f3d0ca5b14e7dbc86ca581d9d3f6`. The PR includes run counts, retries, CI and integration status.
