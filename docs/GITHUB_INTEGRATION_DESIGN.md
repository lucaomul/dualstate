# GitHub integration design

The continuation from `139f504` adds team-owned projects, GitHub device authorization, private Builder conversations, scoped BYOK, reviewed proposals and constrained candidates. [Current setup, access rules and API changes](TEAM_WORKSPACES.md)


The runtime uses a single operator-configured GitHub App installation. An administrator lists its authorized repositories, imports a selected branch and explicitly fetches new revisions. Only the matching linked installation may inspect or publish a repository. The import/fetch transport uses the supported canonical GitHub HTTPS route.

Publication requires an explicit local approval, the exact candidate SHA, a current stable reference and an opt-in write configuration. The backend creates a new review branch and opens a PR. GitHub remains responsible for reviews, checks and merging. The default upstream branch remains protected from the publisher.

The status refresh mints a repository-scoped read token for contents and pull requests. It verifies the returned PR number, head and base repository IDs, head and base refs, and published head SHA. Provider revision or ref movement yields a conflict response. The request makes no Git changes and preserves the original publication record. Installations can limit write grants independently of status refresh.

Configured scopes and a controlled local upstream were exercised with fixture provider responses. Before admitting teams, test on a staging installation with a disposable private repository. Use read scope for import and status. Enable write scope only for intentional review publication. Multiple provider installations need a trusted installation ownership table and tenant-aware lookup. [Security review](SECURITY_AND_TENANCY_REVIEW.md)

## Check runs and review evidence

After publishing an explicitly approved candidate, open **Integration → GitHub pull request**. Choose **GitHub check runs** or **GitHub reviews** to read remote records for the published commit. Each result carries an observation time. The UI shows provider failures, empty pages and reviews attached to other revisions separately.

`GET /api/projects/:project/github/integrations/:report/publication-evidence?kind=checks&page=1` returns a discriminated JSON page. Use `kind=reviews` for submitted review records. Pages contain up to 25 entries and the API accepts pages 1–100. Both modes require the existing publication-management authority. Locally connected projects require the workspace administrator. Organization-owned projects require the owner and project-maintainer access. The API rechecks membership, installation binding and repository connection after the provider call.

For each read, DualState verifies the approved candidate, recorded publication, repository identity, base branch, head branch and published head SHA. Reviews request repository-scoped **Contents read** and **Pull requests read**. Reading check runs additionally requests **Checks read**, only when chosen. A denied grant returns an authorization error. Every returned check run must match the candidate SHA. Review records that belong to another or unspecified commit contribute only to the per-page excluded count. The interface displays review activity and check runs independently from local validation.

GitHub enforces branch protection, rulesets, required reviews, check applicability and final merge decisions. Legacy commit statuses, merge queue results and the full set of server-side rules are outside this API. The integration neither posts reviews nor approves, reruns checks or merges a pull request.

The automated GitHub journey publishes a real Git revision to a controlled local remote and exercises the installation-token REST exchange with fixture responses. A live multi-installation pilot is still necessary to validate the operator’s App permissions, third-party checks and actual provider behavior.

[Desktop browser capture of the controlled GitHub check-run response](screenshots/review/publication-checks.png)
