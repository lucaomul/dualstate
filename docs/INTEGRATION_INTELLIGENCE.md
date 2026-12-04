# Integration intelligence

For a published candidate, the Passport can carry up to six explicitly shared GitHub observations. Show the commit, page and observation time next to each count. Required worker check results and local approval remain separate fields. Older Passport downloads can omit `publicationEvidence`. [Shared evidence format and retention](GITHUB_INTEGRATION_DESIGN.md#sharing-github-evidence-with-project-readers)

A candidate comes from combining selected worktree revisions in an isolated Git worktree. The report retains the inputs, stable base, change paths, real conflicts and scoped static impact. Existing conflict resolution creates a new linked report and the normal validation process applies again.

Passport v1 makes that evidence exportable. It records current input heads separately from reviewed SHAs and gives distinct states for unavailable, not requested and recorded isolated checks. A passing check required by policy is captured with profile, ID and timestamps at approval. If the run rows are later hidden by a deployment profile change, the approval evidence remains attributable. Pre-existing records can show missing approval snapshots. The Passport is an operational observation and does not provide a signed attestation.

Pip marks downstream and overlapping work as potential impacts. Compiler diagnostics and runner outcomes are reported separately. An empty diagnostics list only means the supported analysis found no new diagnostics. Merged appearance is available for supported static entries. The API does not assert runtime compatibility.

Candidate file-preservation constraints, bounded combinations, historical checkpoints and saved renders are implemented. The supported live worker can trace selected JSX elements to source. Organization-wide constraints and provenance for other frameworks remain open. [Review workbench](REVIEW_WORKBENCH.md) [Frontend contract](FRONTEND_BACKEND_CONTRACT.md)

## Independent maintainer approval

Set `DUALSTATE_REQUIRE_PEER_REVIEW=1` on an authenticated deployment to require a positive review from a different named maintainer. At approval, the server rechecks current project roles and the exact candidate revision. A current maintainer request for changes blocks approval until the feedback changes or the team creates a fresh candidate. A lost maintainer grant removes the review from eligibility. Existing check and revision gates still apply. The deployment defaults to advisory feedback.

The authenticated `GET .../integrations/:report/checks` response can include `peerReview.status` with `needs_reviewer`, `changes_requested` or `ready`. Eligibility depends on the viewer. Integration Sandbox shows this gate and permits maintainers to submit feedback there. Approved Passports retain the independent review at `approval.peerReview`, even if the reviewer later changes roles.

## Organization-wide Intent Contracts

An organization owner can preserve up to 16 exact Git paths across the organization's projects. Use **Team → Organization Intent Contracts** or `PUT /api/organizations/:org/intent-policy` with `{version, paths, confirm: true}`. Organization members can read the policy with GET. Each mutation carries the current policy version. Order-only changes preserve the version.

Integration evaluates each protected path against the candidate's frozen stable tree. Existing files must retain both Git blob ID and file mode. A path absent from stable is listed as absent and does not block the candidate. Existing candidate-specific contracts apply independently. Pip reports confirmed changed paths without a model call. Approval rechecks current policy and saves exact policy, base, candidate and per-file evidence in the Passport. Later policy changes leave historical evidence intact.

This policy verifies files, not arbitrary business assertions or runtime guarantees. Project-specific test-backed invariants remain separate work.

## Forbidden direct dependency invariant

Test Intent Contracts also accept `{kind:"no_dependency",file:"public.ts",name:"private.ts"}`. The exact candidate's resolved module graph must contain the source module and must not contain the direct source-to-target edge. An absent source or missing graph is `unavailable`, never a pass; a forbidden edge is `failed`. This does not claim transitive isolation, dynamic-import completeness or runtime access enforcement.

The rule works in candidate requirements and the existing owner-managed organization policy. Organization rules remain inherited even when a maintainer clears candidate-local requirements. Policy version and current evidence remain part of the approval fingerprint and Passport. Existing peer review and isolated-check requirements remain enforced. The reference client labels this rule “must not import”. Additional invariant adapters and broader policy hierarchies remain open.
