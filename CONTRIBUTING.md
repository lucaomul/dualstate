# Contributing

Start from an existing checkout, use Node.js 24 and Git, and run `npm ci`. See [README.md](README.md) for development and test commands and [ROADMAP.md](ROADMAP.md) for the next incomplete work.

Keep API routes responsible for validation and transport, Git/ref behavior inside the workspace service, and analysis independent of the UI and repository filesystem. Add a regression test when changing source boundaries, revision semantics or compiler results. Run the existing Vitest and Playwright suites before opening a review.

Use feature branches and keep commits reviewable. Include validation results and limits in [HANDOFF.md](HANDOFF.md). Keep generated data, source imports, test results and credentials out of Git.
