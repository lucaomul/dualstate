# Vercel deployment evidence

The read-only adapter queries Vercel's deployments list for the exact Git SHA on a configured project and team. It verifies the returned provider scope and Git metadata before showing a result. The Console can show a ready build and link to its deployment URL. Build readiness alone does not establish that production serves the deployment. DualState does not create, promote, or roll back deployments. [Vercel SDK contract](https://www.npmjs.com/package/@vercel/sdk/v/1.28.71)

## Configure a scoped binding

1. Set `DUALSTATE_VERCEL_BINDINGS_FILE` to an operator-controlled JSON file. Its array entries contain `project` (the DualState project UUID), `vercelProject` (the provider project ID), `team` (the provider team ID), and `tokenEnv` (the environment variable name holding the server credential).
2. Supply an authorized Vercel credential for the intended team to that environment variable. Use the narrowest available permissions. Each provider project may be bound once. Grant only the intended people access to the matching DualState project. The configuration file does not store bearer tokens.
3. Deploy or choose a Vercel build of a known commit through the existing authorized Vercel workflow. In DualState open **Project Overview → Vercel deployments** or the matching integration candidate. Verify the SHA and provider state. Test an unrelated tenant, a revoked Vercel token and a revision with no deployment.
4. To revoke the connection, remove the binding and restart the API, or revoke its provider token. Existing local repository and preview access stay separate.

## Client API

`GET /api/projects/:project/vercel/capabilities` returns whether the project is configured for a current project reader. Add `/vercel/deployments?revision=SHA` to a supported state, checkpoint, integration candidate or candidate input URL for typed `DeploymentStatus`. Stale revision requests return 409. Authorization is checked again after provider I/O. Returned URLs are limited to HTTPS Vercel-hosted build URLs and still require any provider-side deployment access. The response includes a timestamp and whether the provider has additional results. The first page is capped at 20 entries and successful results are cached for 15 seconds.

The adapter was verified against the published API contract and controlled provider responses. A live Vercel team, token and Git-linked build are required for hosted validation.
