# Shay integration handoff

Use the branch head for the handoff. The verified application SHA is `4c019b076fb97503bb1ad3a2ffb2b6a6ce872edb`. [Cross-browser checks and isolated runtime evidence](TEST_EXECUTION_RESULTS.md#cross-browser-verification-for-the-review-inbox)

On Team, load feature State Radar when the feature map is open. Use the existing Code Studio and private Builder routes for active claims. Pass the exact comparison heads to the forecast API when preparing a combined candidate, then open the returned report in Review. [Ownership and Builder](FEATURE_OWNERSHIP.md) · [Comparison to candidate](REVIEW_WORKBENCH.md#from-a-comparison-to-a-combined-candidate)

The current reference path opens proposed code beside the committed app, preserves its Vite session through an explicit commit, and builds combined candidates from pinned comparisons. The Team assignment picker uses a dedicated maintainer route, and the Review screen handles revision-bound discussion, isolated validation and optional peer approval. [Requirement and evidence inventory](SPECIFICATION_TRACEABILITY.md)

For Home, fetch the review queue by project and open the original report ID. Show pending and locally integrated candidates separately. The inbox works across the complete history. [Review inbox contract](REVIEW_WORKBENCH.md#project-review-inbox)

In Studio, read the optional `liveStartsPerDay` alongside the live-preview capability. Show the daily limit before Start and keep an open session usable when the daily allowance has been reached. [Runtime contract and consumption rules](LIVE_PREVIEW_RUNTIME.md#daily-interactive-start-allowance)

In Review, let a connected maintainer inspect one GitHub page and explicitly share its outcome counts. Render the historical observations to project readers using the Passport. Show empty results, expiry and refresh conflicts explicitly. [Routes and roles](GITHUB_INTEGRATION_DESIGN.md#sharing-github-evidence-with-project-readers)

The published candidate view can read GitHub check runs and pull request reviews for the recorded revision. [Endpoint, scopes and pagination](GITHUB_INTEGRATION_DESIGN.md#check-runs-and-review-evidence)

The Team view links confirmed features to actual source revisions, independent state ownership and Pip Coordinator work. [Feature map and API](FEATURE_OWNERSHIP.md)

Named users can manage a versioned profile, export their personal summary and close local access. Organization owners can offer a confirmed handover to an existing member. [Account contracts, retention and recovery](ACCOUNT_CONTROLS.md)

Start from your frontend work and create a review branch in your repository. Use this branch as the backend reference. Keep the backend deployable independently and route the client through same-origin `/api`.

```bash
git fetch https://github.com/lucaomul/dualstate.git feat/dualstate-account-controls
git log --oneline a67fde27279a10ee42c4728a3a8c42842b455955..FETCH_HEAD
git worktree add --detach ../dualstate-backend-review FETCH_HEAD
```

Run the API and reference client from the separate worktree. Your UI branch remains the integration target in your own repository. Review the stack in order: [Team and Builder](https://github.com/lucaomul/dualstate/pull/4), [persistent Pip](https://github.com/lucaomul/dualstate/pull/5), [review workbench](https://github.com/lucaomul/dualstate/pull/6), [account, feature ownership and publication evidence](https://github.com/lucaomul/dualstate/pull/7).

1. Connect the verified Supabase token, session and project grants first. Keep display identity, project membership and GitHub installation permissions separate. [Setup](SUPABASE_BACKEND_PREFLIGHT.md)
2. Use the existing worktree, files, Yjs and activity APIs. Show draft editing and Git commits as separate actions. [Existing contract](FRONTEND_INTEGRATION_CONTRACT.md)
3. Add repository signals to Projects using the active state revision and handle a stale response by offering to reload. [New contracts](FRONTEND_BACKEND_CONTRACT.md)
4. In Review, load the Passport for the selected report, render available checks and evidence alongside the existing diff, and allow authenticated download. Wire Pip to existing findings. Refresh upstream PR status as an operator action. [Review evidence](INTEGRATION_INTELLIGENCE.md)
5. Use exact input and candidate SHA labels in preview comparisons. Show the real preview adapter limitations. Run the signed-user team smoke and the browser suite before requesting review. [Test results](TEST_EXECUTION_RESULTS.md)

The continuation adds Team, Builder, scoped GitHub connection and publication controls, isolated React component previews, candidate requirements and a Fix with Pip draft handoff. Preserve your navigation, wordmark and design system. Review the backend changes independently before adopting either control. The original `feat/project-pip` branch remains the Pip reference.

Start with two authenticated sessions, join an organization and explicitly grant the team project access. Verify a mention, a private proposal, an analyzed state commit and reader access to the combined render before connecting external accounts. [Team and Builder integration](TEAM_WORKSPACES.md)

For the complete companion continuation fetch `feat/pip-persistent-companion` from the same repository. It includes the Team/Builder/interactive runtime commits as ancestors. Bind the memory editor to the server's edit permission and version, use briefing cursors returned by the API, and link findings to immutable revisions. [Persistent companion API](PIP_PERSISTENT_COMPANION.md)

Use the latest workbench branch in the fetch command above. It includes the Team and persistent Pip commits. Create a separate branch from your UI HEAD before integrating. Record both SHAs and adopt the API routes first. Use the private audience and exact-revision types in Builder and Review. In Team, use the authorized channel and thread routes. Verify that removing a team assignment revokes an open thread and that organization membership alone grants no repository access. Exercise the two-browser scenarios with your own frontend, then run them against staging authentication, a selected GitHub installation and an isolated worker before requesting merge approval. [Review workbench contracts](REVIEW_WORKBENCH.md)

## Completion branch contracts

- Wire the owned Builder conversation's multi-file review, explicit confirmation and receipt. Preserve its base revision and reload the resulting state after application. [Builder contract](FRONTEND_BACKEND_CONTRACT.md#multi-file-builder-proposals)
- Render the effective organization peer review and file-preservation evidence separately from checks. A scheduled Pip task identifies a check request. Only the candidate's actual runner result establishes its outcome. [Policy](TEAM_WORKSPACES.md#organization-review-policy) [Intent Contracts](INTEGRATION_INTELLIGENCE.md#organization-wide-intent-contracts) [Pip scheduling](PIP_PERSISTENT_COMPANION.md#schedule-an-isolated-candidate-check)
- Honor blocked GitHub capability state. Revalidate through the repository-scoped endpoint, refresh capabilities and preserve local history. [GitHub recovery](GITHUB_INTEGRATION_DESIGN.md#revoked-installation-and-repository-access)
- Treat Stripe checkout and Vercel destinations as server-verified outbound URLs. Show configuration and provider-observed states. [Billing](BILLING_OPERATIONS.md) [Vercel](VERCEL_INTEGRATION.md)
