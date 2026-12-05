import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import * as Y from 'yjs';
import type { SharedDocument, State, WorkspacePresence } from '../../../packages/shared/src/index.ts';
import { createApi } from './server.ts';
import { Collaboration } from './collaboration.ts';

it('merges concurrent text, persists edits across restart and restricts writes and publication', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dualstate-collaboration-'));
  const admin = 'collaboration-test-workspace-administrator';
  let api = await createApi({ root, token: admin });
  const a = new Y.Doc();
  const b = new Y.Doc();
  const restored = new Y.Doc();
  const call = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, token: string, payload?: object) =>
    api.inject({ method, url: '/api' + url, headers: { authorization: 'Bearer ' + token }, payload });
  async function expectStatus(method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, token: string, status: number, payload?: object) {
    const response = await call(method, url, token, payload);
    expect(response.statusCode, response.body).toBe(status);
    return response;
  }
  try {
    const project = (await expectStatus('POST', '/projects', admin, 200, { name: 'Shared', files: [{ path: 'example.ts', content: 'export const original = 1;\n' }] })).json();
    const isolated = (await expectStatus('POST', '/projects', admin, 200, { name: 'Other' })).json();
    const p = '/projects/' + project.id;
    const editor = (await expectStatus('POST', p + '/members', admin, 200, { name: 'Cam', role: 'contributor' })).json().token;
    const reader = (await expectStatus('POST', p + '/members', admin, 200, { name: 'Rory', role: 'reader' })).json().token;
    const state = (await expectStatus('POST', p + '/states', editor, 200, { name: 'Shared state', owner: 'Cam' })).json<State>();
    const sibling = (await expectStatus('POST', p + '/states', editor, 200, { name: 'Independent', owner: 'Cam' })).json<State>();
    const url = p + '/states/' + state.id;
    const room = url + '/collaboration/document';
    const file = { path: 'example.ts' };
    const opened = (await expectStatus('POST', room, editor, 200, file)).json<SharedDocument>();
    expect(opened.sharedChanges).toBe(false);
    await expectStatus('POST', room, reader, 403, file);
    await expectStatus('PUT', room, reader, 403, { ...file, client: randomUUID(), known: opened.version });
    await expectStatus('GET', '/projects/' + isolated.id + '/collaboration/people', editor, 404);
    await expectStatus('GET', p + '/states/' + sibling.id + '/collaboration/document?path=example.ts', editor, 404);
    const client = randomUUID();
    await expectStatus('PUT', p + '/collaboration/presence', reader, 204, { client, state: state.id, path: file.path, actor: { name: 'Forged' } });
    const online = (await expectStatus('GET', p + '/collaboration/people', editor, 200)).json<WorkspacePresence[]>();
    expect(online).toContainEqual(expect.objectContaining({ client, actor: expect.objectContaining({ name: 'Rory' }) }));

    const visibility = '/account/presence-visibility';
    const roster = p + '/collaboration/people';
    const disconnect = p + '/collaboration/presence?client=' + client;
    await expectStatus('DELETE', disconnect, editor, 204);
    expect((await expectStatus('GET', roster, editor, 200)).json()).toHaveLength(1);
    await expectStatus('DELETE', disconnect, reader, 204);
    expect((await expectStatus('GET', roster, editor, 200)).json()).toEqual([]);
    await expectStatus('PUT', visibility, editor, 400, { mode: 'hidden', actor: 'someone-else' });
    await expectStatus('PUT', visibility, editor, 200, { mode: 'online' });
    await expectStatus('PUT', room, editor, 200, { ...file, known: opened.version, client });
    expect((await expectStatus('GET', room + '?path=example.ts', reader, 200)).json().people).toEqual([]);
    expect((await expectStatus('GET', roster, reader, 200)).json()).toEqual([
      { client, actor: expect.objectContaining({ name: 'Cam' }) },
    ]);
    await expectStatus('PUT', visibility, editor, 200, { mode: 'hidden' });
    expect((await expectStatus('GET', roster, reader, 200)).json()).toEqual([]);
    await expectStatus('PUT', p + '/collaboration/presence', editor, 204, { client, state: state.id, path: file.path });
    expect((await expectStatus('GET', roster, reader, 200)).json()).toEqual([]);
    expect((await expectStatus('GET', '/account/export', editor, 200)).json().presenceVisibility).toBe('hidden');
    expect((await expectStatus('GET', visibility, reader, 200)).json().mode).toBe('workspace');

    const initial = Buffer.from(opened.update!, 'base64');
    for (const doc of [a, b]) Y.applyUpdate(doc, initial);
    const base = Y.encodeStateVector(a);
    a.getText('source').insert(0, '// Cam\n');
    b.getText('source').insert(0, '// Other device\n');
    const sync = (doc: Y.Doc) => ({ ...file, known: opened.version, client: randomUUID(),
      update: Buffer.from(Y.encodeStateAsUpdate(doc, base)).toString('base64') });
    await expectStatus('PUT', room, editor, 200, sync(a));
    const merged = (await expectStatus('PUT', room, admin, 200, sync(b))).json<SharedDocument>();
    await expectStatus('PUT', room, editor, 409, { ...file, client: randomUUID(), known: merged.version, update: '/////w==' });
    await expectStatus('POST', room + '/publish', editor, 409, { ...file, version: opened.version });
    expect((await expectStatus('GET', url + '/file?path=example.ts', reader, 200)).json().revision).toBe(state.head);

    await api.close();
    api = await createApi({ root, token: admin });
    const persisted = (await expectStatus('GET', room + '?path=example.ts', reader, 200)).json<SharedDocument>();
    expect((await expectStatus('GET', visibility, editor, 200)).json()).toEqual({ mode: 'hidden' });
    await expectStatus('PUT', room, editor, 200, { ...file, known: persisted.version, client });
    expect((await expectStatus('GET', roster, reader, 200)).json()).toEqual([]);
    await expectStatus('PUT', visibility, editor, 200, { mode: 'workspace' });
    await expectStatus('PUT', room, editor, 200, { ...file, known: persisted.version, client });
    expect((await expectStatus('GET', room + '?path=example.ts', reader, 200)).json().people).toHaveLength(1);
    expect(persisted.version).toBe(merged.version);
    expect(persisted.sharedChanges).toBe(true);
    Y.applyUpdate(restored, Buffer.from(persisted.update!, 'base64'));
    const source = restored.getText('source').toString();
    expect(source).toContain('// Cam\n');
    expect(source).toContain('// Other device\n');
    await expectStatus('POST', room + '/publish', reader, 403, { ...file, version: persisted.version });
    await expectStatus('POST', room + '/publish', editor, 200, { ...file, version: persisted.version });
    expect((await expectStatus('GET', url + '/file?path=example.ts', reader, 200)).json().content).toBe(source);
    expect((await expectStatus('GET', p + '/states/stable/file?path=example.ts', reader, 200)).json().content).not.toBe(source);
    const outside = (await expectStatus('GET', url + '/file?path=example.ts', editor, 200)).json();
    await expectStatus('PUT', url + '/file', editor, 200, { ...file, revision: outside.revision, content: 'export const elsewhere = 2;' });
    const latest = (await expectStatus('GET', room + '?path=example.ts', editor, 200)).json<SharedDocument>();
    await expectStatus('POST', room + '/publish', editor, 409, { ...file, version: latest.version });
  } finally {
    a.destroy(); b.destroy(); restored.destroy();
    await api.close();
    await rm(root, { force: true, recursive: true });
  }
}, 30_000);

it('expires presence without persisting cursors', () => {
  let time = 0;
  const collab = new Collaboration(':memory:', () => time);
  try {
    collab.heartbeat('project', { client: 'tab', actor: { id: 'editor', name: 'Cam' } });
    expect(collab.people('project')).toHaveLength(1);
    time = 30_001;
    expect(collab.people('project')).toEqual([]);
  } finally { collab.close(); }
});

it('debounces saved Git revisions into analysis and shows scoped downstream notices and activity', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dualstate-live-impact-'));
  const api = await createApi({ root });
  try {
    const project = (await api.inject({ method: 'POST', url: '/api/projects', payload: { name: 'Impact fixture', files: [
      { path: 'a.ts', content: 'export const a = 1;\n' },
      { path: 'b.ts', content: "import { a } from './a'; export const b = a;\n" },
    ] } })).json();
    const base = '/api/projects/' + project.id;
    const add = async (name: string) => (await api.inject({ method: 'POST', url: base + '/states', payload: { name, owner: 'Jo' } })).json<State>();
    const source = await add('Upstream');
    const receiver = await add('Consumer');
    const saved = await api.inject({ method: 'PUT', url: base + '/states/' + source.id + '/file',
      payload: { path: 'a.ts', content: 'export const a = 2;\n', revision: source.head } });
    expect(saved.statusCode).toBe(200);
    const notices = base + '/states/' + receiver.id + '/impact-notices?path=b.ts';
    await expect.poll(async () => (await api.inject(notices)).json(), { timeout: 12_000 }).toEqual([
      { state: source.id, stateName: 'Upstream', revision: saved.json().revision, files: ['b.ts'] },
    ]);
    const timeline = (await api.inject(base + '/activity')).json();
    expect(timeline).toContainEqual(expect.objectContaining({ action: 'file_saved', path: 'a.ts', revision: saved.json().revision }));
    expect(timeline.filter((item: { action: string }) => item.action === 'state_created')).toHaveLength(2);
  } finally { await api.close(); await rm(root, { force: true, recursive: true }); }
}, 18_000);

it('sends a bounded incremental update for a client with an older state vector', () => {
  const collab = new Collaboration(':memory:');
  const writer = new Y.Doc();
  const observer = new Y.Doc();
  const key = { project: 'project', state: 'state', path: 'file.ts' };
  try {
    const room = collab.open(key, 'a'.repeat(50_000));
    for (const doc of [writer, observer]) Y.applyUpdate(doc, Buffer.from(room.update!, 'base64'));
    const vector = Y.encodeStateVector(observer);
    writer.getText('source').insert(10, 'new');
    const revision = collab.sync(key, Buffer.from(Y.encodeStateAsUpdate(writer, vector)).toString('base64'), room.version);
    const patch = collab.view(key, room.version, Buffer.from(vector).toString('base64'));
    expect(patch.update!.length).toBeLessThan(128);
    Y.applyUpdate(observer, Buffer.from(patch.update!, 'base64'));
    expect(observer.getText('source').toString()).toBe(writer.getText('source').toString());
    expect(collab.view(key, revision.version).update).toBeNull();
  } finally { writer.destroy(); observer.destroy(); collab.close(); }
});
