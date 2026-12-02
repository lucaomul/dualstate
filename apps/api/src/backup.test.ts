import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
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

    const originalMetadata = join(root, project.id, 'work', state.id, '.git');
    const before = await readFile(originalMetadata, 'utf8');
    expect((await createBackup(root, backup))).toMatchObject({ projects: 1, states: 1 });
    expect((await verifyBackup(backup)).files).toBeGreaterThan(10);
    await expect(restoreBackup(backup, root)).rejects.toThrow();
    expect((await restoreBackup(backup, restored))).toMatchObject({ projects: 1, states: 1 });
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
  } finally {
    if (!closed) await api.close();
    await rm(parent, { recursive: true, force: true });
  }
}, 30_000);
