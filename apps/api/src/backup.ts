import { candidatePins } from './candidate-pins.ts';
import { createHash } from 'node:crypto';
import { createReadStream, lstatSync } from 'node:fs';
import { cp, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { git } from './git.ts';
import { lockMaintenanceFile, lockWorkspace, workspaceLockFile } from './maintenance.ts';
import { suspendRestoredWriter, writerFenceFile } from './writer-fence.ts';
import { resetRestoredEventLineage } from './events.ts';

interface BackupEntry {
  path: string;
  type: 'directory' | 'file';
  size?: number;
  digest?: string;
  mode?: number;
}
interface Manifest { version: 1; createdAt: string; entries: BackupEntry[] }

function included(name: string) {
  return name !== workspaceLockFile && !name.startsWith(workspaceLockFile + '-');
}

async function hashFile(path: string) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

async function inventory(root: string, excludeLock = false, scanOnly = false) {
  const entries: BackupEntry[] = [];
  async function visit(directory: string, prefix: string) {
    const children = await readdir(directory, { withFileTypes: true });
    for (const child of children.sort((a, b) => a.name < b.name ? -1 : a.name === b.name ? 0 : 1)) {
      if (excludeLock && !prefix && !included(child.name)) continue;
      const path = prefix + child.name;
      const absolute = join(directory, child.name);
      if (child.isDirectory()) {
        entries.push({ path, type: 'directory' });
        await visit(absolute, path + '/');
      } else if (child.isFile()) {
        const { size, mode } = await lstat(absolute);
        entries.push({ path, type: 'file', size, digest: scanOnly ? undefined : await hashFile(absolute), mode: mode & 0o777 });
      } else {
        throw new Error('Workspace backup accepts regular files and directories only');
      }
    }
  }
  await visit(root, '');
  return entries;
}

function sameInventory(a: BackupEntry[], b: BackupEntry[]) {
  // Compare derived paths and contents. Manifest paths are never used as filesystem input.
  if (!Array.isArray(b) || a.length !== b.length || a.some((entry, index) => {
    const expected = b[index];
    return !expected || entry.path !== expected.path || entry.type !== expected.type || entry.size !== expected.size ||
      entry.digest !== expected.digest || entry.mode !== expected.mode;
  })) throw new Error('Backup contents do not match the manifest');
}

async function outside(source: string, path: string) {
  const full = resolve(path);
  const target = join(await realpath(dirname(full)), basename(full));
  const inside = relative(source, target);
  if (!inside || (!isAbsolute(inside) && inside !== '..' && !inside.startsWith('..' + sep))) {
    throw new Error('Place the destination outside the source directory');
  }
  return target;
}

async function requireNewDestination(target: string) {
  try { await lstat(target); }
  catch (issue) { if ((issue as NodeJS.ErrnoException).code === 'ENOENT') return; throw issue; }
  throw new Error('Restore destination already exists');
}

const ids = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function inspectDatabases(root: string) {
  const catalog = new Map<string, string[]>();
  for (const name of ['workspace.sqlite', 'analysis.sqlite', 'checks.sqlite', 'access.sqlite', 'collaboration.sqlite', 'timeline.sqlite', 'pip.sqlite', 'companion.sqlite', 'builder.sqlite', 'installations.sqlite', 'saved-previews.sqlite', 'events.sqlite', 'billing.sqlite', writerFenceFile]) {
    const file = join(root, name);
    try {
      if (!lstatSync(file).isFile()) throw new Error('Expected a regular database file ' + name);
    } catch (issue) {
      if (name !== 'workspace.sqlite' && (issue as { code?: string }).code === 'ENOENT') continue;
      throw issue;
    }
    const database = new DatabaseSync(file, { readOnly: true });
    try {
      const results = database.prepare('PRAGMA quick_check').all();
      if (results.length !== 1 || results[0].quick_check !== 'ok') throw new Error('SQLite integrity check failed for ' + name);
      if (name === 'workspace.sqlite') {
        for (const row of database.prepare('SELECT id FROM projects').all()) {
          if (typeof row.id !== 'string' || !ids.test(row.id)) throw new Error('Backup contains an invalid project identifier');
          catalog.set(row.id, []);
        }
        for (const row of database.prepare('SELECT id,project FROM states').all()) {
          if (typeof row.id !== 'string' || !ids.test(row.id) || typeof row.project !== 'string' || !catalog.has(row.project)) {
            throw new Error('Backup contains an invalid state identifier');
          }
          catalog.get(row.project)!.push(row.id);
        }
      }
    } finally { database.close(); }
  }
  return catalog;
}

async function relocateWorktrees(repo: string, project: string, states: string[], destination: string) {
  const repositoryWorktrees = join(repo, 'worktrees');
  const metadata = new Map<string, string>();
  for (const entry of await readdir(repositoryWorktrees, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const directory = join(repositoryWorktrees, entry.name);
    const head = (await readFile(join(directory, 'HEAD'), 'utf8')).trim();
    if (!head.startsWith('ref: refs/heads/state/')) continue;
    if (metadata.has(head)) throw new Error('Backup contains duplicate worktree branch metadata');
    metadata.set(head, directory);
  }
  for (const state of states) {
    const directory = metadata.get('ref: refs/heads/state/' + state);
    if (!directory) throw new Error('Backup is missing worktree metadata for a state');
    const gitfile = join(dirname(repo), 'work', state, '.git');
    const backlink = join(directory, 'gitdir');
    if (!(await lstat(gitfile)).isFile() || !(await lstat(backlink)).isFile()) {
      throw new Error('Backup contains invalid worktree links');
    }
    // Git 2.39 can prefer an accessible original gitdir during repair. Anchor both
    // regular metadata files to the new workspace using the recorded branch identity.
    const finalGitDir = join(destination, project, 'git', 'worktrees', basename(directory));
    const finalGitFile = join(destination, project, 'work', state, '.git');
    await writeFile(gitfile, 'gitdir: ' + finalGitDir + '\n');
    await writeFile(backlink, finalGitFile + '\n');
  }
}

async function inspectReportPins(root: string, project: string, repo: string) {
  const db = new DatabaseSync(join(root,'workspace.sqlite'),{readOnly:true});
  try {
    const page = db.prepare(`SELECT rowid AS seq,id,json_extract(report,'$.id') AS storedId,
      json_extract(report,'$.candidate') AS candidate,json_extract(report,'$.expiredCandidate.revision') AS expired
      FROM integrations WHERE project=? AND rowid>? ORDER BY rowid LIMIT 64`);
    let after = 0;
    for (;;) {
      const rows = page.all(project,after);
      if (!rows.length) break;
      for (const row of rows) {
        if (typeof row.id !== 'string' || row.storedId !== row.id || !ids.test(row.id) ||
            [row.candidate,row.expired].some(oid => oid !== null && (typeof oid !== 'string' || !/^[0-9a-f]{40}$/.test(oid))) ||
            (row.candidate && row.expired)) throw new Error('Backup contains an invalid candidate binding');
      }
      const pins = await candidatePins(repo,rows.map(row => String(row.id)));
      for (const row of rows) {
        const pin = pins.get(String(row.id));
        const expected = row.candidate ?? row.expired ?? undefined;
        // An expiration receipt can precede ref deletion if maintenance stopped mid-pass.
        if (row.expired && pin === undefined) continue;
        if (pin !== expected) throw new Error('Backup candidate pin does not match the catalog');
      }
      after = Number(rows.at(-1)!.seq);
    }
  } finally { db.close(); }
}

async function inspectGit(root: string, repair: boolean) {
  const projects = inspectDatabases(root);
  for (const [project, states] of projects) {
    const repo = join(root, project, 'git');
    const worktrees = states.map(state => join(root, project, 'work', state));
    if (repair && worktrees.length) await relocateWorktrees(repo, project, states, root);
    await git(repo, 'rev-parse', '--verify', 'refs/heads/main^{commit}');
    await git(repo, 'fsck', '--connectivity-only', '--no-dangling');
    await inspectReportPins(root,project,repo);
    for (const [index, worktree] of worktrees.entries()) {
      const common = (await git(worktree, 'rev-parse', '--path-format=absolute', '--git-common-dir')).trim();
      const branch = (await git(worktree, 'symbolic-ref', 'HEAD')).trim();
      if (resolve(common) !== repo || branch !== 'refs/heads/state/' + states[index]) {
        throw new Error('Git state does not belong to its restored workspace');
      }
    }
  }
  return { projects: projects.size, states: [...projects.values()].reduce((sum, rows) => sum + rows.length, 0) };
}

export async function createBackup(data: string, destination: string) {
  const source = await realpath(data);
  const unlock = lockWorkspace(source);
  try {
    await inventory(source, true, true);
    const stats = await inspectGit(source, false);
    const entries = await inventory(source, true);
    const target = await outside(source, destination);
    await mkdir(target, { mode: 0o700 });
    try {
      await cp(source, join(target, 'data'), { recursive: true,
        filter: value => value === source || dirname(value) !== source || included(basename(value)) });
      sameInventory(await inventory(join(target, 'data')), entries);
      const manifest: Manifest = { version: 1, createdAt: new Date().toISOString(), entries };
      await writeFile(join(target, 'manifest.json'), JSON.stringify(manifest) + '\n', { mode: 0o600, flag: 'wx' });
      return { destination: target, files: entries.filter(entry => entry.type === 'file').length, ...stats };
    } catch (error) {
      await rm(target, { recursive: true, force: true });
      throw error;
    }
  } finally { unlock(); }
}

export async function verifyBackup(path: string) {
  const root = await realpath(path);
  const data = join(root, 'data');
  if (!(await lstat(data)).isDirectory() || !(await lstat(join(root, 'manifest.json'))).isFile()) {
    throw new Error('Expected a backup directory containing data and manifest.json');
  }
  const manifest = JSON.parse(await readFile(join(root, 'manifest.json'), 'utf8')) as Manifest;
  if (manifest.version !== 1) throw new Error('Unsupported backup manifest version');
  const actual = await inventory(data);
  sameInventory(actual, manifest.entries);
  return { root, data, entries: actual, files: actual.filter(entry => entry.type === 'file').length };
}

async function retireRestoredLeases(root: string) {
  const file = join(root, 'checks.sqlite');
  try { await lstat(file); }
  catch (issue) { if ((issue as { code?: string }).code === 'ENOENT') return; throw issue; }
  const database = new DatabaseSync(file);
  try {
    database.exec('BEGIN IMMEDIATE');
    database.prepare(`UPDATE candidate_checks SET status='error',outcome='runner_error',
      finished=?,lease=NULL,expires=NULL,checksum=NULL WHERE status='running'`).run(Date.now());
    if (database.prepare("SELECT 1 FROM sqlite_schema WHERE name='runner_heartbeats' AND type='table'").get()) {
      database.exec('DELETE FROM runner_heartbeats');
    }
    database.exec('COMMIT');
  } finally { database.close(); }
}

export async function restoreBackup(path: string, destination: string) {
  const source = await verifyBackup(path);
  const target = await outside(source.root, destination);
  const parent = dirname(target);
  const unlock = lockMaintenanceFile(join(parent, '.dualstate-restore.sqlite'));
  let staging: string | undefined;
  try {
    await requireNewDestination(target);
    staging = await mkdtemp(join(parent, '.dualstate-restore-'));
    await cp(source.data, staging, { recursive: true });
    sameInventory(await inventory(staging), source.entries);
    const stats = await inspectGit(staging, true);
    await retireRestoredLeases(staging);
    suspendRestoredWriter(staging);
    resetRestoredEventLineage(staging);
    for (const [project, states] of inspectDatabases(staging)) {
      if (states.length) await relocateWorktrees(join(staging, project, 'git'), project, states, target);
    }
    await requireNewDestination(target);
    await rename(staging, target);
    staging = undefined;
    return { destination: target, files: source.files, ...stats };
  } finally {
    try { if (staging) await rm(staging, { recursive: true, force: true }); } finally { unlock(); }
  }
}
