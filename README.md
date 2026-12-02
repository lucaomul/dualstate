# DualState

DualState gives a project multiple independent Git-backed development states. Review a proposed edit, inspect the modules it affects, and validate a temporary integration candidate before advancing stable. The workspace runs without AI credentials.

## Local development

Use Node.js 24 and Git. Public Git snapshot import additionally requires Linux and `prlimit` from util-linux. The repository pins Node in `.nvmrc`.

```sh
npm ci
npm run dev
```

Open [the workspace](http://localhost:3000). Create a project from **Home** or open **Project tools → Sources & Imports** to upload a ZIP or local source folder, or import a public branch by HTTPS GitHub or GitLab URL. The read-only Git import preserves the source commit SHA and starts managed stable at that commit. The TypeScript starter ships a contract and a consumer.

Create a development state, open a file from it in **Code Studio**, and choose **Local draft** or **Shared editing**. Local drafts support paste comparison, revision-checked saves, and deterministic analysis before saving. Shared edits sync and autosave for the selected project, state and file. **Commit shared draft** writes the converged text to that state's Git history. Check **Preview app** for committed HTML, CSS and supported local images and **Run tests** for isolated checks if a runner is configured.

Configure an administrator token to use distinct user accounts. The invitation panel under **Settings** issues expiring codes. Redeem them through **Home → Join project**. Open another browser profile and apply a member credential there to test shared editing and presence. See [the handoff](HANDOFF.md) for a walkthrough.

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
