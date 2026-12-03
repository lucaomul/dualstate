# DualState

The Team view links confirmed features to actual source revisions, independent state ownership and Pip Coordinator work. [Feature map and API](docs/FEATURE_OWNERSHIP.md)

Named users can manage a versioned profile, export their personal summary and close local access. Organization owners can offer a confirmed handover to an existing member. [Account contracts, retention and recovery](docs/ACCOUNT_CONTROLS.md)

The continuation from `139f504` adds team-owned projects, GitHub device authorization, private Builder conversations, scoped BYOK, reviewed proposals and constrained candidates. [Current setup, access rules and API changes](docs/TEAM_WORKSPACES.md)


DualState gives a project multiple independent Git-backed development states. Review a proposed edit, inspect the modules it affects, and validate a temporary integration candidate before advancing stable. The workspace runs without AI credentials.

From Integration, simulate an ordered combination of states. From Activity, open an earlier checkpoint and compare it with the current application. Builder supports project discussions, private member messages and optional private model conversations. [Review workbench and account setup](docs/REVIEW_WORKBENCH.md)

## Local development

Use Node.js 24 and Git. Remote Git import and publication require Linux and `prlimit` from util-linux. The repository pins Node in `.nvmrc`.

```sh
npm ci
npm run dev
```

Open [the workspace](http://localhost:3000). Create a project from **Home** or open **Project tools → Sources & Imports** to upload a ZIP or local source folder, or import a public branch by HTTPS GitHub or GitLab URL. The read-only Git import preserves the source commit SHA and starts managed stable at that commit. The TypeScript starter ships a contract and a consumer.

Create a development state, open a file from it in **Code Studio**, and choose **Local draft** or **Shared editing**. Local drafts support paste comparison, revision-checked saves, and deterministic analysis before saving. Shared edits sync and autosave for the selected project, state and file. **Commit shared draft** writes the converged text to that state's Git history. Check **Preview app** for committed HTML, CSS and supported local images and **Run tests** for isolated checks if a runner is configured.

Configure an administrator token to use distinct user accounts. The invitation panel under **Settings** issues expiring codes. Redeem them through **Home → Join project**. Open another browser profile and apply a member credential there to test shared editing and presence. See [the handoff](HANDOFF.md) for a walkthrough.

### Connect GitHub

1. Create a GitHub App in your account or organization settings. Make it private and give it **Contents: Read-only**. GitHub provides **Metadata: Read-only** automatically. Install it with **Only select repositories** and choose the repositories to grant.
2. Generate an App private key. Store the PEM outside the source tree as a read-only secret readable by the API process. Set `DUALSTATE_TOKEN`, `DUALSTATE_GITHUB_APP_ID`, `DUALSTATE_GITHUB_INSTALLATION_ID` and `DUALSTATE_GITHUB_PRIVATE_KEY_FILE`. The installation ID appears in the installation settings URL. For a container, mount the PEM read-only and supply its path inside the container. The standard Compose file starts with GitHub disabled. Allow HTTPS egress to api.github.com and github.com. On a network that requires an approved proxy, enable Node’s environment proxy support with `NODE_USE_ENV_PROXY=1` and keep certificate validation enabled.
3. Restart the API. Sign in as the workspace administrator and open **Sources & Imports → Git repository → Choose GitHub repository**. Pick a repository and branch, then **Import selected branch**. The procedure is the same for authorized private repositories. DualState project members can read the imported private source once you grant them project access.
4. Open **Projects → GitHub synchronization → Fetch and compare**. Review the file diff and recent GitHub commits. **Open fetched revision** creates a new local development state. The original source branch is fixed for the linked project. To work from another remote branch, import it separately.
5. For optional publication, grant **Contents: Read and write** and **Pull requests: Read and write** to the App, approve the new installation permissions, then set `DUALSTATE_GITHUB_ALLOW_PUBLISH=1` on the API. After approving the exact candidate locally, use **Publish GitHub pull request** and confirm. The App writes a new `dualstate/review-<id>` branch and opens or recovers its pull request. Open the PR in GitHub to see current checks and reviews and complete the merge there.
6. For push notices, enable the App webhook with **Push** events and use your public HTTPS API URL ending in `/api/github/webhooks`. Configure the same distinct high-entropy secret in GitHub and `DUALSTATE_GITHUB_WEBHOOK_SECRET`. If you skip webhooks, use **Fetch and compare** on demand. Disconnecting a project removes its local synchronization link. To revoke provider access, remove the repository from the installation or uninstall the App in GitHub.

### Preview and checks

Use **Code**, **Preview** or **Split** in Code Studio. Split has a keyboard-adjustable width control on desktop. Compare two committed revisions and choose desktop, tablet or phone viewport widths. Shared edits appear in the preview after a collaborator selects **Commit shared draft**. Integration Sandbox can preview the committed candidate alongside stable.

A configured offline React/Vite worker can render the committed application, accept interactive browser input and hot-update supported changes. The availability panel reports when the worker or dependency profile is missing. [Isolated live runtime](docs/LIVE_PREVIEW_RUNTIME.md) Use the existing isolated checks for a supported build or test profile. The [runner guide](runner/README.md) lists its lockfile, cache, image and script requirements.

### Pip and Coordinator

Open a project and select **Pip** to inspect overlapping changes, conflicts, check failures or recent activity. Use **Project tools → Coordinator** for milestones, accountable owners, state-linked work items and dependency tracking. Pip reads existing project evidence without AI credentials. See [Pip’s rules and asset requirements](PIP.md).

### Review and navigation

- Press **Ctrl+K** or **Cmd+K** to open pages and look up files on the selected state. Code Studio links can be reloaded and shared with users who already have workspace access.
- Use **Restore previous version** in Code Studio to stage historical source for diff and impact review. Saving creates a new state commit.
- Select an impact node to inspect its dependencies and consumers. Open the source from the inspector when you want to switch to Code Studio.
- Press **Ctrl+S** or **Cmd+S** inside the editor to analyze an unreviewed draft. After review, the same shortcut saves the draft to its state.
- Reorder the states in Integration Sandbox to control merge order. Review the candidate’s per-file Git diff before opening approval. For conflicted files, choose a Git stage, remove the file, or enter replacement text when a bounded text version is available. If an isolated runner is configured, request checks of the exact candidate before approval.
- If stable has advanced, preview a rebase from **Independent States**. Resolve conflicts one stopped commit at a time. Open the clean replay as a new state that preserves the source state and stable.

```sh
npm run lint
npm run typecheck
npm test
npm run build
npx playwright install chromium
npm run test:e2e
node scripts/benchmark.ts
```

If Chromium is already installed, set `PLAYWRIGHT_CHROMIUM` to its executable in place of downloading it.

### Additional verification

Use `DUALSTATE_E2E_BROWSER=firefox` or `DUALSTATE_E2E_BROWSER=webkit` with that Playwright browser installed. GitHub Actions also lets you select the browser for a manually dispatched check.

The [runner guide](runner/README.md) covers setting up real candidate checks and testing the approval gate with gVisor. The [operations guide](OPERATIONS.md) covers project roles, monitoring, and an offline backup and restore drill.

## Production build and deployment

`npm run build` builds the API and SPA separately. To serve both from the built API:

```sh
DUALSTATE_WEB_ROOT=../web/dist npm run start -w @dualstate/api
```

The packaged server listens on loopback by default. See [.env.example](.env.example) for supported environment variables. Node does not automatically load this example file.

For Docker Compose, securely set `DUALSTATE_TOKEN` to a high-entropy secret of at least 24 characters in your shell or a private `.env` file, then run `docker compose up --build`. Open [the packaged workspace](http://localhost:3001) and enter the token under **Settings → Workspace access**. The named volume stores the database and repositories. Keep the port local or put the service behind an authenticated TLS proxy on a trusted network. Deploy a single API instance per data directory. Back up the entire volume while the server is stopped. If your environment supplies a trusted private registry CA for HTTPS, pass the certificate file as a BuildKit secret before starting Compose:

```sh
docker build --secret "id=npm_ca,src=$CODEX_PROXY_CERT" -t dualstate:local .
docker compose up --no-build
```

See [SECURITY.md](SECURITY.md) for deployment boundaries.

[Design system](DESIGN_SYSTEM.md) · [Architecture](ARCHITECTURE.md) · [Roadmap](ROADMAP.md) · [Developer handoff](HANDOFF.md) · [Contributing](CONTRIBUTING.md)
