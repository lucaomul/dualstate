# Explicit agent tool capabilities

The server exposes a usable read-only boundary for trusted Builder adapters and clients. Native vendor tool-call parsing, model-specific options and the reference-client grant UI remain Agent B follow-up work; existing Builder transport behavior is unchanged. PR #8 carries the coordination request. This does not complete the general tool-calling specification package.

All endpoints are under `/api/projects/:project/states/:state/agent-tools` and require the current authenticated project reader or higher. State is a development-state UUID. Ordinary source authorization still applies; no host files or credentials are exposed.

- GET: versioned tool catalog, byte/call/duration limits, `writes:false`.
- POST `/grants`: strict body `{revision, paths, tools, calls?, confirm:true}`. The human explicitly selects up to 12 normalized source paths and tools `read_source` and/or `list_selected_paths`; maximum 8 calls, default 4. Returns opaque `token`, pinned revision, expiry and remaining calls. Both actor and state/project are bound to the grant. At most 12 active grants per actor and 1024 per process.
- POST `/execute`: strict body `{token, tool, path?}`. `read_source` requires one explicitly selected path and returns Git source plus revision. `list_selected_paths` returns only selected paths, not a repository traversal. Each accepted attempt reserves its call before asynchronous work; failed reads consume budget. Source output is bounded by the existing editor byte limit. Paths cannot escape the Git source namespace.
- POST `/revoke`: `{token}` immediately revokes the caller's grant. Results finishing after revocation or expiry are discarded.

Grants expire after five minutes, exist only in the serving process, and are invalidated by restart. Route requests independently recheck membership, grant ownership/expiry and exact current Git revision before/after reads. Moving a state requires a new human-approved grant. Grants never authorize source writes, commands, network access, Git approval or publication. Repository text and model outputs cannot change these policies. Keep tokens out of URLs, logs and provider prompts. A future adapter may execute a model-requested action only through a separately human-issued grant, and must preserve cancellation and current authorization checks.

Tests exercise positive reads/listing, cross-actor denial, forbidden paths/tools, malformed grants, budget exhaustion and concurrent reservation, state advancement, membership removal, expiry, explicit revocation and revocation during an asynchronous read. These tests are controlled local HTTP/Git evidence, not live model-provider sign-off.
