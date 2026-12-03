# Account controls and organization ownership

A signed-in member can change their display name, claim a unique handle, download a personal account summary and close their account on this DualState installation. Open **Settings → Personal account**. The same controls support local member tokens and verified Supabase users. The shared operator identity has a separate administrative lifecycle.

## How to hand over an organization

1. Open **Team**, select the organization and expand **Organization ownership**. The recipient must already be a member.
2. Disconnect its GitHub installation first. A fixed operator binding requires an operator configuration change. The new owner can authorize their own installation after the handover.
3. Choose the recipient and confirm **Offer ownership**. The offer expires after 24 hours. Both parties can cancel it.
4. In their own session, the recipient opens the same section and confirms **Accept ownership**. The server rechecks the binding, active offer, ownership limit and current owner. One transaction transfers ownership and removes redundant admin grants. Existing project and team grants continue independently.
5. The former owner can leave by closing their account once all their organizations have a new owner.

## API contract

All routes use the existing bearer authentication middleware. Account routes derive identity from the verified principal. Organization privileges and repository grants are separate. JSON errors include a readable message.

| Method and path | Input | Result and authorization |
| --- | --- | --- |
| GET /api/account | None | Current member identity, display name, handle, integer version, ownsOrganization. New profiles start at version 0. |
| PUT /api/account | name, handle, version | Updated profile. Handles are case-insensitive, 3–24 ASCII characters and start with a letter. Duplicate handles and stale versions return 409. |
| GET /api/account/export | None | Attachment containing the caller's profile, memberships, effective project grants, personal Pip memories, connected provider names and current UTC Builder usage. |
| POST /api/account/closure | None | Single-use challenge and expiry, scoped to this actor and identity for five minutes. Organization owners receive 409. |
| DELETE /api/account | challenge, confirmation equal to CLOSE | Revokes access. 200 confirms private cleanup finished. 202 means access was revoked and private cleanup will retry. Anonymous and operator requests have no personal account controls. |
| POST /api/organizations/:org/ownership | recipient member ID | Owner creates or replaces an offer. Returns id, recipient and expiry. |
| GET /api/organizations/:org | None | The existing directory includes the active transfer for its sender and recipient only. |
| POST /api/organizations/:org/ownership/:offer/accept | confirm equal to true | The intended recipient accepts once. An expired, revoked or superseded offer returns 404. A connected GitHub binding returns 409. |
| DELETE /api/organizations/:org/ownership/:offer | None | Sender or recipient cancels the offer. Removal of either member also invalidates the offer. |

## Retention and recovery

Account closure commits the access revocation and a cleanup queue in the access database before erasing private records in the companion, Pip and Builder databases. A failure leaves a retryable task. The service drains pending work on startup and every minute while running. A digest of the closed identity prevents a freshly issued hosted JWT from recreating access. The deployment must retain the revocation ledger when restoring backups.

Closure removes personal Pip notes, personal responses, scheduled tasks, briefing preferences, private assistant conversations, saved provider credentials and Builder usage. Team and direct conversations shared with other people, shared Git revisions, review and audit records retain their attribution. The web client clears its tab session and removes the departing user's Code Studio and shared editing drafts from this browser where the storage APIs allow. Other devices or browser profiles may still hold offline copies.

The JSON download is a personal summary. Private chat transcripts, repository contents, shared history and browser drafts are outside its scope. Closing a workspace account does not delete the upstream Supabase Auth, GitHub or BYOK provider account. Administrator recovery, erasure from backups and provider-side deletion require an operator retention policy before external onboarding. Staging hosted identity and mail flows still require real configuration.

## Reproduce

Run the standard installation and build from the repository root. The API tests use temporary SQLite stores, Git projects and locally signed ES256 credentials. The browser journey uses two independently authenticated Chromium contexts, exercises the ownership handover, opens the real downloaded file and checks that the other member retains project access.

```sh
npm ci
npm run build
npx vitest run apps/api/src/account-controls.test.ts
npx playwright test tests/account-controls.spec.ts
```

[Desktop Settings screenshot from the two-member Chromium journey](screenshots/review/personal-account.png)
