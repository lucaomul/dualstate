import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createApi } from './server.ts';
import { Workspace } from './workspace.ts';

it('reads exact Vercel deployment evidence through a scoped binding with revision and permission checks', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ds-vercel-'));
  const workspace = new Workspace(root);
  const project = await workspace.create('Vercel project', [{ path: 'index.html', content: '<h1>Preview</h1>' }]);
  const privateProject = await workspace.create('Other tenant', []);
  workspace.close();
  const token = randomBytes(32).toString('hex'), providerToken = randomBytes(24).toString('hex');
  let calls = 0, wrongProject = true;
  const providerTeam = 'team_Configured', providerProject = 'prj_Configured';
  let onRead: (() => Promise<void>) | undefined;
  const api = await createApi({
    root, token, vercel: [{ project: project.id, team: providerTeam, vercelProject: providerProject, token: providerToken }],
    vercelTransport: async (input, config) => {
      calls++;
      const url = new URL(String(input)), revision = url.searchParams.get('sha');
      expect(url.origin + url.pathname).toBe('https://api.vercel.com/v7/deployments');
      expect(url.searchParams.get('projectId')).toBe(providerProject);
      expect(url.searchParams.get('teamId')).toBe(providerTeam);
      expect(config).toMatchObject({ headers: { Authorization: 'Bearer ' + providerToken }, redirect: 'error' });
      await onRead?.();
      const entry = { uid: 'dpl_Matched', projectId: wrongProject ? 'prj_Other' : providerProject, team: { id: providerTeam },
        created: Date.now(), readyState: 'READY', gitSource: { sha: revision }, url: 'known-build.vercel.app', target: 'production',
        privateDetails: providerToken };
      return Response.json({ deployments: [entry,
        { ...entry, uid: 'dpl_Different', gitSource: { sha: 'f'.repeat(40) } },
        { ...entry, uid: 'dpl_UnsafeUrl', url: 'https://elsewhere.test' }], pagination: { next: 24 } });
    },
  });
  const admin = { authorization: 'Bearer ' + token };
  const path = '/api/projects/' + project.id;
  const endpoint = path + '/states/stable/vercel/deployments?revision=';
  try {
    const member = (await api.inject({ method: 'POST', url: path + '/members', headers: admin,
      payload: { name: 'Viewer', role: 'reader' } })).json();
    const outside = (await api.inject({ method: 'POST', url: '/api/projects/' + privateProject.id + '/members', headers: admin,
      payload: { name: 'Outside viewer', role: 'reader' } })).json();
    const reader = { authorization: 'Bearer ' + member.token };
    expect((await api.inject({ url: endpoint + project.stable })).statusCode).toBe(401);
    expect((await api.inject({ url: endpoint + project.stable, headers: { authorization: 'Bearer ' + outside.token } })).statusCode).toBe(404);
    expect((await api.inject({ url: endpoint + '0'.repeat(40), headers: reader })).statusCode).toBe(409);
    expect(calls).toBe(0);
    expect((await api.inject({ url: endpoint + project.stable, headers: reader })).statusCode).toBe(502);
    wrongProject = false;
    const verified = await api.inject({ url: endpoint + project.stable, headers: reader });
    expect(verified.statusCode, verified.body).toBe(200);
    expect(verified.json()).toMatchObject({ configured: true, revision: project.stable, truncated: true, deployments: [
      { id: 'dpl_Matched', state: 'ready', url: 'https://known-build.vercel.app', revision: project.stable },
      { id: 'dpl_UnsafeUrl', state: 'ready', url: null },
    ] });
    expect(verified.body).not.toContain(providerToken);
    expect(verified.body).not.toContain(providerProject);
    expect((await api.inject({ url: endpoint + project.stable, headers: reader })).json()).toEqual(verified.json());
    expect(calls).toBe(2);

    const state = (await api.inject({ method: 'POST', url: path + '/states', headers: admin,
      payload: { name: 'Preview branch', owner: 'Maintainer' } })).json();
    const changed = (await api.inject({ method: 'PUT', url: path + '/states/' + state.id + '/file', headers: admin,
      payload: { path: 'index.html', content: '<h1>Another revision</h1>', revision: state.head } })).json();
    onRead = async () => {
      const revoked = await api.inject({ method: 'PATCH', url: path + '/members/' + member.member.id, headers: admin, payload: { role: null } });
      expect(revoked.statusCode).toBe(200);
    };
    expect((await api.inject({ url: path + '/states/' + state.id + '/vercel/deployments?revision=' + changed.revision, headers: reader })).statusCode).toBe(403);
  } finally { await api.close(); await rm(root, { force: true, recursive: true }); }
}, 30_000);
