# Preview runtime

The reference client can display sanitized static HTML, CSS and bounded raster images from Git. The optional isolated renderer additionally loads a real React default export with Vite and renders its output with ReactDOM. Supported roots are src/App.tsx, src/App.jsx, App.tsx and App.jsx. The worker supplies its pinned React/Vite versions. Repository package installation, arbitrary framework configuration and browser hydration are outside this renderer's profile.

## Start the isolated renderer

Use Linux with Node 24, Docker and gVisor registered as runsc. Run these commands from the repository after npm ci. Keep Docker access with the operator worker. The API only receives a loopback port and credential.

```bash
docker build -t dualstate-check-runner:local runner
node runner/react/build-image.mjs dualstate-check-runner:local
export DUALSTATE_PREVIEW_IMAGE="$(docker image inspect dualstate-react:local --format '{{.Id}}')"
export DUALSTATE_PREVIEW_TOKEN="$(openssl rand -hex 32)"
node runner/react/broker.mjs
```

Start the authenticated API with that same preview token and port. Use Render React component in Code Studio, the Team gallery or an integration report. Readers can use View shared React output for a previously rendered revision. Changing the selected state head selects a fresh revision. Integration comparisons can use each frozen input and its original stable baseline even after the development states advance.

Each render uses a fresh network-disabled, non-root gVisor container with a read-only root, a bounded writable filesystem, 1 CPU, 768 MiB RAM, 96 processes and a 30-second broker deadline. Output is bounded and sanitized again by the API before it is embedded in an opaque sandboxed frame. The broker and API each limit concurrency to two. The API caches up to 16 outputs for five minutes and rechecks authorization and the target SHA on reads.

POST /api/projects/:project/states/:state/react-preview requires contributor access and a JSON revision. GET with a revision query reads a recent result under reader access. Replace states/:state with integrations/:report or integrations/:report/inputs/:input to render a candidate or frozen input. The stable input uses the literal stable. A stale revision yields 409, a component failure 422 and an unavailable worker 503.

Run the browser and Git integration smoke with:

```bash
npm run build
PLAYWRIGHT_CHROMIUM=/usr/bin/chromium node scripts/smoke-react-preview.mjs "$DUALSTATE_PREVIEW_IMAGE"
```

The smoke generates independent Git states, renders each state and the actual combined candidate, verifies a reader can compare outputs, then exercises stale heads, an exception and immutable inputs. A rendered result establishes component output for the selected revision. Test outcomes and approval evidence are tracked separately.
