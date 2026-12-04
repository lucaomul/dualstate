import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { expect, it } from 'vitest';
import { GitHubApp } from './github.ts';
import type { GitHubPublication } from '../../../packages/shared/src/index.ts';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const key = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const revision = 'a'.repeat(40),
  previous = 'b'.repeat(40),
  slug = 'test/private-repo';
const publication: GitHubPublication = {
  number: 9,
  url: 'https://github.com/' + slug + '/pull/9',
  branch: 'dualstate/review',
  revision,
  state: 'open',
  at: new Date().toISOString(),
};
const run = {
  id: 1,
  name: 'Unit tests',
  head_sha: revision,
  status: 'completed',
  conclusion: 'failure',
  completed_at: '2026-01-03T10:00:00Z',
};
function setup() {
  const requests: { url: URL; body?: { repository_ids: number[]; permissions: Record<string, string> } }[] = [];
  const fixture = {
    ref: publication.branch,
    base: 'main',
    head: revision,
    repo: 61,
    denied: false,
    checks: [run],
    reviews: [
      {
        id: 1,
        user: { login: 'reviewer' },
        state: 'CHANGES_REQUESTED',
        commit_id: revision,
        submitted_at: '2026-01-03T09:00:00Z',
      },
      {
        id: 2,
        user: { login: 'reviewer' },
        state: 'APPROVED',
        commit_id: previous,
        submitted_at: '2026-01-01T09:00:00Z',
      },
    ],
  };
  const app = new GitHubApp('501', 201, key, async (input, init) => {
    const url = new URL(String(input));
    expect(url.origin).toBe('https://api.github.com');
    expect(init?.redirect).toBe('error');
    requests.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (url.pathname.endsWith('/access_tokens')) {
      if (fixture.denied) return new Response(null, { status: 403 });
      return Response.json({ token: randomBytes(24).toString('hex') });
    }
    if (url.pathname === '/repositories/61')
      return Response.json({ id: 61, full_name: slug, default_branch: 'main', private: true });
    if (url.pathname.endsWith('/pulls/9'))
      return Response.json({
        number: 9,
        state: 'open',
        head: { repo: { id: fixture.repo }, ref: fixture.ref, sha: fixture.head },
        base: { repo: { id: 61 }, ref: fixture.base },
      });
    if (url.pathname.endsWith('/check-runs'))
      return Response.json({ total_count: 27, check_runs: fixture.checks });
    if (url.pathname.endsWith('/reviews')) return Response.json(fixture.reviews);
    throw new Error('Unexpected route');
  });
  return { app, requests, fixture };
}
it('requests a single repository read token and binds bounded check runs to the published SHA', async () => {
  const { app, requests } = setup();
  const page = await app.publicationEvidence(61, 'main', publication, 'checks', 1);
  expect(requests[0].body).toEqual({
    repository_ids: [61],
    permissions: { contents: 'read', pull_requests: 'read', checks: 'read' },
  });
  expect(requests.at(-1)!.url.pathname).toBe('/repos/' + slug + '/commits/' + revision + '/check-runs');
  expect(requests.at(-1)!.url.searchParams.get('per_page')).toBe('25');
  expect(page).toMatchObject({
    kind: 'checks',
    revision,
    page: 1,
    more: true,
    items: [{ id: 1, name: 'Unit tests', conclusion: 'failure' }],
  });
  expect((await app.publicationEvidence(61, 'main', publication, 'checks', 2)).more).toBe(false);
});
it('keeps review activity for older commits separate from this revision and never infers branch approval', async () => {
  const { app, requests, fixture } = setup();
  expect(await app.publicationEvidence(61, 'main', publication, 'reviews', 1)).toMatchObject({
    kind: 'reviews',
    otherRevisions: 1,
    more: false,
    items: [{ state: 'CHANGES_REQUESTED', reviewer: 'reviewer' }],
  });
  expect(requests[0].body?.permissions).toEqual({ contents: 'read', pull_requests: 'read' });
  fixture.reviews = [];
  expect(await app.publicationEvidence(61, 'main', publication, 'reviews', 1)).toMatchObject({
    otherRevisions: 0,
    items: [],
  });
});
it('rejects unexpected commits, retargeted pull requests and revoked provider permissions', async () => {
  const { app, fixture, requests } = setup();
  fixture.checks = [{ ...run, head_sha: previous }];
  await expect(app.publicationEvidence(61, 'main', publication, 'checks', 1)).rejects.toMatchObject({
    statusCode: 409,
  });
  fixture.base = 'other';
  await expect(app.publicationEvidence(61, 'main', publication, 'reviews', 1)).rejects.toMatchObject({
    statusCode: 409,
  });
  expect(requests.some((r) => r.url.pathname.endsWith('/reviews'))).toBe(false);
  fixture.denied = true;
  await expect(app.publicationEvidence(61, 'main', publication, 'reviews', 1)).rejects.toMatchObject({
    statusCode: 403,
  });
});
