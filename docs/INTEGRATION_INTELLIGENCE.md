# Integration intelligence

For a published candidate, the Passport can carry up to six explicitly shared GitHub observations. Show the commit, page and observation time next to each count. Required worker check results and local approval remain separate fields. Older Passport downloads can omit `publicationEvidence`. [Shared evidence format and retention](GITHUB_INTEGRATION_DESIGN.md#sharing-github-evidence-with-project-readers)

A candidate comes from combining selected worktree revisions in an isolated Git worktree. The report retains the inputs, stable base, change paths, real conflicts and scoped static impact. Existing conflict resolution creates a new linked report and the normal validation process applies again.

Passport v1 makes that evidence exportable. It records current input heads separately from reviewed SHAs and gives distinct states for unavailable, not requested and recorded isolated checks. A passing check required by policy is captured with profile, ID and timestamps at approval. If the run rows are later hidden by a deployment profile change, the approval evidence remains attributable. Pre-existing records can show missing approval snapshots. The Passport is an operational observation and does not provide a signed attestation.

Pip marks downstream and overlapping work as potential impacts. Compiler diagnostics and runner outcomes are reported separately. An empty diagnostics list only means the supported analysis found no new diagnostics. Merged appearance is available for supported static entries. The API does not assert runtime compatibility.

Candidate file-preservation constraints, bounded combinations, historical checkpoints and saved renders are implemented. The supported live worker can trace selected JSX elements to source. Organization-wide constraints are enforced; additional framework provenance remains open. [Review workbench](REVIEW_WORKBENCH.md) [Frontend contract](FRONTEND_BACKEND_CONTRACT.md)

## Independent maintainer approval

Set `DUALSTATE_REQUIRE_PEER_REVIEW=1` on an authenticated deployment to require a positive review from a different named maintainer. At approval, the server rechecks current project roles and the exact candidate revision. A current maintainer request for changes blocks approval until the feedback changes or the team creates a fresh candidate. A lost maintainer grant removes the review from eligibility. Existing check and revision gates still apply. The deployment defaults to advisory feedback.

The authenticated `GET .../integrations/:report/checks` response can include `peerReview.status` with `needs_reviewer`, `changes_requested` or `ready`. Eligibility depends on the viewer. Integration Sandbox shows this gate and permits maintainers to submit feedback there. Approved Passports retain the independent review at `approval.peerReview`, even if the reviewer later changes roles.

## Organization-wide Intent Contracts

An organization owner can preserve up to 16 exact Git paths across the organization's projects. Use **Team → Organization Intent Contracts** or `PUT /api/organizations/:org/intent-policy` with `{version, paths, confirm: true}`. Organization members can read the policy with GET. Each mutation carries the current policy version. Order-only changes preserve the version.

Integration evaluates each protected path against the candidate's frozen stable tree. Existing files must retain both Git blob ID and file mode. A path absent from stable is listed as absent and does not block the candidate. Existing candidate-specific contracts apply independently. Pip reports confirmed changed paths without a model call. Approval rechecks current policy and saves exact policy, base, candidate and per-file evidence in the Passport. Later policy changes leave historical evidence intact.

This policy verifies files, not arbitrary business assertions or runtime guarantees. The project test/invariant hierarchy is documented below.

## Forbidden direct dependency invariant

Test Intent Contracts also accept `{kind:"no_dependency",file:"public.ts",name:"private.ts"}`. The exact candidate's resolved module graph must contain the source module and must not contain the direct source-to-target edge. An absent source or missing graph is `unavailable`, never a pass; a forbidden edge is `failed`. This does not claim transitive isolation, dynamic-import completeness or runtime access enforcement.

The rule works in candidate requirements and the existing owner-managed organization policy. Organization rules remain inherited even when a maintainer clears candidate-local requirements. Policy version and current evidence remain part of the approval fingerprint and Passport. Existing peer review and isolated-check requirements remain enforced. The reference client labels this rule “must not import”. Batch 05 adds declared exports and the workspace/project hierarchy below; future invariant adapters remain separate work.

## Batch 05 policy inheritance and declared exports

The supported deterministic requirement registry is finite: exact case, Vitest suite, required direct dependency, forbidden direct dependency and declared export. `export` accepts `{kind:"export",file:"src/api.ts",name:"Session"}`. It checks an exact, case-sensitive name in the candidate's supported JS/TS module graph. Missing module/graph evidence is `unavailable`; an absent name is `missing`; only an observed name passes. This is a declared-symbol check, not a proof of signature compatibility, runtime behavior, wildcard re-export resolution or support for every language. Those broader analyzers remain separate work.

Test/invariant policies now compose as a union of operator/workspace, organization, project and candidate requirements. There is no child override or allow rule. The optional operator `DUALSTATE_REQUIRED_TEST_INTENTS` is a validated JSON array of at most 16 rules, captured at API startup and inaccessible to client mutation. Organizations keep their owner-managed versioned test policy. Project maintainers use `GET/PUT /api/projects/:project/intent-policy`, with `{version, requirements, confirm:true}`, at most 16 rules and current-role checks. GET includes read-only inherited workspace/organization requirements. Duplicate rules and unsafe paths are rejected. Project changes share the project mutation fence with approval and use compare-and-swap. `/history` retains the last 100 exact versions and actor/time; only current maintainers can read it. The existing workspace SQLite backup includes these additive tables.

`whenChanged` and `whenAffected` continue to restrict applicability to exact changed/affected paths. Every applicable requirement must have passing evidence. Policy contents/versions, candidate revision and current evidence are fingerprinted for approval. Clearing project or candidate rules cannot remove inherited requirements, and a policy change invalidates a previously displayed fingerprint. Operator configuration changes also alter it. The Passport freezes the actual evidence used at approval. Existing organization/candidate file preservation, Git conflict/stale-input checks, required isolated checks and independent peer-review gates still apply.

The reference Integration view exposes **Project Intent Contracts**, read-only inherited rules, a bounded JSON editor for maintainers, audit history and scope-labelled invariant evidence. Deploy an API revision supporting these tables before enabling project policies. Do not roll back to an older binary that does not enforce them while accepting approvals; preserve/export policy and stop approvals during any coordinated rollback.

This completes the locally verifiable acceptance package for deterministic Intent Contracts and organization review policy. Broader binary conflict editing, additional languages and new future invariant adapters remain in the parent integration roadmap. It does not certify heavy interactive runtime workflows or live staging.
