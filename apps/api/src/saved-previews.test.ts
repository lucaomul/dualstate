import Fastify from 'fastify';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { InputError } from './git.ts';
import { reactPreviewRoutes } from './react-preview.ts';
import { SavedPreviews } from './saved-previews.ts';
import type { Workspace } from './workspace.ts';

it('migrates legacy renders, scopes history, verifies bytes and refuses expired replay', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ds-legacy-'));
  const path = join(dir, 'saved.sqlite');
  const db = new DatabaseSync(path);
  const project = crypto.randomUUID(), other = crypto.randomUUID(), revision = 'a'.repeat(40);
  const output = { revision, entry: 'App.tsx', runtime: 'vite-react-ssr', document: '<h1>Historical</h1><script>unsafe()</script>', limitations: [] };
  db.exec('CREATE TABLE frames(project TEXT, revision TEXT, saved INTEGER, expires INTEGER, output TEXT, PRIMARY KEY(project,revision))');
  db.prepare('INSERT INTO frames VALUES(?,?,?,?,?)').run(project, revision, Date.now(), Date.now()+60000, JSON.stringify(output));
  const saved = new SavedPreviews(path);
  const api = Fastify();
  reactPreviewRoutes(api, {} as Workspace, undefined, saved, (req, id, role) => {
    if (project !== id || (role === 'maintainer' && req.headers.authorization !== 'owner')) throw new InputError('Access denied', 403);
  });
  const base = '/api/projects/' + project + '/react-preview/saved';
  try {
    expect((await api.inject(base)).json().renders).toEqual([expect.objectContaining({ revision, sha256: expect.stringMatching(/^[a-f0-9]{64}$/) })]);
    const replay = (await api.inject(base + '/' + revision)).json();
    expect(replay.revision).toBe(revision);
    expect(replay.document).toContain('<h1>Historical</h1>');
    expect(replay.document).not.toContain('unsafe()');
    expect((await api.inject(base.replace(project, other))).statusCode).toBe(403);
    expect((await api.inject(base.replace(project, other) + '/' + revision)).statusCode).toBe(403);
    expect((await api.inject(base + '/' + 'b'.repeat(40))).statusCode).toBe(404);
    db.prepare('UPDATE frames SET output=?').run(JSON.stringify({ ...output, document: 'changed' }));
    expect((await api.inject(base + '/' + revision)).statusCode).toBe(409);
    db.exec('UPDATE frames SET expires=0');
    expect((await api.inject(base)).json().renders).toEqual([]);
    expect((await api.inject(base + '/' + revision)).statusCode).toBe(404);
    expect((await api.inject({method:'DELETE',url:base+'/'+revision})).statusCode).toBe(403);
    expect((await api.inject({method:'DELETE',url:base+'/'+revision,headers:{authorization:'owner'}})).statusCode).toBe(200);
    expect(db.prepare('SELECT * FROM frame_integrity').all()).toEqual([]);
  } finally { await api.close(); saved.close(); db.close(); rmSync(dir, {recursive:true,force:true}); }
});

it('rejects a missing integrity receipt across restart without certifying modified bytes as legacy', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ds-render-receipt-'));
  const file = join(dir, 'saved.sqlite');
  const project = crypto.randomUUID(), revision = 'a'.repeat(40);
  let store = new SavedPreviews(file);
  const output = { revision, entry: 'App.tsx', runtime: 'vite-react-ssr', document: '<h1>approved</h1>', limitations: [] };
  try {
    store.save(project, revision, output);
    store.close();
    const db = new DatabaseSync(file);
    try {
      db.prepare('UPDATE frames SET output=?').run(JSON.stringify({ ...output, document: '<h1>changed</h1>' }));
      db.exec('DELETE FROM frame_integrity');
    } finally { db.close(); }
    store = new SavedPreviews(file);
    expect(() => store.lookup(project, revision)).toThrow('integrity');
    expect(store.inventory(project)).toEqual([]);
  } finally { store.close(); rmSync(dir, {recursive:true,force:true}); }
});
