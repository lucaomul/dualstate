import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Workspace } from './workspace.ts';
import { git } from './git.ts';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { createApi } from './server.ts';
import { SavedPreviews } from './saved-previews.ts';
import { SupabaseAuth } from './supabase-auth.ts';
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'ds-review-')),
    admin = randomBytes(32).toString('hex');
  let calls = 0;
  let app = await start();
  async function start() {
    return createApi({
      root,
      token: admin,
      builderKey: Buffer.alloc(32, 1).toString('base64'),
      providerTransport: async (url) => {
        if (String(url).endsWith('/models')) return Response.json({ data: [{ id: 'controlled' }] });
        calls++;
        return new Response('data: {"choices":[{"delta":{"content":"Reviewed"}}]}\n\ndata: [DONE]\n\n');
      },
    });
  }
  async function call(
    actor: string,
    path: string,
    method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH',
    payload?: object,
    status = 200,
  ) {
    const res = await app.inject({
      method,
      url: '/api' + path,
      headers: { authorization: 'Bearer ' + actor },
      payload,
    });
    expect(res.statusCode, res.body).toBe(status);
    return res.json();
  }
  const p = await call(admin, '/projects', 'POST', {
    name: 'Review lab',
    files: [{ path: 'index.html', content: '<h1>Stable</h1>' }],
  });
  const base = '/projects/' + p.id;
  const reader = (await call(admin, base + '/members', 'POST', { name: 'Reviewer', role: 'reader' })).token;
  const contributor = (await call(admin, base + '/members', 'POST', { name: 'Developer', role: 'contributor' })).token;
  const state = async (name: string, path: string, content: string) => {
    const s = await call(contributor, base + '/states', 'POST', { name, owner: 'Developer' });
    return {
      id: s.id,
      head: (await call(contributor, base + '/states/' + s.id + '/file', 'PUT', { revision: s.head, path, content }))
        .revision,
    };
  };
  return {
    admin,
    p,
    base,
    call,
    reader,
    contributor,
    state,
    requests: () => calls,
    restart: async () => {
      await app.close();
      app = await start();
    },
    close: async () => {
      await app.close();
      await rm(root, { recursive: true, force: true });
    },
  };
}
it('freezes and reuses a chosen state combination, distinguishes real Git conflict and rejects stale or foreign inputs', async () => {
  const f = await fixture(),
    { state, p, call, base, contributor, reader, admin } = f;
  try {
    const a = await state('Header', 'index.html', '<h1>A</h1>'),
      b = await state('Types', 'types.ts', 'export const id=1;'),
      c = await state('Alternate header', 'index.html', '<h1>C</h1>');
    const endpoint = base + '/forecasts',
      spec = { stable: p.stable, states: [a, b] };
    await call(reader, endpoint, 'POST', spec, 403);
    await call(contributor, endpoint, 'POST', { ...spec, states: [a, a] }, 400);
    const first = await call(contributor, endpoint, 'POST', spec);
    expect(first.reused).toBe(false);
    await f.restart();
    expect(await call(contributor, endpoint, 'POST', spec)).toEqual({ ...first, reused: true });
    const second = await call(contributor, endpoint, 'POST', { stable: p.stable, states: [a, c] });
    const rows = await call(reader, endpoint, 'GET');
    expect(rows).toContainEqual(
      expect.objectContaining({ report: first.report, conflicts: [], diagnostics: 0, approved: false }),
    );
    expect(rows).toContainEqual(
      expect.objectContaining({ report: second.report, candidate: null, conflicts: ['index.html'], diagnostics: null }),
    );
    const move = await call(contributor, base + '/states/' + a.id + '/file', 'PUT', {
      path: 'index.html',
      revision: a.head,
      content: '<h1>Later</h1>',
    });
    await call(contributor, endpoint, 'POST', spec, 409);
    const checkpoint = base + '/states/' + a.id + '/checkpoints/' + a.head;
    expect(await call(reader, checkpoint, 'GET')).toMatchObject({
      revision: a.head,
      changed: ['index.html'],
      reports: expect.arrayContaining([expect.objectContaining({ id: first.report })]),
    });
    expect((await call(reader, checkpoint + '/application-preview?revision=' + a.head, 'GET')).document).toContain(
      '<h1>A</h1>',
    );
    await call(reader, checkpoint + '/application-preview?revision=' + move.revision, 'GET', undefined, 409);
    await call(reader, base + '/states/' + a.id + '/checkpoints/' + c.head, 'GET', undefined, 404);
    const foreign = await call(admin, '/projects', 'POST', { name: 'Other project' });
    await call(reader, '/projects/' + foreign.id + '/forecasts', 'GET', undefined, 404);
    await call(
      admin,
      '/projects/' + foreign.id + '/forecasts',
      'POST',
      { stable: foreign.stable, states: [a, b] },
      404,
    );
    expect((await call(admin, base, 'GET')).stable).toBe(p.stable);
  } finally {
    await f.close();
  }
});
it('charges a private daily request once before provider dispatch and records actual output bytes', async () => {
  const f = await fixture(),
    { call, base, contributor, reader } = f;
  try {
    const state = await f.state('Limits', 'value.ts', 'export const value=1;');
    const room = await call(contributor, base + '/spaces', 'POST', {
      title: 'Question',
      kind: 'assistant',
      state: state.id,
      revision: state.head,
    });
    await call(contributor, '/builder/providers/openai', 'PUT', { key: randomBytes(32).toString('hex') });
    const path = base + '/spaces/' + room.id + '/messages',
      text = { text: 'Summarize', provider: 'openai', model: 'controlled' };
    await call(contributor, '/builder/usage', 'PUT', { maximum: 0 });
    await call(contributor, path, 'POST', text, 429);
    expect(f.requests()).toBe(0);
    expect((await call(contributor, base + '/spaces/' + room.id, 'GET')).messages).toEqual([]);
    await call(contributor, '/builder/usage', 'PUT', { maximum: 1 });
    await call(contributor, path, 'POST', text);
    await expect.poll(async () => (await call(contributor, '/builder/usage', 'GET')).rows[0].status).toBe('complete');
    expect((await call(contributor, '/builder/usage', 'GET')).rows[0]).toMatchObject({
      outputBytes: 8,
      requests: 1,
      provider: 'openai',
    });
    await f.restart();
    await call(contributor, path, 'POST', text, 429);
    expect(await call(reader, '/builder/usage', 'GET')).toMatchObject({ used: 0, maximum: 25 });
  } finally {
    await f.close();
  }
});
it('persists retained output by tenant and revision, bounds stored renders and supports explicit removal', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ds-retention-')),
    file = join(root, 'previews.sqlite');
  let saved = new SavedPreviews(file);
  try {
    const output = {
      entry: 'src/App.tsx',
      runtime: 'vite-react-ssr',
      document: '<h1>Exact output</h1>',
      limitations: [],
    };
    for (let i = 0; i < 17; i++) saved.save('a', 'sha' + i, { ...output, revision: 'sha' + i });
    saved.close();
    saved = new SavedPreviews(file);
    expect(saved.expiration('a', 'sha0')).toBeNull();
    expect(saved.read('a', 'sha16').document).toBe(output.document);
    expect(() => saved.read('b', 'sha16')).toThrow();
    expect(() => saved.save('a', 'wrong', { ...output, revision: 'sha16' })).toThrow();
    expect(() => saved.save('a', 'large', { ...output, revision: 'large', document: 'x'.repeat(530000) })).toThrow();
    saved.remove('a', 'sha16');
    expect(() => saved.read('a', 'sha16')).toThrow();
  } finally {
    saved.close();
    await rm(root, { recursive: true, force: true });
  }
});
it('serves only public sign-in configuration and refuses privileged backend keys', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ds-public-auth-')),
    issuer = 'https://auth.example.invalid/auth/v1';
  const supabase = new SupabaseAuth({ issuer, audience: 'authenticated', administrators: [] });
  try {
    await expect(
      createApi({ root, supabase, publicAuthKey: 'sb_secret_' + randomBytes(18).toString('hex') }),
    ).rejects.toThrow('publishable');
    const key = 'sb_publishable_' + randomBytes(18).toString('hex');
    const app = await createApi({ root, supabase, publicAuthKey: key, authProviders: ['github'] });
    try {
      expect((await app.inject('/api/auth/config')).json()).toEqual({ hosted: { issuer, key, providers: ['github'] } });
      expect((await app.inject('/api/projects')).statusCode).toBe(401);
    } finally {
      await app.close();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('rolls back both the Git pin and candidate record if the forecast catalog cannot commit', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ds-forecast-rollback-'));
  const workspace = new Workspace(root);
  const db = new DatabaseSync(join(root, 'workspace.sqlite'));
  try {
    const project = await workspace.create('Release', []);
    const inputs: { id: string; head: string }[] = [];
    for (const name of ['client', 'server']) {
      const state = await workspace.createState(project.id, name, 'Contributor');
      const edit = await workspace.save(project.id, state.id, name + '.ts', 'export const value = 1;', state.head);
      inputs.push({ id: state.id, head: edit.revision });
    }
    db.exec("CREATE TRIGGER storage_failure BEFORE INSERT ON forecasts BEGIN SELECT RAISE(FAIL,'catalog unavailable'); END");
    const simulate = () => workspace.forecast(project.id, project.stable, inputs, () => {});
    await expect(simulate()).rejects.toThrow('catalog unavailable');
    expect(db.prepare('SELECT count(*) n FROM integrations').get()?.n).toBe(0);
    expect((await git(join(root, project.id, 'git'), 'for-each-ref', 'refs/dualstate/integrations')).trim()).toBe('');
    db.exec('DROP TRIGGER storage_failure');
    expect((await simulate()).reused).toBe(false);
    expect((await workspace.project(project.id)).stable).toBe(project.stable);
  } finally {
    db.close();
    workspace.close();
    await rm(root, { recursive: true, force: true });
  }
});

it('isolates private member discussions, scopes notifications and checks project membership on every reply', async () => {
  const f = await fixture();
  try {
    const { call, admin, base, contributor, reader } = f;
    const peer = await call(admin, base + '/members', 'POST', { name: 'Peer', role: 'contributor' });
    const target = await f.state('Discussion state', 'plan.ts', 'export const status = "open";');
    const spaces = base + '/spaces';
    const spec = { title: 'Review the plan', kind: 'direct', state: target.id, revision: target.head };
    const { id } = await call(contributor, spaces, 'POST', { ...spec, recipient: peer.member.id });
    await call(contributor, spaces + '/' + id + '/messages', 'POST', { text: 'Ready to review?', path: 'plan.ts' });
    await f.restart();
    expect((await call(peer.token, spaces, 'GET')).map((r: { id: string }) => r.id)).toEqual([id]);
    expect(await call(peer.token, spaces + '/mentions', 'GET')).toMatchObject([{ room: id, path: 'plan.ts', revision: target.head }]);
    await call(peer.token, spaces + '/' + id + '/messages', 'POST', { text: 'Reviewed.' });
    expect((await call(contributor, spaces + '/' + id, 'GET')).messages).toHaveLength(2);
    for (const actor of [reader, admin]) {
      expect(await call(actor, spaces, 'GET')).toEqual([]);
      expect(await call(actor, spaces + '/mentions', 'GET')).toEqual([]);
      await call(actor, spaces + '/' + id, 'GET', undefined, 404);
    }
    await call(contributor, spaces + '/' + id + '/messages', 'POST', { text: 'Private', mention: peer.member.id }, 400);
    await call(admin, base + '/members/' + peer.member.id, 'PATCH', { role: null });
    await call(peer.token, spaces + '/' + id, 'GET', undefined, 404);
    await call(contributor, spaces + '/' + id + '/messages', 'POST', { text: 'Later' }, 409);
    expect((await call(contributor, spaces + '/' + id, 'GET')).messages).toHaveLength(2);
  } finally { await f.close(); }
});

it('stops serving expired output and purges the expired record on restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ds-frame-expiry-'));
  const file = join(root, 'saved.sqlite');
  let saved = new SavedPreviews(file);
  const db = new DatabaseSync(file);
  try {
    saved.save('project', 'revision', { revision: 'revision', document: '<h1>Review</h1>', entry: 'App.tsx', runtime: 'vite-react-ssr', limitations: [] });
    db.prepare('UPDATE frames SET expires=?').run(Date.now() - 1);
    expect(saved.expiration('project', 'revision')).toBeNull();
    expect(() => saved.read('project', 'revision')).toThrow('No saved render');
    saved.close();
    saved = new SavedPreviews(file);
    expect(db.prepare('SELECT count(*) n FROM frames').get()?.n).toBe(0);
  } finally {
    db.close();
    saved.close();
    await rm(root, { force: true, recursive: true });
  }
});
