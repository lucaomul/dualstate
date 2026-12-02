# DualState

DualState gives a project multiple independent Git-backed development states. Review a proposed edit, inspect the modules it affects, and validate a temporary integration candidate before advancing stable. The workspace runs without AI credentials.

## Local development

Use Node.js 24 and Git. GitHub snapshot import additionally requires Linux and `prlimit` from util-linux. The repository pins Node in `.nvmrc`.

```sh
npm ci
npm run dev
```

Open [the workspace](http://localhost:3000). Create a project in **Sources & Imports**, upload a ZIP, or import a branch by HTTPS GitHub URL. The read-only Git import preserves the source commit SHA and starts managed stable at that commit. Select the optional TypeScript example to start with a contract and a consumer. Create two states, then open a file from one state in **Code Studio**. **Analyze draft** compares the staged change with the state's base. **Accept & save** commits the draft on that state alone. The **Rename or delete** action also previews impact before committing a file operation. Drafts are stored in the current browser and can be discarded in Code Studio. **Integration Sandbox** previews selected states or files against stable. **Alignment Room** shows bounded base, candidate and incoming text for merge conflicts and records proposed resolutions. For supported text conflicts, enter the resolved source in **Integration Sandbox** to build a fresh candidate. Approval updates the managed local `main` ref if the reviewed revisions remain current and supported static checks pass.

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

[Architecture](ARCHITECTURE.md) · [Roadmap](ROADMAP.md) · [Developer handoff](HANDOFF.md) · [Contributing](CONTRIBUTING.md)
