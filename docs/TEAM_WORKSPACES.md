# Team workspaces, Builder and review

The continuation branch builds on `139f504`. The reference client includes Team and Builder in the main navigation. Start with Node 24, `npm ci`, `npm run build` and `npm run dev`. Use authenticated local mode or a configured Supabase issuer. Use separate signed-in identities for separate people. A shared operator token represents a single account.

## Team access

Open Team, create an organization and issue an invitation. Share the one-use code privately with a signed-in teammate. Codes expire in 24 hours. An owner can delegate organization administrators, who can invite members, manage teams, create projects and grant team access to projects. Organization management itself grants no source access. Assign the owner and teammates to a team and grant that team the appropriate role. Readers inspect work. Contributors edit and run supported previews. Maintainers review and approve integrations. The strongest active team grant applies. The trusted workspace operator retains its workspace-wide privileges.

The API stores organization membership, team grants and project ownership in access.sqlite. Incoming Supabase users get local member IDs after authorized onboarding. Team and project access are recomputed by the existing authorization service. Existing personal projects keep their grants. The Team gallery uses the selected project and real state owners, head revisions and presence sessions.

## GitHub

Two installation workflows are supported. An operator can supply DUALSTATE_INSTALLATIONS_FILE with an array of objects containing organization (UUID), appId (string), installationId (number), privateKeyFile, and optionally webhookSecretFile. Files are read server-side. The global legacy installation remains available for operator projects.

For self-service onboarding, configure DUALSTATE_CONNECT_APP_ID, DUALSTATE_CONNECT_CLIENT_ID, DUALSTATE_CONNECT_APP_SLUG and DUALSTATE_CONNECT_PRIVATE_KEY_FILE, enable Device Flow in the GitHub App settings and install it on selected repositories. Grant contents read. Verifying ownership of a GitHub organization also needs organization Members read. Enable pull requests write and contents write only for an operator-enabled publication workflow. In Team, the DualState organization owner opens the installation link, starts device authorization, enters the displayed code on GitHub, chooses an installation and confirms the binding. Account and organization ownership are verified with GitHub. Code exchange and user tokens stay in process memory for the authorization window. Restarting cancels outstanding authorizations. Only installation metadata is persisted in installations.sqlite.

Select an authorized repository and branch in Team. Grant a team project access. The organization owner with maintainer access can use the project fetch, comparison and reviewed PR publication controls. Disconnecting a self-service binding disables further installation operations in DualState. Uninstalling or revoking the GitHub App itself is a separate action on GitHub. Signed webhook routing is available for operator-bound installations. The self-service path uses explicit fetch and PR refresh.

## Builder and collaboration

In a project, create a development state, open Builder and choose a team discussion or a private assistant conversation. Discussions accept revision-linked messages and optional file references. Choose a project member to mention. Their inbox opens the discussion. Read permission applies again on every retrieval.

Set DUALSTATE_BUILDER_KEY to a separately stored, base64-encoded 32-byte random key, for example generated with `openssl rand -base64 32`. In a private conversation connect a personal provider, select a model from its catalog and enter a request. OpenAI, OpenRouter, Anthropic Messages and Google Gemini have server-side adapters. Provider availability, model support, rate limits and charges depend on the account. The application stores personal provider keys with AES-256-GCM and authenticated identity/provider scope. Back up the master key separately from the data root. Reconnect a provider to replace its credential or disconnect it to delete the credential. There is no master-key rewrap utility.

The sender explicitly chooses the file and whether to share a bounded sample of current completed impact analysis. Recorded tool messages describe those actual reads. Provider responses stream over authenticated SSE with persisted history and polling fallback. Each user has one active run, the process has four slots, and each response has a 60-second deadline. Disconnecting the provider, losing contributor access or cancelling stops an active request. Restart marks interrupted responses accordingly. No repository shell or model-selected write tool exists. Review a proposed replacement in Code Studio, inspect and analyze the draft, then accept the save. Existing drafts and newer state heads are protected.

## Review and Pip

A maintainer can add a file-preservation requirement to an open candidate. Choose an existing stable file and record the reason. The backend compares its mode and Git object ID at the two immutable revisions. Changing or removing that file blocks approval of this candidate. This requirement applies to the selected report. Separate reports have their own requirements. The Passport and Pip expose the recorded evidence. Fix with Pip opens a private Builder draft for findings with a supported file and state. A user must authorize sending context and accepting any code change.

## Additive endpoints

All routes start at /api. Existing Git mutation, check, approval and publication contracts still apply.

| Route | Request or result |
| --- | --- |
| GET /organizations, POST /organizations | List own organizations or create one with name and optional displayName |
| POST /organizations/join | Redeem code under the signed identity |
| GET /organizations/:org | Role-filtered people, teams, grants, available projects and active invites |
| POST /organizations/:org/invitations, DELETE /organizations/:org/invitations/:id | Issue or revoke a one-use invitation |
| PUT /organizations/:org/members/:actor/administrator, DELETE /organizations/:org/members/:actor | Delegate administration with enabled, or remove a member |
| POST /organizations/:org/teams, PUT /organizations/:org/teams/:team/members | Create a named team or change assignment using actor and enabled |
| POST /organizations/:org/projects, PUT /organizations/:org/teams/:team/projects/:project | Create a project or set role to reader, contributor, maintainer or null |
| GET /organizations/:org/github, GET …/repositories, GET …/repositories/:id/branches, POST …/import | Binding status, paginated choices or import by repository ID, branch and name |
| POST …/github/device, POST …/device/:id/poll, GET …/device/:id/installations, POST …/device/:id/bind | Begin authorization, respect retryAfter, list installations, bind an exact installation and page |
| DELETE …/github/device/:id, DELETE …/github/binding | Cancel authorization or disconnect self-service binding |
| GET /projects/:project/github/capabilities | canManage and publish for the current identity and project |
| GET /builder/providers, PUT or DELETE /builder/providers/:provider, GET …/:provider/models | Vault availability, personal connections, verification, deletion and model list |
| GET or POST /projects/:project/spaces | List accessible rooms or create with title, kind, state, revision |
| GET …/spaces/people, GET …/spaces/mentions | Mentionable project members and the current user's mentions |
| GET …/spaces/:room, POST …/:room/messages, GET …/:room/live, POST …/:room/cancel | Read paginated history, post, subscribe to private response chunks or cancel. Use before to page back |
| POST /projects/:project/integrations/:report/intents | Maintainer submits candidate, stable path and description. Results appear in report and Passport |

The runtime uses local SQLite and one exclusive data root. Private conversations contain source or model output in plaintext on disk. Protect the volume and backups. Test live credentials in staging before onboarding customers.

## Channels and direct messages

Open Team for the whole-organization channel or assigned team channels, and Builder for two-person conversations about a specific project revision. A project grant and an organization or team assignment are independent. Server-side audience checks apply to threads, replies and mentions. [Channel contracts, limits and tested workflows](REVIEW_WORKBENCH.md)

### Recovering a provider attempt

Assistant messages can carry an optional `attempt` field with the model, draft mode and static-impact option. A failed, cancelled or interrupted attempt also supplies its original request inside the same private conversation. Older messages lack this metadata. **Prepare retry** restores the original request, source path and options for review. The previous revision remains the expected revision on resend and a changed state returns 409. A user can clear the retry and prepare a fresh request against the current state. Preparing a retry consumes no provider request. Explicit sends still use the current authorization, provider connection and request budget.

## Organization review policy

The organization owner can require a second active project maintainer to review every integration candidate in the organization. Members can read the policy with `GET /api/organizations/:org/review-policy`. The owner changes it with `PUT` at the same path using `{version, requirePeerReview, confirm: true}`. Owners and delegated administrators can inspect the most recent 100 changes at `GET …/review-policy/history`. Organization policy cannot disable the workspace-wide setting.

The check status and Pip use the effective policy. Approval rechecks it against the current candidate and roles, including candidates created before a policy change. Completed approvals retain the governing policy version and the exact peer review in their Passport. Settings changes apply to future approvals and preserve the historical evidence.
