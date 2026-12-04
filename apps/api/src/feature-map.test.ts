import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { createApi } from './server.ts';
import type { PipEvidence } from '../../../packages/shared/src/pip.ts';

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const work of cleanup.splice(0)) await work();
});
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'dualstate-feature-map-')),
    admin = randomBytes(32).toString('hex');
  let api = await createApi({ root, token: admin });
  cleanup.push(async () => {
    await api.close();
    await rm(root, { recursive: true, force: true });
  });
  async function call(
    method: 'GET' | 'POST' | 'PATCH' | 'PUT',
    path: string,
    payload?: object,
    token = admin,
    status = 200,
  ) {
    const result = await api.inject({
      method,
      url: '/api' + path,
      payload,
      headers: { authorization: 'Bearer ' + token },
    });
    expect(result.statusCode, result.body).toBe(status);
    return result.json();
  }
  const project = await call('POST', '/projects', {
    name: 'Source map',
    files: [
      { path: 'src/main.ts', content: 'export const start=1;' },
      { path: 'src/main.test.ts', content: 'export const sample=true;' },
    ],
  });
  const base = '/projects/' + project.id,
    endpoint = base + '/features';
  const add = (name: string, role: string) => call('POST', base + '/members', { name, role });
  const owner = await add('Editor', 'contributor'),
    peer = await add('Reviewer', 'reader');
  const input = { state: 'stable', revision: project.stable, paths: ['src/main.ts'], name: 'Launch experience' };
  return {
    base,
    endpoint,
    input,
    owner,
    peer,
    call,
    admin,
    restart: async () => {
      await api.close();
      api = await createApi({ root, token: admin });
    },
  };
}
it('confirms selected Git signals and persists versioned project-local labels', async () => {
  const { call, endpoint, owner, peer, input, restart } = await fixture();
  expect(await call('GET', endpoint)).toEqual({ features: [] });
  await call('POST', endpoint, input, peer.token, 403);
  await call('POST', endpoint, { ...input, paths: ['src/imaginary.ts'] }, owner.token, 422);
  const feature = await call('POST', endpoint, input, owner.token);
  expect(feature).toMatchObject({
    name: input.name,
    confirmedBy: owner.member.id,
    revision: input.revision,
    evidence: [{ kind: 'entry', path: 'src/main.ts' }],
  });
  await call('POST', endpoint, { ...input, name: input.name.toUpperCase() }, owner.token, 409);
  await call('PATCH', endpoint + '/' + feature.id, { name: 'Renamed', version: 1 }, owner.token, 403);
  await call('PATCH', endpoint + '/' + feature.id, { name: 'App startup', version: 1 });
  await call('PATCH', endpoint + '/' + feature.id, { name: 'Old version', version: 1 }, undefined, 409);
  await restart();
  expect((await call('GET', endpoint, undefined, peer.token)).features).toMatchObject([
    { name: 'App startup', version: 2, work: [] },
  ]);
  const other = await call('POST', '/projects', { name: 'Second project' });
  await call('GET', '/projects/' + other.id + '/features', undefined, peer.token, 404);
  await call(
    'PATCH',
    '/projects/' + other.id + '/features/' + feature.id,
    { name: 'Other', version: 2 },
    undefined,
    404,
  );
});
it('binds two independent developers to actual Coordinator work and Pip overlap evidence at their revisions', async () => {
  const { base, endpoint, input, call, owner, peer } = await fixture();
  const other = await call('POST', base + '/members', { name: 'Second editor', role: 'contributor' });
  const feature = await call('POST', endpoint, input, owner.token);
  const claimPath = endpoint + '/' + feature.id + '/work';
  const a = await call('POST', base + '/states', { name: 'First', owner: 'Editor' }, owner.token);
  const b = await call('POST', base + '/states', { name: 'Second', owner: 'Second editor' }, other.token);
  const change = await call(
    'PUT',
    base + '/states/' + b.id + '/file',
    { path: 'src/config.ts', revision: b.head, content: 'export const debug=true;' },
    other.token,
  );
  const claim = { state: a.id, revision: a.head, path: 'src/main.ts', version: 1 };
  await call('POST', claimPath, claim, peer.token, 403);
  const work = await call('POST', claimPath, claim, owner.token);
  expect((await call('POST', claimPath, claim, owner.token)).id).toBe(work.id);
  await call('POST', claimPath, { ...claim, state: b.id, revision: b.head }, other.token, 409);
  await call('POST', claimPath, { ...claim, state: b.id, revision: change.revision }, other.token);
  const snap = await call('GET', base + '/pip', undefined, peer.token);
  const finding = snap.findings.find((f: { ruleId: string }) => f.ruleId === 'PIP-TASK-001');
  expect(finding.severity).toBe('warning');
  expect(finding.evidence.map((e: PipEvidence) => [e.state, e.revision, e.paths])).toEqual(
    expect.arrayContaining([
      [a.id, a.head, ['src/main.ts']],
      [b.id, change.revision, ['src/main.ts']],
    ]),
  );
  const unrelated = await call('POST', endpoint, { ...input, paths: ['src/main.test.ts'], name: 'Test suite' }, owner.token);
  const aSave = await call('PUT', base + '/states/' + a.id + '/file',
    { path: 'src/main.ts', revision: a.head, content: 'export const start=2;' }, owner.token);
  const bSave = await call('PUT', base + '/states/' + b.id + '/file',
    { path: 'src/main.ts', revision: change.revision, content: 'export const start=3;' }, other.token);
  const radar = await call('GET', endpoint + '/radar', undefined, peer.token);
  expect(radar.coverage.changedStates).toBe(2);
  expect(radar.features[unrelated.id]).toEqual([]);
  expect(radar.features[feature.id]).toHaveLength(1);
  expect(radar.features[feature.id][0].evidence).toEqual(expect.arrayContaining([
    expect.objectContaining({ state: a.id, revision: aSave.revision, paths: ['src/main.ts'] }),
    expect.objectContaining({ state: b.id, revision: bSave.revision, paths: ['src/main.ts'] }),
  ]));
  const privateProject = await call('POST', '/projects', { name: 'No reader grant' });
  await call('GET', '/projects/' + privateProject.id + '/features/radar', undefined, peer.token, 404);
  await call(
    'PUT',
    base + '/pip/tasks/' + work.id,
    {
      title: work.title,
      target: work.target,
      state: work.state,
      assignee: work.assignee,
      status: 'done',
      updatedAt: work.updatedAt,
    },
    owner.token,
  );
  const directory = await call('GET', endpoint, undefined, peer.token);
  expect(directory.features[0].work).toHaveLength(2);
  expect(directory.features[0].work).toContainEqual(expect.objectContaining({ id: work.id, status: 'done' }));
  expect(
    (await call('GET', base + '/pip')).findings.some((f: { ruleId: string }) => f.ruleId === 'PIP-TASK-001'),
  ).toBe(false);
});
it('rejects absent paths, stale confirmations, missing states and stale feature versions', async () => {
  const { call, base, endpoint, input, owner } = await fixture();
  const feature = await call('POST', endpoint, input);
  const state = await call('POST', base + '/states', { name: 'Remove entry', owner: 'Editor' });
  await call('POST', base + '/states/' + state.id + '/file-operation', {
    path: 'src/main.ts',
    revision: state.head,
    operation: 'delete',
    preview: false,
  });
  const project = await call('GET', base),
    head = project.states[0].head;
  await call('POST', endpoint, { ...input, state: state.id, revision: state.head }, owner.token, 409);
  await call(
    'POST',
    endpoint + '/' + feature.id + '/work',
    { state: state.id, revision: head, path: 'src/main.ts', version: 1 },
    owner.token,
    409,
  );
  const body = { state: state.id, revision: head, path: 'src/main.test.ts', version: 1 };
  await call('POST', endpoint + '/' + feature.id + '/work', body, owner.token, 422);
  await call('POST', endpoint + '/' + feature.id + '/work', { ...body, state: randomUUID() }, owner.token, 404);
  await call('POST', endpoint + '/' + feature.id + '/work', { ...body, version: 2 }, owner.token, 409);
});

it('allows a maintainer to assign a feature to an active contributor who can claim the same work item', async () => {
  const { call, base, endpoint, input, owner, peer } = await fixture();
  const teammate = await call('POST', base + '/members', { name: 'Teammate', role: 'contributor' });
  const state = await call('POST', base + '/states', { name: 'State', owner: 'Teammate' });
  const feature = await call('POST', endpoint, input);
  const target = endpoint + '/' + feature.id + '/work';
  const claims = { state: state.id, revision: state.head, path: 'src/main.ts', version: feature.version };
  await call('POST', target, { ...claims, assignee: teammate.member.id }, owner.token, 403);
  await call('POST', target, { ...claims, assignee: peer.member.id }, undefined, 422);
  const assigned = await call('POST', target, { ...claims, assignee: teammate.member.id });
  expect(assigned).toMatchObject({ assignee: teammate.member.id, status: 'open', claimedRevision: state.head });
  const start = await call('POST', target, claims, teammate.token);
  expect(start).toMatchObject({ id: assigned.id, status: 'in_progress', claimedRevision: state.head });
  expect((await call('GET', endpoint)).features[0].work).toHaveLength(1);
  const taskUrl = base + '/pip/tasks/' + start.id;
  const completion = {
    title: start.title, target: start.target, state: start.state, assignee: start.assignee, updatedAt: start.updatedAt,
    status: 'done',
  };
  await call('PUT', taskUrl, completion, owner.token, 403);
  await call('PUT', taskUrl, { ...completion, target: 'src/main.test.ts' }, teammate.token, 409);
  await call('PUT', taskUrl, { ...completion, assignee: owner.member.id }, undefined, 409);
  await call('PATCH', base + '/members/' + teammate.member.id, { role: null });
  const completed = await call('PUT', taskUrl, completion);
  expect(completed).toMatchObject({ feature: feature.id, claimedRevision: state.head, status: 'done' });
  await call('POST', target, { ...claims, assignee: teammate.member.id }, undefined, 422);
});
