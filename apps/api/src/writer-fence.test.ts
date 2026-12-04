import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { acquireWorkspaceWriter, activateWriterEpoch, parseWriterEpoch } from './writer-fence.ts';
import { createBackup, restoreBackup } from './backup.ts';
import { createApi } from './server.ts';

it('rejects stale starts and serializes offline activation with the live writer', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ds-writer-fence-'));
  let current;
  try {
    await expect(createApi({ root, writerEpoch: 5 })).rejects.toThrow('has not been activated');
    expect(activateWriterEpoch(root, 0, 5)).toEqual({ epoch: 5 });
    await expect(createApi({ root })).rejects.toThrow('writer epoch');
    await expect(createApi({ root, writerEpoch: 4 })).rejects.toThrow('writer epoch');
    current = await createApi({ root, writerEpoch: 5 });
    const newProject = await current.inject({ method: 'POST', url: '/api/projects', payload: { name: 'Fenced fixture' } });
    expect(newProject.statusCode).toBe(200);
    expect(() => activateWriterEpoch(root, 5, 6)).toThrow('workspace is in use');
    await current.close();
    current = undefined;
    expect(() => activateWriterEpoch(root, 0, 6)).toThrow('does not match');
    expect(() => activateWriterEpoch(root, 5, 5)).toThrow('must exceed');
    expect(activateWriterEpoch(root, 5, 7)).toEqual({ epoch: 7 });
    await expect(createApi({ root, writerEpoch: 5 })).rejects.toThrow('writer epoch');
    current = await createApi({ root, writerEpoch: 7 });
    expect((await current.inject({ url: '/api/projects/' + newProject.json().id })).json().stable).toBe(newProject.json().stable);
    expect((await current.inject({ url: '/api/operations' })).json().writerEpoch).toBe(7);
  } finally { await current?.close(); await rm(root, { recursive: true, force: true }); }
});

it('disarms the saved epoch on restore and preserves the original volume authority', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'ds-fenced-restore-'));
  const root = join(parent, 'data'), backup = join(parent, 'backup'), restored = join(parent, 'restored');
  try {
    await mkdir(root);
    activateWriterEpoch(root, 0, 20);
    const original = await createApi({ root, writerEpoch: 20 });
    const project = (await original.inject({ method: 'POST', url: '/api/projects', payload: { name: 'Fenced restore' } })).json();
    await original.close();
    await createBackup(root, backup);
    await restoreBackup(backup, restored);
    await expect(createApi({ root: restored, writerEpoch: 20 })).rejects.toThrow('awaiting activation');
    expect(() => activateWriterEpoch(restored, 20, 19)).toThrow('must exceed');
    activateWriterEpoch(restored, 20, 32);
    const recovered = await createApi({ root: restored, writerEpoch: 32 });
    try {
      expect((await recovered.inject({ url: '/api/projects/' + project.id })).json().stable).toBe(project.stable);
    } finally { await recovered.close(); }
    const source = await createApi({ root, writerEpoch: 20 });
    await source.close();
  } finally { await rm(parent, { recursive: true, force: true }); }
});

it('accepts only canonical safe integer epochs', () => {
  expect(parseWriterEpoch('0')).toBe(0);
  expect(parseWriterEpoch('20')).toBe(20);
  for (const invalid of ['-1', '01', '1e2', '1.0', '9007199254740992', '']) {
    expect(() => parseWriterEpoch(invalid)).toThrow('safe integer');
  }
});

it('requires a new credential at promotion even when the previous host knows the replacement epoch', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ds-writer-credential-'));
  const first = randomBytes(32).toString('hex');
  const next = randomBytes(32).toString('hex');
  try {
    activateWriterEpoch(root, 0, 10, first);
    acquireWorkspaceWriter(root, 10, first).unlock();
    expect(() => activateWriterEpoch(root, 10, 11)).toThrow('new credential');
    expect(() => activateWriterEpoch(root, 10, 11, first)).toThrow('previously unused');
    expect(activateWriterEpoch(root, 10, 11, next)).toEqual({ epoch: 11 });
    expect(() => acquireWorkspaceWriter(root, 11, first)).toThrow('credential does not match');
    expect(() => acquireWorkspaceWriter(root, 11)).toThrow('credential does not match');
    expect(() => activateWriterEpoch(root, 11, 12, first)).toThrow('previously unused');
    acquireWorkspaceWriter(root, 11, next).unlock();
  } finally { await rm(root, { force: true, recursive: true }); }
});

it('releases the writer lock when a later database fails startup', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ds-boot-fence-'));
  const damaged = join(root, 'timeline.sqlite');
  try {
    activateWriterEpoch(root, 0, 3);
    await writeFile(damaged, 'not a SQLite database');
    await expect(createApi({ root, writerEpoch: 3 })).rejects.toThrow('not a database');
    expect(activateWriterEpoch(root, 3, 4)).toEqual({ epoch: 4 });
    await unlink(damaged);
    const recovered = await createApi({ root, writerEpoch: 4 });
    try {
      expect((await recovered.inject({ url: '/api/operations' })).json().writerEpoch).toBe(4);
    } finally { await recovered.close(); }
  } finally { await rm(root, { recursive: true, force: true }); }
});
