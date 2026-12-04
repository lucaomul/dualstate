# Confirmed features and work ownership

Open **Team → Feature map and work ownership** in a project. Contributors can inspect the technical signals at a selected stable or development revision, choose up to eight files and confirm a feature name. Names come from project members. The discovery engine detects supported entry points, routes, configuration and tests. A repository with no supported signals shows an empty state.

Members can open the captured version of a file from the feature card. The API checks that the commit is reachable from that project state and returns the file at that commit. The inline preview shows up to 16,000 characters. A maintainer can rename a feature using its current version. The evidence stays bound to the originally confirmed revision.

To work independently, select a development state and choose **Claim work in this state**. The server checks the current head, the selected path's presence and the authenticated contributor's membership while holding the project mutation guard. It creates a Coordinator work item with the immutable claim revision. A repeated claim returns the existing active item. A feature can have no assignee. Two open items targeting the same file feed Pip’s coordination warning for possible duplicate work. Actual source changes and Git conflicts have separate evidence. Completing the Coordinator item updates the feature card.

Maintainers can assign confirmed work to a current project contributor on a selected state and revision. The assignment is open until the contributor claims the same state and path. Claiming starts that existing work item and preserves its original revision. The project roster is filtered to contributors and maintainers for this action. The server verifies both permissions again when saving the request.

The assigned contributor or a maintainer can update the linked work item in Coordinator. The original state, path and assignee stay fixed so the claim remains attached to its evidence. For a different target or assignee, record a decision on the old item and create new work from the feature map. A maintainer can close an item whose assignee has left the project.

## Client contract

| Endpoint | Access and behavior |
| --- | --- |
| GET /api/projects/:project/features | Reader. Returns confirmed features, source evidence and linked work. |
| GET /api/projects/:project/states/:state/repository-profile?revision=SHA | Reader. Requests the exact current state or stable revision. |
| GET /api/projects/:project/states/:state/file-version?revision=SHA&path=PATH | Reader. Retrieves the historical file from a reachable commit, including stable history. |
| POST /api/projects/:project/features | Contributor. Accepts name, state, revision and paths. The server derives the signal kinds and caller identity. |
| PATCH /api/projects/:project/features/:feature | Maintainer. Accepts name and current version. Duplicate names and stale versions return 409. |
| GET /api/projects/:project/features/assignees | Maintainer. Lists named project contributors eligible for assignment. |
| POST /api/projects/:project/features/:feature/work | Contributor can self-claim with state, revision, path and feature version. An optional assignee UUID requires maintainer permission when targeting another user. |
| GET /api/projects/:project/pip | Existing project API. Related work items and overlap findings include the real target and claim evidence. |
| PUT /api/projects/:project/pip/tasks/:task | Existing Coordinator update with an `updatedAt` concurrency check. A feature-linked task allows updates by its assignee or a maintainer. A change to its path, state or assignee returns 409. |

Feature metadata is persisted alongside Coordinator tasks in the existing Pip SQLite database. The per-project limit is 100 confirmed features. Signal discovery runs on demand and is cached in the reference client per project, actor, state and exact revision. A feature can link several source files. The work claim starts with one implementation target. Automatic classification of business features, arbitrary repository-wide semantic clustering and bulk assignment are outside this milestone.

[Desktop feature map from the two-contributor browser journey](screenshots/review/feature-ownership.png)

## Feature State Radar

Expand **State Radar** on a confirmed feature to see existing Pip comparisons whose evidence references a confirmed path. The card includes affected files, both development revisions and a link to the current comparison. Findings cover potential overlap, shared symbols and dependencies. Current report coverage shows how many changed states have completed static analysis.

`GET /api/projects/:project/features/radar` requires project reader access. It returns `FeatureRadar` with bounded evidence grouped by feature ID and project-wide static report coverage. Membership is checked again after loading project evidence. Paths match by exact repository-relative name. This uses the existing Pip snapshot limits and the latest reports, so an empty result reflects the available evidence. The comparison link opens the live view and is disabled when the loaded state heads differ from the evidence.

## From claimed work to code and Builder

A claim on an active state links to that target in Code Studio. A contributor can also open a private Builder conversation from their own open claim. The conversation uses the current state head and pre-fills the confirmed target. It starts as a planning request. The contributor can opt into a replacement draft and explicitly send to their connected provider. Existing Builder membership, conversation privacy, revision validation, usage limits and human-reviewed draft application apply.

The reference client uses the existing `POST /api/projects/:project/spaces` with `kind: "assistant"`, the development state and the expected revision. It navigates to the returned room and keeps the unsent prompt in memory. Reloading retains the room and sent messages. The unsent prefill lasts for the current client session.
