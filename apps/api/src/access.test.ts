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
    const review = url + '/integrations/' + candidate.id + '/review';
    const feedback = { candidate: candidate.candidate, decision: 'looks_good' };
    expect((await call('POST', review, contributor.token, feedback)).statusCode).toBe(403);
    const reviewed = await ok<Integration>('POST', review, maintainer.token, feedback);
    expect(reviewed.reviews).toMatchObject([
      { actor: { id: maintainer.member.id, name: 'Morgan' }, revision: candidate.candidate, decision: 'looks_good' },
    ]);
    expect((await ok<Project>('GET', url, reader.token)).stable).toBe(candidate.stable);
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

it('redeems one invitation atomically, enforces scope, and invalidates revoked codes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dualstate-invitations-'));
  const admin = 'fixture-invitation-administrator-45';
  const api = await createApi({ root, token: admin });
  try {
    const make = async (name: string) => (await api.inject({
      method: 'POST', url: '/api/projects', headers: { authorization: 'Bearer ' + admin }, payload: { name },
    })).json<{ id: string }>();
    const allowed = await make('Invitation project');
    const hidden = await make('Another project');
    const invitations = '/api/projects/' + allowed.id + '/invitations';
    const adminHeaders = { authorization: 'Bearer ' + admin };
    const issue = async (name: string) => (await api.inject({
      method: 'POST', url: invitations, headers: adminHeaders, payload: { name, role: 'contributor' },
    })).json<{ invitation: { id: string }; code: string }>();
    const issued = await issue('Jo');
    const accept = (code: string) => api.inject({ method: 'POST', url: '/api/access/invitations/accept', payload: { code } });
    const results = await Promise.all([accept(issued.code), accept(issued.code)]);
    expect(results.map(response => response.statusCode).sort()).toEqual([200, 404]);
    const accepted = results.find(response => response.statusCode === 200)!.json<{ project: string; token: string }>();
    expect(accepted.project).toBe(allowed.id);
    const headers = { authorization: 'Bearer ' + accepted.token };
    expect((await api.inject({ url: '/api/projects/' + allowed.id, headers })).statusCode).toBe(200);
    expect((await api.inject({ url: '/api/projects/' + hidden.id, headers })).statusCode).toBe(404);
    expect((await api.inject({ url: invitations, headers })).statusCode).toBe(403);
    const revoked = await issue('Sam');
    const pending = (await api.inject({ url: invitations, headers: adminHeaders })).json();
    expect(pending).toEqual([expect.objectContaining({ id: revoked.invitation.id })]);
    expect(pending[0]).not.toHaveProperty('code');
    expect((await api.inject({ method: 'DELETE', url: invitations + '/' + revoked.invitation.id, headers: adminHeaders })).statusCode).toBe(200);
    expect((await accept(revoked.code)).statusCode).toBe(404);
  } finally { await api.close(); await rm(root, { force: true, recursive: true }); }
});
