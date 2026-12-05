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

## Interactive Vite and Chromium profile

The separate live worker runs both Vite and a sandboxed Chromium inside one network-disabled gVisor container per session. The reference client receives JPEG frames and forwards bounded pointer, text, navigation-key and scroll input. Application JavaScript runs entirely inside the disposable sandbox. This profile needs a Linux Docker host with runsc and enough capacity for up to two 1.25 GiB sessions. Building the trusted image needs Debian package connectivity for Chromium. Runtime dependency downloads and project lifecycle scripts are disabled. Keep the two worker tokens and images distinct.

```bash
node runner/live/build.mjs dualstate-react:local
export DUALSTATE_LIVE_IMAGE="$(docker image inspect dualstate-live:local --format '{{.Id}}')"
export DUALSTATE_LIVE_TOKEN="$(openssl rand -hex 32)"
node runner/live/broker.mjs
```

Set the same live token on the authenticated API. The default loopback port is 3318. In Code Studio, Team or Integration, choose Start interactive preview. Click inside the app, send keyboard input, choose a viewport and expand runtime diagnostics. Stop closes the container. A session expires after three minutes and the broker also reclaims idle sessions. Session controls are bound to the initiating contributor and project. A reader can inspect a previously shared server render.

A project index.html or a supported React App is the entry. For the managed React entry, editing that component triggers a real Vite hot update. Other changes refresh the page from the new archive. A new component identity may reset component state. Only committed changes are synchronized. Source inspection instruments intrinsic JSX in local JSX/TSX modules. Selecting an element resolves its recorded token, then the API verifies the source blob against the chosen Git tree before returning the line. This identifies a source hint for the element or its nearest mapped ancestor. Libraries, generated DOM and unsupported transforms can return no location. A repository controls its own UI. Rendered content and console messages cannot serve as validation or approval evidence.

Run the live regression after building the web app and image:

```bash
PLAYWRIGHT_CHROMIUM=/usr/bin/chromium node scripts/smoke-live-browser.mjs "$DUALSTATE_LIVE_IMAGE"
```

POST a revision to the same state, candidate or frozen-input path ending in /live-preview. The result gives a session ID, expiry and first frame. POST /api/projects/:project/live-sessions/:session with revision and a bounded action, POST /sync with previous and revision to replace files from the same authorized target, or DELETE the session. HTTP 403 denies insufficient roles, 404 hides unrelated sessions, 409 reports revision mismatches and 429 reports capacity. Renderer and interactive browser availability are advertised separately in application-preview/runtime.

The same runtime contracts accept a reachable historical checkpoint. A contributor can retain its sanitized server-rendered output for later viewing while the worker is disconnected. Interactive browser processes are ephemeral. [Historical preview contracts](REVIEW_WORKBENCH.md)

## Daily interactive start allowance

Set `DUALSTATE_LIVE_STARTS_PER_DAY` to an integer from 1 to 100000 in the API environment. Leaving it unset keeps the existing worker concurrency and lifetime limits. A configured allowance is shared by all projects that belong to the same organization. Each standalone project uses its own allowance. The API resolves ownership through the membership database. A browser cannot select a billing scope. Team members never receive another project's usage history.

The API checks the allowance before archiving and atomically counts a start immediately before dispatching the authorized revision to the live broker. A build or worker failure after dispatch consumes one start because it already requested worker resources. Invalid inputs, stale revisions, unauthorized requests and API concurrency rejections before dispatch consume none. Frames, clicks, HMR updates and a reload of an existing session use the existing allocation. Stopping or restarting the API preserves counts. Starting again after stopping the preview consumes another start. The capacity resets at 00:00 UTC. The next dispatch on a later day removes old rows.

`GET .../application-preview/runtime` includes `liveStartsPerDay` alongside `liveBrowser` when the worker and allowance apply to the caller. An exhausted allowance returns HTTP 429. The reference client displays the configured allowance and the actual reset message. This counts dispatches to the live browser only. Candidate test runs, static renders and third-party invoices have independent accounting.

## Builder proposal to interactive preview

Open **Review draft in Code Studio** on a Builder response to see the proposed replacement diff beside the committed application. Starting the isolated browser is explicit. Analyze the draft and choose **Accept & save** to create a commit in the selected development state. The live pane keeps its session while the runtime capability refreshes and syncs to the saved revision. Its badge continues to show the revision actually rendered during the update. Compatible managed React entries use Vite HMR. Other supported changes may require an in-session reload.

The isolated smoke script drives the reference UI through an authenticated OpenAI-compatible provider fixture, draft review, commit, and HMR in a real gVisor Chromium session. Native provider credentials are only needed for a live vendor round trip.


## Interactive recovery and diagnostics

The live broker reports distinct startup, synchronization, timeout and missing-entry failures. The API maps recognized codes to fixed descriptions. It leaves raw worker errors, stack traces and operator details behind the worker boundary. Bounded warning and error messages from the running application stay visible in the authenticated session at the rendered revision.

**Restart live browser** stops the current session and starts a fresh browser for the selected revision. Like a new start, a restart consumes a start from a configured daily allowance. Use **Reload app** to reload inside the existing browser without a new start.

The revision-scoped application runtime endpoint and Integration Passport expose
`manifestDiagnostic` when root Vite manifest detection returns `unsupported`.
Values are `missing`, `not_regular`, `too_large` (over 64 KiB), `invalid`
(JSON or dependency schema), and `vite_not_declared`. The separate static HTML
and managed renderer capability fields describe their respective preview paths.

Interactive start and synchronization recheck the selected Git target and current
access after the broker returns. A late live-state frame returns 409. An explicit
historical input or checkpoint keeps its frozen revision. A known worker allocation
is stopped when its initial frame is invalid or a dispatched synchronization leaves
the applied revision uncertain. A busy broker refusal leaves the session available
for retry. An action completed after its session was stopped cannot return a frame.
