# Isolated candidate checks

The API creates an immutable job for the selected Git candidate. A separate controller leases the job, downloads a checksummed tar of the candidate's committed regular files, starts the trusted check image with gVisor, and submits the exit outcome. The API does no check execution and needs no Docker access.

## Prepare a runner

Install Node.js 24 and Docker with the gVisor runtime registered as `runsc` on a dedicated Linux runner host. Use a private HTTPS route from the controller to the DualState API. For loopback testing, the controller also accepts HTTP on a loopback address.

Build the trusted profile image on the runner host and get its immutable ID:

```sh
docker build -t dualstate-check-runner:local runner
docker image inspect --format '{{.Id}}' dualstate-check-runner:local
```

Set `DUALSTATE_CHECK_PROFILE` to that image ID on the API and the controller. A locally installed `repository@sha256:…` also works. Generate and securely set the same high-entropy `DUALSTATE_RUNNER_TOKEN` on both services. Use a different value for the workspace administrator token. Set `DUALSTATE_RUNNER_URL` on the controller to the API's HTTPS origin. Start it with:

```sh
node runner/worker.mjs
```

Run it under your normal service supervisor. `--once` handles at most one claim for diagnostics. A missing runtime or image causes startup to fail. The controller uses `--pull never`; deploy the trusted image before starting it.

In **Integration Sandbox**, build a candidate, choose **Run isolated checks**, and review the result for that candidate. Set `DUALSTATE_REQUIRE_CHECKS=1` on the API to require a passing check of the same candidate and profile before stable can advance. Static diagnostics, source revisions, and explicit approval are checked separately.

## Node profile

The supplied image accepts a project with a root `package.json`, `package-lock.json`, and explicit `typecheck`, `build`, and `test` scripts. It installs with `npm ci --offline --ignore-scripts` and runs the three scripts in that order. The default image supports dependency-free projects. For projects with dependencies, build a trusted derived image that copies a prewarmed npm cache to `/opt/dualstate-cache`, then use that image's digest. Seed the cache separately from an operator-approved lockfile. Include only public or otherwise approved package artifacts. Do not copy npm configuration, registry credentials, home directories, or logs into the image. Builds that need registry access, installation hooks, or extra system tools need a reviewed profile.

The source is exported with Git modes and exact blob bytes. Its regular-file tree is limited to 2,000 files and 32 MiB before tar framing. Git history, symlinks, submodules, and application credentials are absent. Docker runs as UID/GID 65532 with gVisor, no network, a read-only root filesystem, bounded tmpfs, no privileged capabilities or Docker socket, and Docker CPU, memory, process and file descriptor limits. The controller binds execution to a 150-second timeout and attempts container removal when interrupted. Its trusted image must also provide `/usr/bin/timeout`, which applies a 140-second command limit inside the sandbox. At startup and during polling, a scoped cleanup removes expired containers from interrupted launches. It leaves containers from other runner scopes alone. Rotate runner credentials and profiles after draining active checks so the previous scope can finish cleanup. The API caps concurrent leases at two, queue depth at twelve, and reclaims an abandoned job once. The controller checks its lease while the container is running, so cancellation revokes the result and stops the container. Candidate output stays inside the sandbox. The result names the failed stage. Validation evidence includes the verified source archive digest, controller-measured sandbox wall time, and stage outcomes derived from the runner exit contract. Older runner submissions may lack timing. The default profile does not emit per-test results. The controller retries transient result delivery errors with the same lease and payload. The API acknowledges an identical result once and ignores replay for timeline purposes.

A passing result means the package scripts exited successfully in this profile. A package author controls those scripts. Independent test attestation, per-project approved profiles, and proof of branch coverage require additional policy.

Verify the profile on a trusted fixture:

```sh
node scripts/smoke-runner.mjs "$(docker image inspect --format '{{.Id}}' dualstate-check-runner:local)"
```

Append `--timeout` or `--cancel` to exercise those paths. Append `--retry-result` to drop the first acknowledgment after persistence and verify the controller retries without changing the result. Append `--recover-orphan` to exercise cleanup of an expired container while preserving one from a different scope. To validate a prewarmed profile with dependencies, pass `--fixture=/path/to/trusted/npm-fixture` with an operator-owned package manifest and lockfile. The smoke check installs the locked project offline and imports its declared dependencies.

To verify the packaged API and offline restore together, build the application image and run:

```sh
node scripts/smoke-container.mjs dualstate:local "$(docker image inspect --format '{{.Id}}' dualstate-check-runner:local)"
```

Validate your host's effective resource controls, gVisor version and event monitoring before enabling the runner for external source. Use one workspace trust boundary per controller token. Limit access to the runner host and Docker daemon with ordinary administrator controls.

### Structured Node test evidence

Build a separate operator-approved image with `--build-arg STRUCTURED_TESTS=1` and configure the API and controller with its immutable image ID. It runs the existing offline install, type check and build, then executes Node's conventional `node --test` discovery with the installed reporter. This profile targets Node's built-in test runner and does not parse arbitrary npm test commands. A project may report zero supported cases. The controller caps retained test cases and output and marks interrupted or truncated reports incomplete.

Candidate checks and the Integration Passport link the artifact by check ID and SHA-256. Authorized project readers can retrieve it at `GET /api/projects/{project}/integrations/{report}/check-artifacts/{id}`. Artifacts remain readable for up to 30 days, subject to the 200-artifact project cap. Treat the bounded output as project data. Basic string redaction cannot guarantee removal of every project secret, so do not put credentials in the checked source or test output. The artifact records what the isolated run reported. Repository-controlled test code can influence its own output.

Exercise the profile locally with `node scripts/smoke-runner.mjs <immutable-image-id> --structured --retry-result`.

### Vue 3 single-file component browser profile

Operators can build a Vue-capable browser image with `docker build -f runner/live/vue/Dockerfile --build-arg BASE=<trusted-live-image> -t dualstate-live:vue runner/live`. Pass `--secret id=npm_ca,src=<trusted-ca-file>` when the package registry requires a private CA. Only the image build downloads the lockfile-pinned Vue and compiler toolchain. Configure the broker with the resulting immutable image ID. Do not mount registry credentials into preview containers.

A root manifest declaring both Vue and Vite and a root `index.html` select the profile. It supports browser imports, Vue 3 single-file components and scoped CSS using the approved bundled Vue version. Repository Vite configuration, arbitrary plugins, Nuxt, SSR and package installation are outside this profile. Saves reload the browser at the new committed revision. JSX-based source inspection and managed-entry HMR remain specific to the React profile. The broker retains its network, CPU, memory, process and lifecycle limits. Smoke test with `node scripts/smoke-vue-preview.mjs <image-id>`.

### Structured Vitest profile

Build `runner/vitest/Dockerfile` using a trusted check image as `BASE`, and configure its immutable image ID on the API and worker. The image pins Vitest, runs conventionally discovered Node-environment tests with an operator configuration and records case results and suite hierarchy through reporter callbacks. It does not interpret repository stdout as a test report. Dependency installation, type checking and builds continue to use the offline, script-hook-free runner path. Existing test and package files remain untrusted. The smoke command is `node scripts/smoke-runner.mjs <image-id> --vitest --retry-result`.

`DUALSTATE_ARTIFACT_RETENTION_DAYS` controls retention from one to ninety days, with thirty by default. Expired artifacts are swept periodically and rejected immediately on retrieval. Artifact integrity, access checks and the project count cap still apply. Structured results have stable case identifiers. Bounded command diagnostics can include untrusted text with basic secret redaction, so avoid supplying secrets to the runner.

### Vue hot updates and Svelte 5 single-file components

The Batch 02 live worker uses Vite's browser HMR events to confirm Vue single-component changes. Updates that cannot be confirmed reload. Vue source inspection supports literal template elements and checks that the returned path and blob match the selected revision. Compilation errors appear in preview diagnostics.

The optional Svelte image adds pinned Svelte 5 and its approved Vite plugin. Build with `docker build -f runner/live/svelte/Dockerfile -t dualstate-live:svelte runner/live` and configure the resulting immutable image ID. A root manifest declaring Svelte and Vite and a root HTML entry select the profile. Repository plugin configuration, SSR and package installation are outside this profile. Svelte changes use revision-bound reload and do not have source inspection yet. Both profiles retain the existing gVisor and browser request limits. Run `node scripts/smoke-vue-preview.mjs <image-id>` and repeat with `--svelte`.
