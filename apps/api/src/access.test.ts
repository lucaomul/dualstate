import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createApi } from './server.ts';
import type { Integration, Project, State, WorkspaceAccess, WorkspaceMember } from '../../../packages/shared/src/index.ts';

it('enforces member roles, rotates credentials and attributes immutable approvals', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dualstate-access-'));
  const admin = 'fixture-administrator-token-42';
  const api = await createApi({ root, token: admin });
  let closed = false;
  const call = (method: 'GET' | 'POST' | 'PUT' | 'PATCH', path: string, token: string, payload?: object) =>
    api.inject({ method, url: '/api' + path, headers: { authorization: 'Bearer ' + token }, payload });
  async function ok<T>(method: 'GET' | 'POST' | 'PUT' | 'PATCH', path: string, token = admin, body?: object): Promise<T> {
    const response = await call(method, path, token, body);
    expect(response.statusCode, response.body).toBe(200);
    return response.json();
  }
  try {
    const privateProject = await ok<Project>('POST', '/projects', admin, { name: 'Private' });
    const project = await ok<Project>('POST', '/projects', admin, { name: 'Shared' });
    const url = '/projects/' + project.id;
    const reader = await ok<{ member: WorkspaceMember; token: string }>('POST', url + '/members', admin, { name: 'Rita', role: 'reader' });
    const contributor = await ok<{ member: WorkspaceMember; token: string }>('POST', url + '/members', admin, { name: 'Casey', role: 'contributor' });
    const maintainer = await ok<{ member: WorkspaceMember; token: string }>('POST', url + '/members', admin, { name: 'Morgan', role: 'maintainer' });
    expect((await ok<WorkspaceAccess>('GET', '/access/session', reader.token)).roles).toEqual({ [project.id]: 'reader' });
    expect((await ok<Project[]>('GET', '/projects', reader.token)).map(row => row.id)).toEqual([project.id]);
    expect((await call('GET', '/projects/' + privateProject.id, reader.token)).statusCode).toBe(404);
    expect((await call('POST', '/projects', maintainer.token, { name: 'Unauthorized' })).statusCode).toBe(403);
    expect((await call('GET', url + '/members', maintainer.token)).statusCode).toBe(403);
    expect((await call('POST', url + '/states', reader.token, { name: 'Blocked', owner: 'Tester' })).statusCode).toBe(403);

    const origin = await api.listen({ host: '127.0.0.1', port: 0 });
    const feed = await fetch(origin + '/api/events', { headers: { authorization: 'Bearer ' + reader.token } });
    expect(feed.status).toBe(200);
    const stream = feed.body!.pipeThrough(new TextDecoderStream()).getReader();
    expect((await stream.read()).value).toContain(': connected');
    const signal = stream.read();
    await ok<State>('POST', '/projects/' + privateProject.id + '/states', admin, { name: 'Private work', owner: 'Team' });
    expect(await Promise.race([signal.then(() => 'leaked'), new Promise(resolve => setTimeout(() => resolve('quiet'), 100))]))
      .toBe('quiet');
    const state = await ok<State>('POST', url + '/states', contributor.token, { name: 'Proposed', owner: 'Team' });
    expect((await signal).value).toContain('data: workspace');
    await stream.cancel();
    await ok('PUT', url + '/states/' + state.id + '/file', contributor.token, {
      path: 'example.ts', revision: state.head, content: 'export const ready = true;\n',
    });
    const candidate = await ok<Integration>('POST', url + '/integrations', contributor.token, { states: [state.id] });
    const endpoint = url + '/integrations/' + candidate.id + '/approve';
    expect((await call('POST', endpoint, contributor.token, { candidate: candidate.candidate })).statusCode).toBe(403);
    const approved = await ok<Integration>('POST', endpoint, maintainer.token, { candidate: candidate.candidate });
    expect(approved.approval).toMatchObject({
      actor: { id: maintainer.member.id, name: 'Morgan' }, revision: candidate.candidate,
    });
    const retry = await ok<Integration>('POST', endpoint, admin, { candidate: candidate.candidate });
    expect(retry.approval).toEqual(approved.approval);
    const history = await ok<{ approval: Integration['approval'] }[]>('GET', url + '/approvals', reader.token);
    expect(history[0].approval).toEqual(approved.approval);

    const rotated = await ok<{ token: string }>('POST', '/access/members/' + contributor.member.id + '/rotate');
    expect((await call('GET', url, contributor.token)).statusCode).toBe(401);
    expect((await call('GET', url, rotated.token)).statusCode).toBe(200);
    await ok('PATCH', url + '/members/' + contributor.member.id, admin, { role: null });
    expect((await call('GET', url, rotated.token)).statusCode).toBe(404);
    await api.close(); closed = true;
    await expect(createApi({ root })).rejects.toThrow('named members');
  } finally {
    if (!closed) await api.close();
    await rm(root, { force: true, recursive: true });
  }
}, 30_000);

it('reports protected operational counters and bounds requests per IP without limiting health probes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dualstate-operations-'));
  const api = await createApi({ root, requestsPerMinute: 4 });
  try {
    expect((await api.inject({ url: '/api/projects', headers: { host: 'external.example' }, remoteAddress: '192.0.2.1' })).statusCode).toBe(403);
    expect((await api.inject('/api/health')).statusCode).toBe(200);
    const summary = await api.inject('/api/operations');
    expect(summary.statusCode).toBe(200);
    expect(summary.json()).toMatchObject({ projects: 0, states: 0, checkProfileConfigured: false });
    expect(summary.json().freeBytes).toBeGreaterThan(0);
    for (let index = 0; index < 3; index++) expect((await api.inject('/api/projects')).statusCode).toBe(200);
    const blocked = await api.inject('/api/projects');
    expect(blocked.statusCode).toBe(429);
    expect(blocked.headers['retry-after']).toBeDefined();
    expect((await api.inject({ url: '/api/projects', remoteAddress: '192.0.2.2' })).statusCode).toBe(200);
    expect((await api.inject('/api/health')).statusCode).toBe(200);
  } finally {
    await api.close();
    await rm(root, { force: true, recursive: true });
  }
});
