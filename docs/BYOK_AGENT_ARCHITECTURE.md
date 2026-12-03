# Optional BYOK and agent architecture

Private Builder conversations use four provider formats: OpenAI and OpenRouter chat completions, Anthropic Messages and Google Gemini generateContent. Each adapter discovers account-visible models, uses a fixed HTTPS origin, enforces stream/output limits and returns text. The vault encrypts each key with identity- and provider-bound AES-GCM. Model list membership alone does not establish support for all chat parameters. Live account validation remains outstanding.

A user can attach a source file and completed deterministic impact evidence for an exact state revision. Persisted tool records show what was read. Responses can create reviewable replacement drafts. Revision validation, diagnostics, human acceptance and stable approval are enforced independently. Cancellation and membership changes stop running requests. The existing bounded ProposalProvider API remains available for internal proposal workflows. No background AI budgets, unsupervised source writes, host shell or reasoning-effort negotiation are implemented. [Setup and contracts](TEAM_WORKSPACES.md)

Personal UTC request caps are reserved in the same transaction that appends the conversation. The account panel reports request counts, actual bytes, cancellations and failures. [Budget contract](REVIEW_WORKBENCH.md)
