import { git } from './git.ts';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createBackup, restoreBackup, verifyBackup } from './backup.ts';
import { createApi } from './server.ts';
import type { Integration, Project, SourceFile, State } from '../../../packages/shared/src/index.ts';

it('locks live data, verifies a backup, repairs relocated worktrees and preserves the original workspace', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'dualstate-backup-'));
  const root = join(parent, 'data');
  const backup = join(parent, 'backup');
  const restored = join(parent, 'restored');
  const api = await createApi({ root });
  let closed = false;
  try {
    const post = <T>(url: string, payload: object) => api.inject({ method: 'POST', url: '/api' + url, payload })
      .then(response => { expect(response.statusCode).toBe(200); return response.json<T>(); });
    const project = await post<Project>('/projects', { name: 'Backup' });
    const base = '/projects/' + project.id;
    const state = await post<State>(base + '/states', { name: 'Source', owner: 'Tester' });
    const pathname = 'file.ts';
    const endpoint = '/api' + base + '/states/' + state.id + '/file';
    expect((await api.inject({
      method: 'PUT', url: endpoint, payload: { path: pathname, content: 'export const original = 1;', revision: state.head },
    })).statusCode).toBe(200);
    const integration = await post<Integration>(base + '/integrations', { states: [state.id] });
    await expect(createBackup(root, backup)).rejects.toThrow('workspace is in use');
    await expect(createApi({ root })).rejects.toThrow('workspace is in use');
    await api.close(); closed = true;

    const repo = join(root,project.id,'git'), candidateRef = 'refs/dualstate/integrations/' + integration.id;
    await git(repo,'update-ref',candidateRef,project.stable,integration.candidate!);
    await expect(createBackup(root,backup)).rejects.toThrow('pin does not match');
    await expect(stat(backup)).rejects.toMatchObject({code:'ENOENT'});
    await git(repo,'update-ref',candidateRef,integration.candidate!,project.stable);

    const originalMetadata = join(root, project.id, 'work', state.id, '.git');
    const before = await readFile(originalMetadata, 'utf8');
    expect((await createBackup(root, backup))).toMatchObject({ projects: 1, states: 1 });
    expect((await verifyBackup(backup)).files).toBeGreaterThan(10);
    await expect(restoreBackup(backup, root)).rejects.toThrow();
    const attempts = await Promise.allSettled([restoreBackup(backup, restored), restoreBackup(backup, restored)]);
    expect(attempts.filter(result => result.status === 'fulfilled')).toEqual([
      expect.objectContaining({ value: expect.objectContaining({ projects: 1, states: 1 }) }),
    ]);
    expect(await readFile(originalMetadata, 'utf8')).toBe(before);
    expect(await readFile(join(restored, project.id, 'work', state.id, '.git'), 'utf8')).toContain(restored);

    const instance = await createApi({ root: restored });
    try {
      const file = (await instance.inject(endpoint + '?path=' + pathname)).json<SourceFile>();
      expect(file.content).toContain('original');
      expect((await instance.inject({
        method: 'PUT', url: endpoint, payload: { path: pathname, content: 'export const edited = 2;', revision: file.revision },
      })).statusCode).toBe(200);
      const oldPatch = await instance.inject('/api' + base + '/integrations/' + integration.id + '/diff?path=' + pathname);
      expect(oldPatch.json().diff).toContain('original');
    } finally { await instance.close(); }

    await writeFile(join(backup, 'data', 'extra'), 'tampered');
    await expect(verifyBackup(backup)).rejects.toThrow('manifest');
    await rm(join(backup, 'data', 'extra'));
    await symlink(root, join(backup, 'data', 'alias'));
    await expect(verifyBackup(backup)).rejects.toThrow('regular files and directories');
    await rm(join(backup, 'data', 'alias'));
    await mkdir(join(parent, 'no-overwrite'));
    await expect(restoreBackup(backup, join(parent, 'no-overwrite'))).rejects.toThrow();
    const ref = project.id + '/git/refs/heads/main';
    const badRef = '0'.repeat(40) + '\n';
    const manifestPath = join(backup, 'manifest.json');
    const manifest: { entries: Array<{ path: string; size: number; digest: string }> } = JSON.parse(await readFile(manifestPath, 'utf8'));
    const pinnedPath = project.id + '/git/' + candidateRef;
    const pinnedEntry = manifest.entries.find(entry => entry.path === pinnedPath)!;
    const originalDigest = pinnedEntry.digest;
    const differentCommit = project.stable + '\n';
    await writeFile(join(backup,'data',pinnedPath),differentCommit);
    pinnedEntry.digest = createHash('sha256').update(differentCommit).digest('hex');
    await writeFile(manifestPath,JSON.stringify(manifest));
    const mismatched = join(parent,'mismatched');
    await expect(restoreBackup(backup,mismatched)).rejects.toThrow('pin does not match');
    await expect(stat(mismatched)).rejects.toMatchObject({code:'ENOENT'});
    await writeFile(join(backup,'data',pinnedPath),integration.candidate + '\n');
    pinnedEntry.digest = originalDigest;
    Object.assign(manifest.entries.find(entry => entry.path === ref)!, {
      size: badRef.length, digest: createHash('sha256').update(badRef).digest('hex'),
    });
    await writeFile(join(backup, 'data', ref), badRef);
    await writeFile(manifestPath, JSON.stringify(manifest));
    const broken = join(parent, 'incomplete');
    await expect(restoreBackup(backup, broken)).rejects.toThrow();
    await expect(stat(broken)).rejects.toMatchObject({ code: 'ENOENT' });
    expect((await readdir(parent)).filter(name => name.startsWith('.dualstate-restore-'))).toEqual([]);
  } finally {
    if (!closed) await api.close();
    await rm(parent, { recursive: true, force: true });
  }
}, 30_000);

it('restores exact candidate and membership state while retiring an isolated runner lease', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'ds-restore-drill-'));
  const root = join(parent, 'data'), backup = join(parent, 'backup'), restored = join(parent, 'restored');
  const token = 'operator-backup-drill-token', runnerToken = 'runner-backup-drill-token';
  const profile = 'sha256:' + 'b'.repeat(64);
  const options = { token, runner: { token: runnerToken, profile } };
  let api = await createApi({ root, ...options });
  try {
    async function call(method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, payload?: object, expected = 200, key = token,
      headers: Record<string, string> = {}) {
      const result = await api.inject({ method, url: '/api' + url, payload, headers: { authorization: 'Bearer ' + key, ...headers } });
      expect(result.statusCode, result.body).toBe(expected);
      return result;
    }
    const project = (await call('POST', '/projects', { name: 'Restore drill', files: [{ path: 'index.ts', content: 'export const active = true;' }] })).json();
    const base = '/projects/' + project.id;
    const reader = (await call('POST', base + '/members', { name: 'Reader', role: 'reader' })).json();
    const revoked = (await call('POST', base + '/members', { name: 'Revoked reader', role: 'reader' })).json();
    await call('PATCH', base + '/members/' + revoked.member.id, { role: null });
    const state = (await call('POST', base + '/states', { name: 'Proposed change', owner: 'Maintainer' })).json();
    const file = base + '/states/' + state.id + '/file';
    const edit = (await call('PUT', file, { path: 'index.ts', content: 'export const active = false;', revision: state.head })).json();
    const candidate = (await call('POST', base + '/integrations', { states: [state.id] })).json();
    const target = base + '/integrations/' + candidate.id;
    const pending = (await call('POST', target + '/checks')).json();
    const leased = (await call('POST', '/runner/claim', { profile }, 200, runnerToken)).json().job;
    expect(leased.id).toBe(pending.id);
    const workerHeaders = { 'x-dualstate-lease': leased.lease };
    await call('GET', '/runner/jobs/' + pending.id + '/lease', undefined, 204, runnerToken, workerHeaders);
    await api.close();
    await createBackup(root, backup);
    await restoreBackup(backup, restored);
    api = await createApi({ root: restored, ...options });
    expect((await call('GET', '/operations')).json().runnerLastSeen).toBeNull();
    const snapshot = (await call('GET', target + '/passport', undefined, 200, reader.token)).json();
    expect(snapshot).toMatchObject({ merge: { revision: candidate.candidate },
      checks: { check: { id: pending.id, status: 'error', outcome: 'runner_error', revision: candidate.candidate } },
      approval: { approved: false } });
    expect((await call('GET', file + '?path=index.ts', undefined, 200, reader.token)).json().revision).toBe(edit.revision);
    await call('GET', target + '/passport', undefined, 404, revoked.token);
    await call('PUT', file, { path: 'index.ts', content: 'export const active = true;', revision: edit.revision }, 403, reader.token);
    await call('GET', '/runner/jobs/' + pending.id + '/lease', undefined, 409, runnerToken, workerHeaders);
    expect((await call('GET', base)).json().stable).toBe(project.stable);
  } finally { await api.close(); await rm(parent, { recursive: true, force: true }); }
}, 30_000);
