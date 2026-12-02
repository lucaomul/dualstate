import { randomUUID } from 'node:crypto';
import { mkdir, lstat, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Worker } from 'node:worker_threads';
import type { FileOperation, Impact, Integration, Project, SourceFile, State } from '../../../packages/shared/src/index.ts';
import { delta, git, InputError, MAX_FILE, MAX_FILES, sourcePath, tree } from './git.ts';

interface StateRow { id: string; name: string; owner: string; base: string }
interface ProjectRow { id: string; name: string }
const branch = (id: string) => 'state/' + id;
const analysisLimit = 12 * 1024 * 1024;

export class Workspace {
  private db: DatabaseSync;
  private root: string;
  private active = new Set<string>();
  private analyses = 0;
  private blobs = new Map<string, string>();

  constructor(root: string, database = join(root, 'workspace.sqlite')) {
    this.root = root;
    this.db = new DatabaseSync(database);
    this.db.exec(`
      PRAGMA foreign_keys=ON;
      PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS states(id TEXT PRIMARY KEY, project TEXT NOT NULL REFERENCES projects(id), name TEXT NOT NULL, owner TEXT NOT NULL, base TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS states_project ON states(project);
      CREATE TABLE IF NOT EXISTS integrations(id TEXT PRIMARY KEY, project TEXT NOT NULL REFERENCES projects(id), report TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS integrations_project ON integrations(project);
    `);
  }

  close() { this.db.close(); }

  private repo(project: string) { return join(this.root, project, 'git'); }
  private work(project: string, state: string) { return join(this.root, project, 'work', state); }

  private requireProject(id: string) {
    const row = this.db.prepare('SELECT * FROM projects WHERE id=?').get(id) as unknown as ProjectRow | undefined;
    if (!row) throw new InputError('Project not found', 404);
    return row;
  }

  private stateRow(project: string, id: string) {
    const row = this.db.prepare('SELECT id,name,owner,base FROM states WHERE project=? AND id=?').get(project, id) as unknown as StateRow | undefined;
    if (!row) throw new InputError('State not found', 404);
    return row;
  }

  private async mutation<T>(project: string, action: () => Promise<T>) {
    if (this.active.has(project)) throw new InputError('Another change is in progress. Try again shortly.', 409);
    this.active.add(project);
    try { return await action(); } finally { this.active.delete(project); }
  }

  private async stateInfo(project: string, row: StateRow): Promise<State> {
    const repo = this.repo(project);
    const ref = branch(row.id);
    const head = await this.head(repo, ref);
    return { ...row, branch: ref, head, changes: await delta(repo, row.base, head) };
  }

  private async head(repo: string, ref: string) { return (await git(repo, 'rev-parse', '--verify', ref)).trim(); }

  async list() {
    const rows = this.db.prepare('SELECT id,name FROM projects ORDER BY rowid DESC LIMIT 100').all() as unknown as ProjectRow[];
    return Promise.all(rows.map(row => this.project(row.id)));
  }

  async project(id: string): Promise<Project> {
    const row = this.requireProject(id);
    const states = this.db.prepare('SELECT id,name,owner,base FROM states WHERE project=? ORDER BY rowid').all(id) as unknown as StateRow[];
    return { ...row, stable: await this.head(this.repo(id), 'main'), states: await Promise.all(states.map(state => this.stateInfo(id, state))) };
  }

  async create(name: string, files: { path: string; content: string }[]) {
    const id = randomUUID();
    const repo = this.repo(id);
    const initial = this.work(id, 'initial');
    if (new Set(files.map(file => sourcePath(file.path).toLowerCase())).size !== files.length) throw new InputError('Duplicate source paths');
    if (files.some(file => Buffer.byteLength(file.content) > MAX_FILE)) throw new InputError('Source exceeds the file size limit', 413);
    if (files.some(file => file.content.includes('\0'))) throw new InputError('Only UTF-8 text files are supported');
    const count = this.db.prepare('SELECT count(*) AS count FROM projects').get();
    if (Number(count?.count) >= 100) throw new InputError('Workspace project limit reached');
    try {
      await mkdir(repo, { recursive: true, mode: 0o700 });
      await mkdir(initial, { recursive: true, mode: 0o700 });
      await git(repo, 'init', '--bare', '--initial-branch=main');
      // Repository attributes may describe conversion or merge drivers. Force predictable text handling.
      const attributes = '* -filter -text -ident !working-tree-encoding !diff !merge\n';
      await writeFile(join(repo, 'info', 'attributes'), attributes);
      await git(initial, 'init', '--initial-branch=main');
      await writeFile(join(initial, '.git', 'info', 'attributes'), attributes);
      for (const file of files) await this.write(initial, file.path, file.content);
      await git(initial, 'add', '-f', '--', '.');
      await git(initial, 'commit', '--allow-empty', '-m', 'Initialize project');
      await git(initial, '-c', 'protocol.file.allow=always', 'push', repo, 'HEAD:refs/heads/main');
      await rm(initial, { recursive: true });
      this.db.prepare('INSERT INTO projects VALUES (?,?)').run(id, name);
    } catch (error) {
      await rm(join(this.root, id), { recursive: true, force: true });
      throw error;
    }
    return this.project(id);
  }

  async createState(project: string, name: string, owner: string) {
    this.requireProject(project);
    return this.mutation(project, async () => {
      const count = this.db.prepare('SELECT count(*) AS count FROM states WHERE project=?').get(project);
      if (Number(count?.count) >= 12) throw new InputError('This project has reached the state limit');
      const repo = this.repo(project);
      const row = { id: randomUUID(), name, owner, base: await this.head(repo, 'main') };
      await mkdir(join(this.root, project, 'work'), { recursive: true });
      await git(repo, 'worktree', 'add', '-b', branch(row.id), this.work(project, row.id), row.base);
      this.db.prepare('INSERT INTO states VALUES (?,?,?,?,?)').run(row.id, project, name, owner, row.base);
      return this.stateInfo(project, row);
    });
  }

  async rename(project: string, id: string, name: string, owner: string) {
    this.stateRow(project, id);
    this.db.prepare('UPDATE states SET name=?,owner=? WHERE project=? AND id=?').run(name, owner, project, id);
    return this.stateInfo(project, this.stateRow(project, id));
  }

  async compare(project: string, left: string, right: string) {
    const a = await this.stateInfo(project, this.stateRow(project, left));
    const b = await this.stateInfo(project, this.stateRow(project, right));
    const repo = this.repo(project);
    const base = (await git(repo, 'merge-base', a.head, b.head)).trim();
    return { base, changes: await delta(repo, a.head, b.head) };
  }

  private async revision(project: string, id: string) {
    this.requireProject(project);
    if (id !== 'stable') this.stateRow(project, id);
    return this.head(this.repo(project), id === 'stable' ? 'main' : branch(id));
  }

  async files(project: string, id: string) {
    const repo = this.repo(project);
    const head = await this.revision(project, id);
    return (await tree(repo, head))
      .filter(entry => entry.mode === '100644' || entry.mode === '100755').map(entry => entry.path);
  }

  async file(project: string, id: string, path: string): Promise<SourceFile> {
    sourcePath(path);
    const revision = await this.revision(project, id);
    const repo = this.repo(project);
    const entry = (await tree(repo, revision)).find(entry => entry.path === path);
    if (!entry || !['100644', '100755'].includes(entry.mode)) throw new InputError('Source file not found', 404);
    if (entry.size > MAX_FILE) throw new InputError('Source exceeds the editor size limit', 413);
    const content = await git(repo, 'cat-file', 'blob', entry.oid);
    if (content.includes('\0') || content.includes('\uFFFD')) throw new InputError('Only UTF-8 text files can be edited', 415);
    return { path, content, revision };
  }

  private async write(folder: string, path: string, content: string) {
    const parts = sourcePath(path).split('/');
    let target = folder;
    for (const part of parts.slice(0, -1)) {
      target = join(target, part);
      await mkdir(target).catch(error => { if (error.code !== 'EEXIST') throw error; });
      if (!(await lstat(target)).isDirectory()) throw new InputError('A parent path is not a directory');
    }
    const filename = join(target, parts.at(-1)!);
    const stat = await lstat(filename).catch(error => { if (error.code !== 'ENOENT') throw error; });
    if (stat && !stat.isFile()) throw new InputError('Source path must be a regular file');
    await writeFile(filename, content, { mode: 0o600 });
  }

  async save(project: string, id: string, path: string, content: string, revision: string) {
    this.stateRow(project, id);
    sourcePath(path);
    if (Buffer.byteLength(content) > MAX_FILE || content.includes('\0')) throw new InputError('Invalid source content');
    return this.mutation(project, async () => {
      const current = await this.revision(project, id);
      if (current !== revision) throw new InputError('State has changed. Reload the file before saving.', 409);
      const folder = this.work(project, id);
      const existing = await tree(this.repo(project), current);
      if (existing.length >= MAX_FILES && !existing.some(entry => entry.path === path)) throw new InputError('State file limit reached');
      if (existing.some(entry => entry.path.toLowerCase() === path.toLowerCase() && entry.path !== path)) throw new InputError('A path with different capitalization already exists');
      const entry = existing.find(row => row.path === path);
      if (entry && !['100644', '100755'].includes(entry.mode)) throw new InputError('Source path must be a regular file');
      const previous = entry ? await git(this.repo(project), 'cat-file', 'blob', entry.oid) : undefined;
      if (previous === content) return { path, revision, content };
      await this.write(folder, path, content);
      try {
        await git(folder, 'add', '-f', '--', path);
        await git(folder, 'commit', '-m', 'Edit ' + path, '--', path);
      } catch (error) {
        await git(folder, 'reset', '--hard', current);
        if (previous === undefined) {
          await rm(join(folder, path), { force: true });
        }
        throw error;
      }
      return { path, revision: await this.revision(project, id), content };
    });
  }

  async transform(project: string, id: string, operation: FileOperation, preview: boolean) {
    const state = this.stateRow(project, id);
    const repo = this.repo(project);
    const path = sourcePath(operation.path);
    const to = operation.operation === 'rename' ? sourcePath(operation.to) : undefined;
    const run = async () => {
      const current = await this.revision(project, id);
      if (current !== operation.revision) throw new InputError('State has changed. Reload before continuing.', 409);
      const entries = await tree(repo, current);
      const entry = entries.find(row => row.path === path && ['100644', '100755'].includes(row.mode));
      if (!entry || entry.size > MAX_FILE) throw new InputError('Editable source file not found', 404);
      if (to && entries.some(row => {
        const existing = row.path.toLowerCase();
        const target = to.toLowerCase();
        return existing === target || existing.startsWith(target + '/') || target.startsWith(existing + '/');
      })) throw new InputError('Destination conflicts with an existing path', 409);
      const content = await git(repo, 'cat-file', 'blob', entry.oid);
      if (content.includes('\0') || content.includes('\uFFFD')) throw new InputError('Only UTF-8 text files can be changed', 415);
      if (preview) return this.report(repo, state.base, current, [
        { path, content: null }, ...(to ? [{ path: to, content }] : []),
      ]);

      const folder = this.work(project, id);
      try {
        if (to) await this.write(folder, to, content);
        await rm(join(folder, path));
        const affected = to ? [path, to] : [path];
        await git(folder, 'add', '-f', '-A', '--', ...affected);
        if (to && entry.mode === '100755') await git(folder, 'update-index', '--chmod=+x', '--', to);
        await git(folder, 'commit', '-m', to ? 'Rename ' + path + ' to ' + to : 'Delete ' + path);
      } catch (error) {
        await git(folder, 'reset', '--hard', current);
        if (to) await rm(join(folder, to), { force: true });
        throw error;
      }
      return { revision: await this.revision(project, id), path: to ?? null };
    };
    return preview ? run() : this.mutation(project, run);
  }

  async diff(project: string, id: string, path?: string) {
    const state = this.stateRow(project, id);
    const args = path ? [sourcePath(path)] : [];
    return git(this.repo(project), 'diff', '--no-ext-diff', '--no-textconv', state.base,
      await this.revision(project, id), '--', ...args);
  }

  private async snapshot(repo: string, rev: string) {
    const entries = (await tree(repo, rev)).filter(entry =>
      ['100644', '100755'].includes(entry.mode) && /\.(?:[cm]?[jt]s|[jt]sx)$/.test(entry.path));
    if (entries.length > MAX_FILES || entries.some(entry => entry.size > MAX_FILE) ||
        entries.reduce((sum, entry) => sum + entry.size, 0) > analysisLimit) {
      throw new InputError('JavaScript/TypeScript snapshot exceeds analysis limits', 413);
    }
    const files = new Map<string, string>();
    for (let index = 0; index < entries.length; index += 8) {
      await Promise.all(entries.slice(index, index + 8).map(async entry => {
        let content = this.blobs.get(entry.oid);
        if (content === undefined) {
          content = await git(repo, 'cat-file', 'blob', entry.oid);
          if (this.blobs.size >= 300) this.blobs.delete(this.blobs.keys().next().value!);
          this.blobs.set(entry.oid, content);
        }
        files.set(entry.path, content);
      }));
    }
    return new Map([...files].sort(([a], [b]) => a.localeCompare(b)));
  }

  private async report(repo: string, base: string, head: string, proposed: { path: string; content: string | null }[] = []): Promise<Impact> {
    if (this.analyses >= 2) throw new InputError('Analysis capacity is busy. Try again shortly.', 429);
    this.analyses++;
    try {
      const before = await this.snapshot(repo, base);
      const after = base === head ? new Map(before) : await this.snapshot(repo, head);
      const changed = (await delta(repo, base, head)).map(change => change.path);
      for (const edit of proposed) {
        if (edit.content === null) after.delete(edit.path);
        else if (/\.(?:[cm]?[jt]s|[jt]sx)$/.test(edit.path)) after.set(edit.path, edit.content);
        if (!changed.includes(edit.path)) changed.push(edit.path);
      }
      return await new Promise<Impact>((resolve, reject) => {
        const worker = new Worker(new URL(import.meta.url.endsWith('.ts') ? './worker.ts' : './worker.js', import.meta.url), {
          workerData: { before, after, changed },
          resourceLimits: { maxOldGenerationSizeMb: 256 },
        });
        const timer = setTimeout(() => {
          void worker.terminate();
          reject(new InputError('Static analysis timed out', 503));
        }, 12_000);
        worker.once('message', resolve);
        worker.once('error', reject);
        worker.once('exit', code => reject(new Error('Analysis worker exited with code ' + code)));
        worker.once('exit', () => clearTimeout(timer));
      });
    } finally { this.analyses--; }
  }

  async impact(project: string, id: string, proposed?: { path: string; content: string; revision: string }) {
    const state = this.stateRow(project, id);
    const head = await this.revision(project, id);
    if (proposed) {
      sourcePath(proposed.path);
      if (proposed.revision !== head) throw new InputError('State has changed. Reload before reviewing.', 409);
      if (Buffer.byteLength(proposed.content) > MAX_FILE || proposed.content.includes('\0')) throw new InputError('Invalid source content');
    }
    return this.report(this.repo(project), state.base, head, proposed ? [proposed] : []);
  }

  integrations(project: string): Integration[] {
    this.requireProject(project);
    return this.db.prepare('SELECT report FROM integrations WHERE project=? ORDER BY rowid DESC LIMIT 30').all(project)
      .map(row => JSON.parse(String(row.report)) as Integration);
  }

  private integration(project: string, id: string): Integration {
    const row = this.db.prepare('SELECT report FROM integrations WHERE project=? AND id=?').get(project, id);
    if (!row) throw new InputError('Integration not found', 404);
    return JSON.parse(String(row.report));
  }

  private update(project: string, report: Integration) {
    this.db.prepare('UPDATE integrations SET report=? WHERE project=? AND id=?').run(JSON.stringify(report), project, report.id);
    return report;
  }

  async preview(project: string, ids: string[]) {
    this.requireProject(project);
    return this.mutation(project, async () => {
      const repo = this.repo(project);
      const stable = await this.head(repo, 'main');
      const states = await Promise.all(ids.map(async id => ({ id, head: await this.revision(project, (this.stateRow(project, id)).id) })));
      const report: Integration = { id: randomUUID(), stable, states, candidate: null, conflicts: [],
        impact: null, tests: 'unavailable', approved: false, notes: [] };
      const folder = this.work(project, report.id);
      await mkdir(join(this.root, project, 'work'), { recursive: true });
      await git(repo, 'worktree', 'add', '--detach', folder, stable);
      try {
        for (const state of states) {
          try { await git(folder, 'merge', '--no-ff', '--no-edit', state.head); }
          catch (error) {
            report.conflicts = (await git(folder, 'diff', '--name-only', '--diff-filter=U', '-z')).split('\0').filter(Boolean);
            if (!report.conflicts.length) throw error;
            break;
          }
        }
        if (!report.conflicts.length) {
          report.candidate = await this.head(folder, 'HEAD');
          if (report.candidate === stable) throw new InputError('The selected states have no changes to integrate');
          report.impact = await this.report(repo, stable, report.candidate);
          await git(repo, 'update-ref', 'refs/dualstate/integrations/' + report.id, report.candidate);
        }
      } finally { await git(repo, 'worktree', 'remove', '--force', folder); }
      this.db.prepare('INSERT INTO integrations VALUES (?,?,?)').run(report.id, project, JSON.stringify(report));
      return report;
    });
  }

  note(project: string, id: string, content: string) {
    const report = this.integration(project, id);
    if (report.notes.length >= 100) throw new InputError('This integration has reached the note limit');
    report.notes.push({ text: content, at: new Date().toISOString() });
    return this.update(project, report);
  }

  async approve(project: string, id: string, candidate: string) {
    return this.mutation(project, async () => {
      const report = this.integration(project, id);
      if (report.candidate !== candidate || report.conflicts.length || !report.impact || report.impact.diagnostics.length) {
        throw new InputError('Only the reviewed candidate with passing supported static checks can be approved', 409);
      }
      if (report.approved) return report;
      const repo = this.repo(project);
      const stable = await this.head(repo, 'main');
      if (stable !== report.stable && stable !== candidate) throw new InputError('Stable has advanced. Create a fresh preview.', 409);
      if (stable !== candidate) {
        for (const state of report.states) {
          if (await this.revision(project, state.id) !== state.head) throw new InputError('A selected state has changed. Create a fresh preview.', 409);
        }
        await git(repo, 'update-ref', 'refs/heads/main', candidate, stable);
      }
      report.approved = true;
      return this.update(project, report);
    });
  }
}
