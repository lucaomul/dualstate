import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import type { Project, RepositoryProfile, State } from '../../../packages/shared/src/index.ts';
import { repositoryProfile } from './repository-profile.ts';
import { createApi } from './server.ts';

it('reports path and manifest evidence without inferring business features or returning manifest values', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dualstate-profile-'));
  const api = await createApi({ root, token: 'profile-test-operator' });
  const headers = { authorization: 'Bearer profile-test-operator' };
  try {
    const input = {
      name: 'Source discovery',
      files: Object.entries({
        'package.json': '{"dependencies":{"next":"private-fixture-dependency-reference","react":"1"}}',
        'app/account/page.tsx': 'export default function Page() { return null; }',
        'app/account/page.test.tsx': '// test candidate',
        'src/main.ts': 'export const start = () => true;',
        'worker.py': '# different language',
      }).map(([path, content]) => ({ path, content })),
    };
    const project = (await api.inject({ method: 'POST', url: '/api/projects', headers, payload: input })).json<Project>();
    const base = '/api/projects/' + project.id;
    const stable = base + '/states/stable/repository-profile?revision=' + project.stable;
    const response = await api.inject({ url: stable, headers });
    expect(response.statusCode).toBe(200);
    expect(response.json<RepositoryProfile>()).toEqual({
      revision: project.stable, files: 5, languages: [{ name: 'TypeScript', files: 3 }, { name: 'Python', files: 1 }],
      frameworks: [{ name: 'Next.js', dependency: 'next', manifest: 'package.json' }, { name: 'React', dependency: 'react', manifest: 'package.json' }],
      manifest: 'parsed', signals: [
        { path: 'app/account/page.test.tsx', kind: 'test' },
        { path: 'app/account/page.tsx', kind: 'route' },
        { path: 'package.json', kind: 'configuration' },
        { path: 'src/main.ts', kind: 'entry' },
      ], signalsOmitted: 0,
    });
    expect(response.body).not.toContain('private-fixture-dependency-reference');

    const state = (await api.inject({ method: 'POST', url: base + '/states', headers,
      payload: { name: 'New dependencies', owner: 'Contributor' } })).json<State>();
    const saved = await api.inject({ method: 'PUT', url: base + '/states/' + state.id + '/file', headers,
      payload: { path: 'package.json', revision: state.head, content: '{}' } });
    expect(saved.statusCode).toBe(200);
    const endpoint = base + '/states/' + state.id + '/repository-profile?revision=';
    expect((await api.inject({ url: endpoint + state.head, headers })).statusCode).toBe(409);
    expect((await api.inject({ url: endpoint + saved.json().revision, headers })).json<RepositoryProfile>().frameworks).toEqual([]);
    expect((await api.inject({ url: stable })).statusCode).toBe(401);
  } finally { await api.close(); await rm(root, { force: true, recursive: true }); }
});

it('bounds path evidence and identifies missing or unreadable manifests', () => {
  const paths = Array.from({ length: 205 }, (_, i) => 'tests/example' + i + '.test.ts');
  expect(repositoryProfile('fixture', paths, undefined)).toMatchObject({ manifest: 'missing', signalsOmitted: 5 });
  expect(repositoryProfile('fixture', [...paths, 'package.json'], 'null')).toMatchObject({
    manifest: 'unreadable', frameworks: [], signalsOmitted: 6,
  });
});
