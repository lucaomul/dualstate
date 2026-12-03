# GitHub integration design

The continuation from `139f504` adds team-owned projects, GitHub device authorization, private Builder conversations, scoped BYOK, reviewed proposals and constrained candidates. [Current setup, access rules and API changes](TEAM_WORKSPACES.md)


The runtime uses a single operator-configured GitHub App installation. An administrator lists its authorized repositories, imports a selected branch and explicitly fetches new revisions. Only the matching linked installation may inspect or publish a repository. The import/fetch transport uses the supported canonical GitHub HTTPS route.

Publication requires an explicit local approval, the exact candidate SHA, a current stable reference and an opt-in write configuration. The backend creates a new review branch and opens a PR. GitHub remains responsible for reviews, checks and merging. The default upstream branch remains protected from the publisher.

The status refresh mints a repository-scoped read token for contents and pull requests. It verifies the returned PR number, head and base repository IDs, head and base refs, and published head SHA. Provider revision or ref movement yields a conflict response. The request makes no Git changes and preserves the original publication record. Installations can limit write grants independently of status refresh.

Configured scopes and a controlled local upstream were exercised with fixture provider responses. Before admitting teams, test on a staging installation with a disposable private repository. Use read scope for import and status. Enable write scope only for intentional review publication. Multiple provider installations need a trusted installation ownership table and tenant-aware lookup. [Security review](SECURITY_AND_TENANCY_REVIEW.md)
