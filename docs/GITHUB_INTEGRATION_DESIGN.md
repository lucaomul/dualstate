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

### Sharing GitHub evidence with project readers

On a published integration, open a page of check runs or reviews, then choose **Share counts in Passport**. Confirming re-reads the provider and verifies the installation, project grant, PR head, candidate revision and a fingerprint of the inspected page. A change returns HTTP 409 and requires a fresh inspection. Re-sharing an identical page returns the original observation.

| Operation under `/api/projects/:project` | Contract |
| --- | --- |
| GET `/github/integrations/:report/publication-evidence?kind=checks&page=1` | Returns the inspected page and fingerprint. Also accepts `reviews`. Requires permission to use the linked installation. |
| POST `/github/integrations/:report/publication-evidence` | Send `{kind, page, revision, fingerprint, confirm: true}` from the inspection. Returns a `SharedPublicationEvidence` snapshot. Uses the same provider and project permissions as inspection. |
| GET `/integrations/:report/shared-publication-evidence` | Project readers receive `{items, canRemove}` for the exact candidate. The downloadable Passport also includes these items in `publicationEvidence`. |
| DELETE `/integrations/:report/shared-publication-evidence/:receipt` | A project maintainer or workspace administrator sends `{confirm: true}` to remove a shared observation. Returns `{removed: true}`. |

Each item records outcome counts on one page, the DualState actor who shared it, the observation time, the commit, and whether more pages existed. For PR reviews it separately counts records on that page for other revisions. A page with zero records supplies no passing result. Check names, reviewer identities, provider tokens and review text stay out of the shared record. Counts describe the time of inspection. Approval, required checks and branch protection use their existing independent gates.

The runtime SQLite database retains at most six records per candidate for 30 days. Reads exclude expired items. Physical pruning runs at startup, on writes, and during reads at most once per minute. Deletion and expiry affect the runtime database. Previously downloaded Passports and operator backups have independent retention.

## Evidence attached at publication

When creating a pull request, the server writes the approved candidate, stable base, ordered input SHAs, compiler diagnostic count, and any exact-revision isolated check recorded at approval. GitHub receives the summary as PR text along with the new review branch. Paths, source snippets, team notes, provider credentials and private check output stay inside DualState. Recovery only adopts a matching PR for the same head commit, review branch, target branch and repository. Existing PR bodies are preserved.

## Revoked installation and repository access

The configured signed webhook endpoint handles repository removal, installation deletion and installation suspension for connected projects. These events block remote fetch, review publication and provider status reads for the affected links, clear pending fetch notices and preserve local Git state and existing evidence. A repository removal affects only the listed repository IDs. An installation suspension or deletion applies to that installation. Replay deduplication uses the existing bounded delivery journal.

A permitted project administrator or organization owner with project maintainer access can use **Project Overview → GitHub synchronization → Revalidate repository access**. `POST /api/projects/:project/github/revalidate-access` verifies a fresh repository-scoped read through the configured installation. It clears the block for that repository only. Access fails closed if a newer revocation arrives while verifying. Links may be disconnected normally while blocked. Connections that have no webhook signing key still rely on GitHub's token issuance and access checks. Live installation and repository lifecycle validation remains a staging requirement.
