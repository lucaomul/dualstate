import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApi } from './server.ts';
import { sourcePath } from './git.ts';
import { analyze } from './impact.ts';
import { readZip } from './archive.ts';
import type { Impact, Integration, Project, SourceFile, State, StateHistory } from '../../../packages/shared/src/index.ts';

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
    await ok('POST', url + '/integrations/' + report.id + '/notes', { text: 'Agree on the new limit' });
    expect((await ok<Integration[]>('GET', url + '/integrations'))[0].notes[0].text).toBe('Agree on the new limit');
    const resolve = (path: string) => ({ edits: [{ path, content: 'export const limit: number = 4;\n' }] });
    const endpoints = url + '/integrations/' + report.id;
    expect((await req('POST', endpoints + '/resolve', resolve('src/unrelated.ts'))).statusCode).toBe(400);
    const resolved = await ok<Integration>('POST', endpoints + '/resolve', resolve('src/contract.ts'));
    expect(resolved).toMatchObject({ previousReport: report.id, conflicts: [], approved: false });
    expect(resolved).not.toHaveProperty('resolutions');
    expect(resolved.impact?.diagnostics).toEqual([]);
    expect((await ok<Project>('GET', url)).stable).toBe(project.stable);
    await ok('POST', url + '/integrations/' + resolved.id + '/approve', { candidate: resolved.candidate });
    expect((await ok<SourceFile>('GET', url + '/states/stable/file?path=src/contract.ts')).content).toContain('= 4;');
    expect((await req('POST', endpoints + '/resolve', resolve('src/contract.ts'))).statusCode).toBe(409);
  }, 20_000);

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
