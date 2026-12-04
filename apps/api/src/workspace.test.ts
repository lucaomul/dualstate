import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApi } from './server.ts';
import { git, sourcePath } from './git.ts';
import { analyze } from './impact.ts';
import { readZip } from './archive.ts';
import type { Impact, Integration, Project, RebasePreview, SourceFile, State, StateHistory } from '../../../packages/shared/src/index.ts';

let root: string;
let api: Awaited<ReturnType<typeof createApi>>;
const token = 'development-test-token-never-deployed';
type Method = 'GET' | 'PUT' | 'POST' | 'PATCH';
const req = (method: Method, url: string, payload?: object) =>
  api.inject({ method, url: '/api' + url, payload, headers: { authorization: 'Bearer ' + token } });
async function ok<T>(method: Method, url: string, payload?: object): Promise<T> {
  const result = await req(method, url, payload);
  expect(result.statusCode, result.body).toBe(200);
  return result.json();
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dualstate-test-'));
  api = await createApi({ root, token });
});
afterEach(async () => {
  await api.close();
  await rm(root, { force: true, recursive: true });
});

async function fixture() {
  const project = await ok<Project>('POST', '/projects', { name: 'Contracts', files: [
    { path: 'src/contract.ts', content: 'export const limit: number = 1;\n' },
    { path: 'src/consumer.ts', content: "import { limit } from './contract';\nexport const total: number = limit;\n" },
    { path: 'src/consumer.test.ts', content: "import { total } from './consumer';\nexport const snapshot = total;\n" },
  ] });
  const url = '/projects/' + project.id;
  const a = await ok<State>('POST', url + '/states', { name: 'State A', owner: 'Avery' });
  const b = await ok<State>('POST', url + '/states', { name: 'State B', owner: 'Blair' });
  return { project, url, a, b };
}

describe('Git-backed workflow', () => {
  it('keeps proposed edits speculative and detects downstream contract errors', async () => {
    const { project, url, a, b } = await fixture();
    const prefix = url + '/states/';
    const path = 'src/contract.ts';
    const draft = { path, revision: a.head, content: 'export const limit: string = "one";\n' };
    const impact = await ok<Impact>('POST', prefix + a.id + '/impact', draft);
    expect(impact.symbols).toContainEqual({ path, name: 'limit', kind: 'modified' });
    expect(impact.affected).toContainEqual({ path: 'src/consumer.test.ts', distance: 2 });
    expect(impact.tests).toEqual(['src/consumer.test.ts']);
    expect(impact.diagnostics).toEqual(expect.arrayContaining([expect.objectContaining({ code: 2322, path: 'src/consumer.ts' })]));
    expect((await ok<Project>('GET', url)).states[0].head).toBe(a.head);
    const saved = await ok<SourceFile>('PUT', prefix + a.id + '/file', draft);
    expect(saved.revision).not.toBe(a.head);
    expect((await ok<SourceFile>('GET', prefix + b.id + '/file?path=' + path)).content).toContain('number');
    expect((await ok<Project>('GET', url)).stable).toBe(project.stable);
    expect((await ok<{ diff: string }>('GET', prefix + a.id + '/diff')).diff).toContain('+export const limit: string');
    expect((await req('PUT', prefix + a.id + '/file', draft)).statusCode).toBe(409);
    const report = await ok<Integration>('POST', url + '/integrations', { states: [a.id] });
    expect((await req('POST', url + '/integrations/' + report.id + '/approve', { candidate: report.candidate })).statusCode).toBe(409);
  }, 20_000);

  it('records real merge conflicts and alignment notes without moving stable', async () => {
    const { project, url, a, b } = await fixture();
    for (const [state, limit] of [[a, 2], [b, 3]] as const) {
      await ok('PUT', url + '/states/' + state.id + '/file', {
        revision: state.head, path: 'src/contract.ts', content: 'export const limit: number = ' + limit + ';\n',
      });
    }
    const report = await ok<Integration>('POST', url + '/integrations', { states: [a.id, b.id] });
    expect(report.conflicts).toEqual(['src/contract.ts']);
    expect(report.conflictDetails?.[0].versions).toEqual([
      { side: 'base', content: 'export const limit: number = 1;\n' },
      { side: 'candidate', content: 'export const limit: number = 2;\n' },
      { side: 'incoming', content: 'export const limit: number = 3;\n' },
    ]);
    expect(report.candidate).toBeNull();
    expect((await ok<Project>('GET', url)).stable).toBe(project.stable);
    const notePath = url + '/integrations/' + report.id + '/notes';
    expect((await req('POST', notePath, { text: 'Stale review', revision: 'f'.repeat(40) })).statusCode).toBe(409);
    const reader = await ok<{token: string}>('POST', url + '/members', { name: 'Reader', role: 'reader' });
    const deny = await api.inject({ method: 'POST', url: '/api' + notePath,
      payload: { text: 'Read access only', revision: report.stable }, headers: { authorization: 'Bearer ' + reader.token } });
    expect(deny.statusCode).toBe(403);
    const note = { text: 'Agree on the new limit', report: report.id, revision: report.stable };
    await ok('POST', notePath, { text: note.text });
    expect((await ok<Integration[]>('GET', url + '/integrations'))[0].notes).toMatchObject([note]);
    const resolve = (path: string) => ({ edits: [{ path, content: 'export const limit: number = 4;\n' }] });
    const endpoints = url + '/integrations/' + report.id;
    expect((await req('POST', endpoints + '/resolve', resolve('src/unrelated.ts'))).statusCode).toBe(400);
    const resolved = await ok<Integration>('POST', endpoints + '/resolve', resolve('src/contract.ts'));
    expect(resolved).toMatchObject({ previousReport: report.id, conflicts: [], approved: false, notes: [note] });
    expect(resolved).not.toHaveProperty('resolutions');
    expect(resolved.impact?.diagnostics).toEqual([]);
    expect((await ok<Project>('GET', url)).stable).toBe(project.stable);
    await ok('POST', url + '/integrations/' + resolved.id + '/approve', { candidate: resolved.candidate });
    expect((await ok<SourceFile>('GET', url + '/states/stable/file?path=src/contract.ts')).content).toContain('= 4;');
    expect((await req('POST', endpoints + '/resolve', resolve('src/contract.ts'))).statusCode).toBe(409);
  }, 20_000);

  it('keeps a binary Git stage and resolves a delete/modify conflict without decoding the blob', async () => {
    const { project, url, a, b } = await fixture();
    const name = 'asset.bin';
    const aPrefix = url + '/states/' + a.id;
    const bPrefix = url + '/states/' + b.id;
    const first = Buffer.from([0, 0xFE, 1]);
    const second = Buffer.from([0, 0xFF, 2]);
    for (const [state, bytes] of [[a, first], [b, second]] as const) {
      const folder = join(root, project.id, 'work', state.id);
      await writeFile(join(folder, name), bytes);
      await git(folder, 'add', '--', name);
      await git(folder, 'commit', '-m', 'Add binary asset');
    }
    const preview = await ok<Integration>('POST', url + '/integrations', { states: [a.id, b.id] });
    expect(preview.conflictDetails?.[0].versions).toEqual([
      { side: 'candidate', content: null }, { side: 'incoming', content: null },
    ]);
    const result = await ok<Integration>('POST', url + '/integrations/' + preview.id + '/resolve', { edits: [{ path: name, use: 'incoming' }] });
    await ok('POST', url + '/integrations/' + result.id + '/approve', { candidate: result.candidate });
    const repo = join(root, project.id, 'git');
    const readOid = async (rev: string, file: string) => (await git(repo, 'rev-parse', rev + ':' + file)).trim();
    expect(await readOid('main', name)).toBe(await readOid('state/' + b.id, name));
    expect((await ok<{ diff: string }>('GET', url + '/integrations/' + result.id + '/diff?path=asset.bin')).diff).toMatch(/Binary files/);

    const tracked = 'obsolete.txt';
    const stable = await ok<Project>('GET', url);
    const setup = await ok<State>('POST', url + '/states', { name: 'Introduce file', owner: 'Tester' });
    await ok('PUT', url + '/states/' + setup.id + '/file', { path: tracked, content: 'original\n', revision: stable.stable });
    const seed = await ok<Integration>('POST', url + '/integrations', { states: [setup.id] });
    await ok('POST', url + '/integrations/' + seed.id + '/approve', { candidate: seed.candidate });
    const deleting = await ok<State>('POST', url + '/states', { name: 'Delete file', owner: 'Tester' });
    const editing = await ok<State>('POST', url + '/states', { name: 'Edit file', owner: 'Tester' });
    await ok('POST', url + '/states/' + deleting.id + '/file-operation', { operation: 'delete', path: tracked, revision: deleting.head, preview: false });
    await ok('PUT', url + '/states/' + editing.id + '/file', { path: tracked, content: 'edited\n', revision: editing.head });
    const conflict = await ok<Integration>('POST', url + '/integrations', { states: [deleting.id, editing.id] });
    expect(conflict.conflictDetails?.[0].versions.map(version => version.side)).toEqual(['base', 'incoming']);
    expect((await req('POST', url + '/integrations/' + conflict.id + '/resolve', { edits: [{ path: tracked, use: 'candidate' }] })).statusCode).toBe(400);
    const deletion = await ok<Integration>('POST', url + '/integrations/' + conflict.id + '/resolve', { edits: [{ path: tracked, use: 'delete' }] });
    expect((await ok<string[]>('GET', url + '/states/stable/files')).includes(tracked)).toBe(true);
    await ok('POST', url + '/integrations/' + deletion.id + '/approve', { candidate: deletion.candidate });
    expect(await ok<string[]>('GET', url + '/states/stable/files')).not.toContain(tracked);
    expect(await ok<string[]>('GET', aPrefix + '/files')).toContain(name);
    expect(await ok<string[]>('GET', bPrefix + '/files')).toContain(name);
  }, 30_000);

  it('rebases a detached preview, reports conflicts, and creates a copy without moving source or stable', async () => {
    const { project, url, a, b } = await fixture();
    const update = await ok<State>('POST', url + '/states', { name: 'Stable update', owner: 'Maintainer' });
    const endpoints = (state: State) => url + '/states/' + state.id;
    const save = (state: State, path: string, content: string, revision = state.head) =>
      ok<SourceFile>('PUT', endpoints(state) + '/file', { path, content, revision });
    expect((await req('POST', endpoints(a) + '/rebase')).statusCode).toBe(409);
    const originalA = await save(a, 'src/feature.ts', 'export const feature = true;\n');
    const originalB = await save(b, 'src/contract.ts', 'export const limit: number = 3;\n');
    await save(update, 'src/contract.ts', 'export const limit: number = 2;\n');
    const integration = await ok<Integration>('POST', url + '/integrations', { states: [update.id] });
    await ok('POST', url + '/integrations/' + integration.id + '/approve', { candidate: integration.candidate });
    const conflicted = await ok<RebasePreview>('POST', endpoints(b) + '/rebase');
    expect(conflicted).toMatchObject({ candidate: null, conflicts: ['src/contract.ts'], head: originalB.revision });
    expect(conflicted.details[0].versions).toHaveLength(3);

    const stale = await ok<RebasePreview>('POST', endpoints(a) + '/rebase');
    const updated = await save(a, 'src/feature.ts', 'export const feature = false;\n', originalA.revision);
    const createCopy = (preview: string) => ({ preview, name: 'Feature on stable', owner: a.owner });
    expect((await req('POST', endpoints(a) + '/rebase/copy', createCopy(stale.id))).statusCode).toBe(409);
    const preview = await ok<RebasePreview>('POST', endpoints(a) + '/rebase');
    expect(preview.changes).toEqual([{ path: 'src/feature.ts', status: 'A' }]);
    expect(preview.stable).toBe(integration.candidate);
    const copy = await ok<State>('POST', endpoints(a) + '/rebase/copy', createCopy(preview.id));
    expect(copy).toMatchObject({ base: preview.stable, head: preview.candidate, changes: preview.changes });
    expect((await ok<State>('POST', endpoints(a) + '/rebase/copy', createCopy(preview.id))).id).toBe(copy.id);
    const after = await ok<Project>('GET', url);
    expect(after.stable).toBe(integration.candidate);
    expect(after.states.find(state => state.id === a.id)).toMatchObject({ base: project.stable, head: updated.revision });
    expect((await ok<SourceFile>('GET', endpoints(copy) + '/file?path=src/contract.ts')).content).toContain('= 2;');
  }, 30_000);

  it('continues a detached rebase through separate conflicted commits', async () => {
    const { project, url, a, b } = await fixture();
    const p = url + '/states/';
    const save = (state: State, revision: string, path: string, content: string) =>
      ok<SourceFile>('PUT', p + state.id + '/file', { revision, path, content });
    const first = await save(a, a.head, 'src/contract.ts', 'export const limit: number = 3;\n');
    const source = await save(a, first.revision, 'src/consumer.ts',
      "import { limit } from './contract';\nexport const total: number = limit + 3;\n");
    const upstream = await save(b, b.head, 'src/contract.ts', 'export const limit: number = 2;\n');
    await save(b, upstream.revision, 'src/consumer.ts',
      "import { limit } from './contract';\nexport const total: number = limit + 2;\n");
    const integration = await ok<Integration>('POST', url + '/integrations', { states: [b.id] });
    await ok('POST', url + '/integrations/' + integration.id + '/approve', { candidate: integration.candidate });
    const rebase = p + a.id + '/rebase';
    const initial = await ok<RebasePreview>('POST', rebase);
    expect(initial.stoppedAt).toBe(first.revision);
    expect(initial.conflicts).toEqual(['src/contract.ts']);
    const second = await ok<RebasePreview>('POST', rebase + '/resolve', {
      preview: initial.id, edits: [{ path: 'src/contract.ts', use: 'candidate' }],
    });
    expect(second.stoppedAt).toBe(source.revision);
    expect(second.conflicts).toEqual(['src/consumer.ts']);
    expect((await req('POST', rebase + '/resolve', { preview: initial.id, edits: [{ path: 'src/contract.ts', use: 'incoming' }] })).statusCode).toBe(409);
    const ready = await ok<RebasePreview>('POST', rebase + '/resolve', {
      preview: second.id, edits: [{ path: 'src/consumer.ts', content: "import { limit } from './contract';\nexport const total: number = limit + 5;\n" }],
    });
    expect(ready.conflicts).toEqual([]);
    expect(ready.changes.map(change => change.path)).toEqual(['src/consumer.ts']);
    const rebased = await ok<State>('POST', rebase + '/copy', { preview: ready.id, name: 'Resolved', owner: a.owner });
    expect((await ok<SourceFile>('GET', p + rebased.id + '/file?path=src/consumer.ts')).content).toContain('limit + 5');
    const final = await ok<Project>('GET', url);
    expect(final.states.find(state => state.id === a.id)).toMatchObject({ base: project.stable, head: source.revision });
    expect(final.stable).toBe(integration.candidate);
  }, 30_000);

  it('rejects stale approvals and integrates only the freshly approved candidate', async () => {
    const { project, url, a, b } = await fixture();
    const add = (state: State, path: string, revision = state.head) => ok<SourceFile>('PUT', url + '/states/' + state.id + '/file',
      { revision, path, content: 'export const enabled = true;\n' });
    const first = await add(a, 'src/a.ts');
    await add(b, 'src/b.ts');
    const preview = () => ok<Integration>('POST', url + '/integrations', { states: [a.id, b.id] });
    const stale = await preview();
    expect(stale.tests).toBe('unavailable');
    const approve = (report: Integration) => req('POST', url + '/integrations/' + report.id + '/approve', { candidate: report.candidate! });
    await add(a, 'src/a2.ts', first.revision);
    expect((await approve(stale)).statusCode).toBe(409);
    expect((await ok<Project>('GET', url)).stable).toBe(project.stable);
    const fresh = await preview();
    expect(fresh.impact?.diagnostics).toEqual([]);
    expect((await approve(fresh)).statusCode).toBe(200);
    expect((await approve(fresh)).statusCode).toBe(200);
    expect((await ok<Project>('GET', url)).stable).toBe(fresh.candidate);
    expect(await ok<string[]>('GET', url + '/states/stable/files')).toContain('src/b.ts');
  }, 20_000);

  it('archives worktrees without losing source and blocks edits until restored', async () => {
    const { url, a } = await fixture();
    const prefix = url + '/states/' + a.id;
    const saved = await ok<SourceFile>('PUT', prefix + '/file', {
      revision: a.head, path: 'src/draft.ts', content: 'export const saved = true;',
    });
    const archive = (archived: boolean, revision: string) => req('PATCH', prefix + '/archive', { archived, revision });
    expect((await archive(true, a.head)).statusCode).toBe(409);
    expect((await archive(true, saved.revision)).json().archived).toBe(true);
    expect((await req('PUT', prefix + '/file', { ...saved, content: 'changed' })).statusCode).toBe(409);
    expect((await req('POST', url + '/integrations', { states: [a.id] })).statusCode).toBe(409);
    expect((await ok<SourceFile>('GET', prefix + '/file?path=src/draft.ts')).content).toBe(saved.content);
    expect((await archive(false, saved.revision)).json().archived).toBe(false);
    expect((await req('PUT', prefix + '/file', { ...saved, content: 'export const restored = true;' })).statusCode).toBe(200);
  }, 20_000);

  it('paginates Git activity and integrates only explicitly selected files', async () => {
    const { project, url, a } = await fixture();
    const prefix = url + '/states/' + a.id;
    const saved = await ok<SourceFile>('PUT', prefix + '/file', {
      revision: a.head, path: 'src/include.ts', content: 'export const include = true;',
    });
    const final = await ok<SourceFile>('PUT', prefix + '/file', {
      revision: saved.revision, path: 'src/exclude.ts', content: 'export const exclude = true;',
    });
    const history = await ok<StateHistory>('GET', prefix + '/history?limit=1');
    expect(history.commits[0]).toMatchObject({ revision: final.revision, subject: 'Edit src/exclude.ts' });
    expect(history.next).toBe(1);
    const older = await ok<StateHistory>('GET', prefix + '/history?limit=1&offset=1');
    expect(older.commits[0]).toMatchObject({ revision: saved.revision });
    expect(older.next).toBeNull();

    const report = await ok<Integration>('POST', url + '/integrations', { states: [a.id], selected: { [a.id]: ['src/include.ts'] } });
    expect(report.conflicts).toEqual([]);
    expect(report.states[0].paths).toEqual(['src/include.ts']);
    expect(report.impact?.changed).toEqual(['src/include.ts']);
    expect((await ok<Project>('GET', url)).stable).toBe(project.stable);
    await ok('POST', url + '/integrations/' + report.id + '/approve', { candidate: report.candidate });
    const files = await ok<string[]>('GET', url + '/states/stable/files');
    expect(files).toContain('src/include.ts');
    expect(files).not.toContain('src/exclude.ts');
    expect(await ok<string[]>('GET', prefix + '/files')).toContain('src/exclude.ts');
  }, 20_000);

  it('previews rename and deletion without mutating state, then commits explicit operations', async () => {
    const { project, url, a, b } = await fixture();
    const prefix = url + '/states/' + a.id;
    const endpoint = prefix + '/file-operation';
    const rename = { operation: 'rename', path: 'src/contract.ts', to: 'src/types/session.ts', revision: a.head };
    const impact = await ok<Impact>('POST', endpoint, { ...rename, preview: true });
    expect(impact.affected).toContainEqual({ path: 'src/consumer.ts', distance: 1 });
    expect(impact.diagnostics).toEqual(expect.arrayContaining([expect.objectContaining({ code: 2307 })]));
    expect((await ok<Project>('GET', url)).states[0].head).toBe(a.head);
    expect((await req('POST', endpoint, { ...rename, to: 'src/consumer.ts', preview: false })).statusCode).toBe(409);
    const renamed = await ok<{ path: string; revision: string }>('POST', endpoint, { ...rename, preview: false });
    expect(renamed.path).toBe(rename.to);
    expect((await req('POST', endpoint, { ...rename, preview: false })).statusCode).toBe(409);
    const deletion = { operation: 'delete', path: rename.to, revision: renamed.revision };
    const pending = await ok<Impact>('POST', endpoint, { ...deletion, preview: true });
    expect(pending.changed).toContain(rename.to);
    expect(await ok<string[]>('GET', prefix + '/files')).toContain(rename.to);
    await ok('POST', endpoint, { ...deletion, preview: false });
    expect(await ok<string[]>('GET', prefix + '/files')).not.toContain(rename.to);
    expect(await ok<string[]>('GET', url + '/states/' + b.id + '/files')).toContain(rename.path);
    expect((await ok<Project>('GET', url)).stable).toBe(project.stable);
  }, 20_000);

  it('enforces access and source path boundaries', async () => {
    expect((await api.inject('/api/projects')).statusCode).toBe(401);
    expect((await api.inject({ url: '/api/projects', headers: { 'sec-fetch-site': 'cross-site', authorization: 'Bearer ' + token } })).statusCode).toBe(403);
    for (const path of ['../foo', '/root', 'a/.GiT/config', 'a\\b', 'a//file', 'a/.git./config', 'a\nfile']) {
      expect(() => sourcePath(path)).toThrow('Invalid source path');
    }
    expect((await req('POST', '/projects', { name: 'x', files: [{ path: '../out', content: 'escape' }] })).statusCode).toBe(400);
  });
});

it('tracks removed exports and consumers when a module disappears', () => {
  const base = new Map([
    ['a.ts', 'export function read() { return 1 }'],
    ['b.ts', "import { read } from './a'; export const value = read()"],
  ]);
  const report = analyze(base, new Map([['b.ts', base.get('b.ts')!]]), ['a.ts']);
  expect(report.removedExports).toEqual([{ path: 'a.ts', name: 'read' }]);
  expect(report.affected).toEqual([{ path: 'b.ts', distance: 1 }]);
});

function zipFixture(path: string, mode = 0o100644) {
  // A single valid stored empty entry with matching local and central records.
  const name = Buffer.from(path);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50);
  central.writeUInt16LE(0x314, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(name.length, 28);
  central.writeUInt32LE((mode << 16) >>> 0, 38);
  const footer = Buffer.alloc(22);
  footer.writeUInt32LE(0x06054b50);
  footer.writeUInt16LE(1, 8);
  footer.writeUInt16LE(1, 10);
  footer.writeUInt32LE(central.length + name.length, 12);
  footer.writeUInt32LE(local.length + name.length, 16);
  return Buffer.concat([local, name, central, name, footer]);
}

it('accepts regular ZIP sources and rejects traversals and symlinks', async () => {
  await expect(readZip(zipFixture('source.ts'))).resolves.toEqual([{ path: 'source.ts', content: '' }]);
  await expect(readZip(zipFixture('../source.ts'))).rejects.toThrow();
  await expect(readZip(zipFixture('source.ts', 0o120777))).rejects.toThrow();
  const response = await api.inject({
    method: 'POST', url: '/api/import/zip?name=Archive', payload: zipFixture('source.ts'),
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/zip' },
  });
  expect(response.statusCode).toBe(200);
  const project: Project = response.json();
  expect(await ok<string[]>('GET', '/projects/' + project.id + '/states/stable/files')).toEqual(['source.ts']);
});

it('resolves literal asynchronous imports and CommonJS dependencies', () => {
  const snapshot = new Map([
    ['model.mts', 'export const limit = 1;'],
    ['adapter.ts', "export const load = () => import('./model.mjs');"],
    ['legacy.cjs', "exports.load = require('./adapter');"],
  ]);
  const report = analyze(snapshot, new Map(snapshot).set('model.mts', 'export const limit = 2;'), ['model.mts']);
  expect(report.edges).toEqual([{ from: 'adapter.ts', to: 'model.mts' }, { from: 'legacy.cjs', to: 'adapter.ts' }]);
  expect(report.affected).toEqual([{ path: 'adapter.ts', distance: 1 }, { path: 'legacy.cjs', distance: 2 }]);
});

it('streams a live invalidation to authenticated subscribers after a mutation', async () => {
  const address = await api.listen({ host: '127.0.0.1', port: 0 });
  const lifetime = new AbortController();
  try {
    expect((await fetch(address + '/api/events')).status).toBe(401);
    const feed = await fetch(address + '/api/events', {
      headers: { authorization: 'Bearer ' + token },
      signal: lifetime.signal,
    });
    expect(feed.headers.get('content-type')).toContain('text/event-stream');
    const reader = feed.body!.pipeThrough(new TextDecoderStream()).getReader();
    expect((await reader.read()).value).toContain(': connected');
    await ok<Project>('POST', '/projects', { name: 'Stream project' });
    expect((await reader.read()).value).toContain('data: workspace');
    await reader.cancel();
  } finally { lifetime.abort(); }
}, 10_000);

it('includes checked-in config and applies draft alias changes without committing them', async () => {
  const project = await ok<Project>('POST', '/projects', { name: 'Alias workspace', files: [
    { path: 'tsconfig.json', content: '{"compilerOptions":{"paths":{"@contracts/*":["src/contracts/*"]}}}' },
    { path: 'src/contracts/types.ts', content: 'export const limit = 1;' },
    { path: 'src/app.ts', content: "import { limit } from '@contracts/types'; export const value = limit;" },
  ] });
  const base = '/projects/' + project.id;
  const state = await ok<State>('POST', base + '/states', { name: 'Alias draft', owner: 'Tester' });
  const result = await ok<Impact>('POST', base + '/states/' + state.id + '/impact', {
    path: 'tsconfig.json', content: '{"compilerOptions":{}}', revision: state.head,
  });
  expect(result.diagnostics).toContainEqual(expect.objectContaining({ path: 'src/app.ts', code: 2307 }));
  expect(result.affected).toContainEqual({ path: 'src/app.ts', distance: 1 });
  expect((await ok<Project>('GET', base)).states[0].head).toBe(state.head);
});
