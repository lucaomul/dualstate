# Pip development companion

Pip evaluates existing project evidence and surfaces findings in a project-scoped companion or in **Project tools → Coordinator**. It uses no model provider, API key, or external service.

## Evidence and rules

`apps/api/src/pip-rules.ts` evaluates a bounded snapshot. `GET /api/projects/:project/pip` assembles it from Git state refs and changes, completed impact reports for the exact state heads, existing integration records, exact candidate check results, the authorized project roster and the recent activity timeline. Records label the source, project, revision where applicable, entity and observation time. Git paths and exported AST declarations can show overlap. A dependency finding states when the current consuming branch could not be independently verified. An overlap is a potential conflict. Unresolved merge paths come from actual Git integration output.

| Rule | Evidence and result |
| --- | --- |
| PIP-OVERLAP-001 | Both unarchived states changed the same path. Warning. |
| PIP-OVERLAP-002 | Both states modified the same exported declaration at the same path according to their current impact reports. Warning. |
| PIP-DEPENDENCY-001 | An export change or removal and a directly dependent path changed in another state. Warning. |
| PIP-INTEGRATION-001 | Current candidate report records unresolved Git conflicts. Blocker. |
| PIP-STATIC-001 | Current candidate has new supported static diagnostics. Blocker. |
| PIP-TEST-001 / 002 | Exact-revision stage failure, or required checks with no passing current result. The failed stage is a warning when checks are optional. |
| PIP-REVIEW-001 | A clean supported candidate awaits explicit approval. Blocker. |
| PIP-STALENESS-001 | Stable or a recorded state revision has changed. Warning. |
| PIP-INTEGRATION-002 | The approval record corresponds to managed stable. Information. |
| PIP-TASK-001 | Open work items refer to the same exact path. Warning. |
| PIP-SCOPE-001 | One or more open work items fall outside the active milestone. Suggestion. |

Rule IDs and versions make findings explainable. IDs are derived from the project, rule version and material selection. Repeated reads and timestamps do not create a new warning. A stronger exported-symbol finding can replace a broad path-overlap warning when enough evidence arrives. Selection of another report filters integration commands to that report. Pip’s blocker labels describe existing approval gates. The integration service still owns and enforces the gates.

## Use Pip

Open a project and select the Pip button in the lower-right corner. Type a supported phrase or choose a suggested command. Commands cover problems, blockers, conflicts, failed checks, reviews, overlapping work, work items, and activity since the browser’s last explicit activity view. Unknown phrases offer the supported options. Open the evidence for the revisions and paths involved. An integration or comparison action opens the real target page.

Everyone with project access can read evidence and record their own acknowledgement or dismissal. Required blockers can be acknowledged and remain visible. Dismissing a finding never changes Git, checks or the underlying report. Quiet mode suppresses proactive alerts. Personality and reduced character motion are independent browser preferences. Existing project editors can create and revise work items, assign members, start a milestone, add dependencies and record completion criteria, decisions and GitHub pull request links. A milestone can complete when its work is closed or reassigned.

`PipStore` owns the work items, milestones and a scoped audit in `pip.sqlite`. It validates update versions and prevents dependency cycles. Nonmembers can neither read nor write project records. Reader writes are limited to their own finding responses. Recent shared work changes and the viewer’s own finding responses appear in Pip history. Offline backups include this database.

## Personality, assets and performance

The lazy-loaded `Pip.tsx` renderer uses the versioned templates and command registry in `pip-dialogue.ts`. Template variants use a stable hash of finding ID and catalog version. Serious blockers use the factual conclusion. Filenames, usernames and work-item text render as text. Real conflicts, failed checks and new static errors outrank pending reviews and celebration. With no issue, loading, review interaction, completed integration and idle determine the expression. No timer delays a computed result. The renderer supports approved pose replacements, system reduced-motion settings and a manual animation preference.

The supplied reference board is preserved unchanged in the [design archive](design/pip/pip-approved-reference.png). The typed manifest maps eleven expressions to ten optimized starter head crops. Idle uses the happy pose and briefly switches to the supplied sleepy pose to blink. CSS handles floating, pose transitions, and notification entrances. OS reduced-motion, manual reduced-motion, and Quiet mode suppress these animations. Quiet mode also suppresses proactive notifications. The artwork contains no full-body animation or dedicated eyelid frames and may show original crop artifacts. See [the pose directory](apps/web/src/assets/pip/README.md) for reproduction and replacement instructions.

Pip consumes existing analysis and never reruns it for a command. It evaluates at most 12 states, 30 integration reports, 100 work items and 150 returned findings. Inputs are exact Git revisions and previously materialized analysis. The client debounces project event invalidation, shares a query per project identity, and polls as a fallback. With the panel closed, background checks are limited to Workspace and Integration. Proactive notices appear for new blockers in the active panel context and are deduplicated and cooled down within the mounted companion.

## Operating limits

- No individual test count or raw test logs enter Pip because the runner reports stage outcomes. A successfully approved integration is never presented as proof of all tests passing.
- Work-item paths are explicit. The engine does not infer duplicate intent from task titles, or prove that overlapping files will conflict. Only one milestone can be active and each work item has at most one explicit prerequisite.
- The handover uses the latest 25 authorized project activity records and a browser-local cursor; it is not a cross-device inbox.
- Provider-side GitHub review signals, live Vite diagnostics, a full character animation asset set, and integrations with external planning tools remain open.
