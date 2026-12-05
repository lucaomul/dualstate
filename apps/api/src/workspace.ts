import type { z } from 'zod';
import { candidateCapacity, candidatePins, checkCandidateCapacity, measureCandidateCapacity } from './candidate-pins.ts';
import {ApplicationJournal} from './builder-application-journal.ts';
import {applicationEvidence} from './builder-application-evidence.ts';
import { requirementKey, testIntentSchema } from './test-intents.ts';
import { ReviewQueue } from './review-queue.ts';
import { PreviewStartBudget } from './preview-budget.ts';
import {PublicationReceipts} from './publication-receipts.ts';
import type {PublicationEvidenceKind} from '../../../packages/shared/src/publication-evidence.ts';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, lstat, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Worker } from 'node:worker_threads';
import type { GitHubPublication, ApprovalCheckEvidence, ConflictDetail, ConflictResolution, FileOperation, GitHubComparison, Impact, Integration, IntegrationApproval, IntegrationPassport, IntegrationReview, Project, ProjectOrigin, RebasePreview, SourceFile, State, StateCommit, StateHistory } from '../../../packages/shared/src/index.ts';
import { isAnalysisInput } from './analysis-paths.ts';
import { checkArchive, MAX_CHECK_ARCHIVE } from './check-archive.ts';
import { previewImageBudget, previewImageBytes } from './preview-images.ts';
import type {PreviewRef} from './preview-target.ts';
import { previewRuntime } from './preview-runtime.ts';
import { repositoryProfile } from './repository-profile.ts';
import { previewEntry, renderStaticPreview } from './application-preview.ts';
import { remoteSource, validateRemoteTree } from './remote.ts';
import { collectBuilderContext, reviewBuilderChanges } from './builder-changes.ts';
import type { BuilderChange, BuilderReceipt } from '../../../packages/shared/src/builder.ts';
import type { RequiredPeerPolicy } from '../../../packages/shared/src/review-policy.ts';
import type { OrganizationIntentEvidence, TestIntent } from '../../../packages/shared/src/intent-policy.ts';
import { inspectOrganizationIntents, type ActiveIntentPolicy } from './intent-evidence.ts';
import type { GitHubApp } from './github.ts';
import { delta, fetchRemote, pushReview, git, InputError, MAX_FILE, MAX_FILES, readBlobs, sourcePath, tree } from './git.ts';

interface RebaseRecord extends RebasePreview { resolutions?: Record<string, ConflictResolution[]> }

interface StateRow { id: string; name: string; owner: string; base: string }
interface IntegrationRecord extends Integration {
  approvalIntent?: IntegrationApproval;
  approvalChecks?: ApprovalCheckEvidence;
  approvalReview?: IntegrationReview;
  approvalIntents?: OrganizationIntentEvidence;
  createdAt?: string;
  resolutions?: Record<string, ConflictResolution[]>;
}
interface GitHubLink { installation: number; repository: number }
interface GitHubImport extends GitHubLink { credential: string }
interface ProjectRow { id: string; name: string }
const branch = (id: string) => 'state/' + id;
const safeAttributes = '* -filter -text -ident !working-tree-encoding !diff !merge\n';
const analysisLimit = 12 * 1024 * 1024;

function stateCommits(log: string): StateCommit[] {
  const fields = log.split('\0');
  const commits: StateCommit[] = [];
  for (let index = 0; index + 2 < fields.length; index += 3) {
    commits.push({ revision: fields[index], at: fields[index + 1], subject: fields[index + 2] });
  }
  return commits;
}

function publicRebase({ resolutions, ...report }: RebaseRecord): RebasePreview {
  void resolutions;
  return report;
}

function publicIntegration({ resolutions, approvalIntent, approvalChecks, approvalReview, approvalIntents, createdAt, ...report }: IntegrationRecord): Integration {
  void resolutions; void approvalIntent; void approvalChecks; void approvalReview; void approvalIntents; void createdAt;
  return report;
}

export class Workspace {
  readonly reviewQueue: ReviewQueue;
  readonly applicationJournal:ApplicationJournal;
  readonly previewStartBudget: PreviewStartBudget;
  readonly publicationReceipts:PublicationReceipts;
  private db: DatabaseSync;
  private root: string;
  private capacity: ReturnType<typeof candidateCapacity.parse>;
  private active = new Set<string>();
  private analyses = 0;
  private blobs = new Map<string, string>();
  private changes = new Map<string, Awaited<ReturnType<typeof delta>>>();
  private intentCache = new Map<string, Promise<OrganizationIntentEvidence>>();
  private cachedPaths = 0;

  private fetchSource: typeof fetchRemote;
  private pushGitHub: typeof pushReview;

  constructor(root: string, database = join(root, 'workspace.sqlite'), fetchSource = fetchRemote, pushGitHub = pushReview, capacity: z.input<typeof candidateCapacity> = {}) {
    this.capacity = candidateCapacity.parse(capacity);
    this.fetchSource = fetchSource;
    this.pushGitHub = pushGitHub;
    this.root = root;
    this.db = new DatabaseSync(database);
    this.db.exec(`
      PRAGMA foreign_keys=ON;
      PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS project_intent_policies(project TEXT PRIMARY KEY REFERENCES projects(id), version INTEGER NOT NULL, requirements TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS project_intent_history(project TEXT REFERENCES projects(id), version INTEGER NOT NULL, actor TEXT NOT NULL, at INTEGER NOT NULL, requirements TEXT NOT NULL, PRIMARY KEY(project,version));
      CREATE TABLE IF NOT EXISTS origins(project TEXT PRIMARY KEY REFERENCES projects(id), url TEXT NOT NULL, branch TEXT NOT NULL, revision TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS github_links(project TEXT PRIMARY KEY REFERENCES projects(id), installation INTEGER NOT NULL, repository INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS github_repositories ON github_links(installation, repository);
      CREATE TABLE IF NOT EXISTS github_updates(project TEXT PRIMARY KEY REFERENCES github_links(project) ON DELETE CASCADE,
        revision TEXT NOT NULL, receivedAt TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS github_deleted_branches(project TEXT PRIMARY KEY REFERENCES github_updates(project) ON DELETE CASCADE);
      CREATE TABLE IF NOT EXISTS github_deliveries(delivery TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS github_revocations(
        installation INTEGER NOT NULL, repository INTEGER NOT NULL, delivery TEXT NOT NULL, PRIMARY KEY(installation,repository)
      );
      CREATE TABLE IF NOT EXISTS github_revalidations(
        installation INTEGER NOT NULL, repository INTEGER NOT NULL, epoch TEXT NOT NULL, PRIMARY KEY(installation,repository)
      );
      CREATE TABLE IF NOT EXISTS states(id TEXT PRIMARY KEY, project TEXT NOT NULL REFERENCES projects(id), name TEXT NOT NULL, owner TEXT NOT NULL, base TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS states_project ON states(project);
      CREATE TABLE IF NOT EXISTS state_archives(id TEXT PRIMARY KEY REFERENCES states(id));

      CREATE TABLE IF NOT EXISTS state_rebases(
        state TEXT PRIMARY KEY REFERENCES states(id), report TEXT NOT NULL, copy TEXT REFERENCES states(id)
      );
      CREATE TABLE IF NOT EXISTS integrations(id TEXT PRIMARY KEY, project TEXT NOT NULL REFERENCES projects(id), report TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS integrations_project ON integrations(project);
      CREATE TABLE IF NOT EXISTS forecasts(project TEXT REFERENCES projects, cache_key TEXT, report TEXT REFERENCES integrations,
        created INTEGER NOT NULL, PRIMARY KEY(project,cache_key));
      CREATE INDEX IF NOT EXISTS forecasts_recent ON forecasts(project,created DESC);
      CREATE TABLE IF NOT EXISTS approved_check_artifacts (
        project TEXT NOT NULL, report TEXT NOT NULL REFERENCES integrations(id), artifact TEXT NOT NULL,
        revision TEXT NOT NULL, sha TEXT NOT NULL, data TEXT NOT NULL, bytes INTEGER NOT NULL,
        PRIMARY KEY(project,report)
      );
      CREATE TABLE IF NOT EXISTS builder_applications (
        project TEXT NOT NULL REFERENCES projects(id), state TEXT NOT NULL REFERENCES states(id),
        proposal TEXT NOT NULL, receipt TEXT NOT NULL, completed INTEGER NOT NULL,
        PRIMARY KEY(project,state,proposal)
      );

    `);
    this.applicationJournal=new ApplicationJournal(this.db);
    this.reviewQueue = new ReviewQueue(this.db);
    this.previewStartBudget = new PreviewStartBudget(this.db);
    this.publicationReceipts=new PublicationReceipts(this.db);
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

  private archived(id: string) {
    return Boolean(this.db.prepare('SELECT 1 FROM state_archives WHERE id=?').get(id));
  }

  private requireActive(id: string) {
    if (this.archived(id)) throw new InputError('Restore the archived state before making changes', 409);
  }

  private async mutation<T>(project: string, action: () => Promise<T>, busyStatus = 409) {
    if (this.active.has(project)) throw new InputError('Another change is in progress. Try again shortly.', busyStatus);
    this.active.add(project);
    try { return await action(); } finally { this.active.delete(project); }
  }

  private async stateInfo(project: string, row: StateRow, head?: string): Promise<State> {
    const repo = this.repo(project);
    const ref = branch(row.id);
    const revision = head ?? await this.head(repo, ref);
    const key = project + ':' + row.base + ':' + revision;
    let changes = this.changes.get(key);
    if (!changes) {
      changes = revision === row.base ? [] : await delta(repo, row.base, revision);
      // The cache keys are immutable Git trees. Bound both job count and path count.
      if (changes.length <= 20_000 && !this.changes.has(key)) {
        while (this.changes.size >= 300 || this.cachedPaths + changes.length > 20_000) {
          const oldest = this.changes.keys().next().value!;
          this.cachedPaths -= this.changes.get(oldest)!.length;
          this.changes.delete(oldest);
        }
        this.changes.set(key, changes);
        this.cachedPaths += changes.length;
      }
    }
    return { ...row, branch: ref, head: revision, archived: this.archived(row.id), changes };
  }

  private async head(repo: string, ref: string) { return (await git(repo, 'rev-parse', '--verify', ref)).trim(); }

  counts() {
    const row = this.db.prepare('SELECT (SELECT count(*) FROM projects) AS projects, (SELECT count(*) FROM states) AS states').get();
    return { projects: Number(row?.projects), states: Number(row?.states) };
  }

  projectIds() {
    return new Set(this.db.prepare('SELECT id FROM projects').all().map(row => String(row.id)));
  }
  async list(allowed?: ReadonlySet<string>) {
    const rows = this.db.prepare('SELECT id,name FROM projects ORDER BY rowid DESC LIMIT 100').all() as unknown as ProjectRow[];
    const selected = rows.filter(row => !allowed || allowed.has(row.id));
    const projects: Project[] = [];
    for (let offset = 0; offset < selected.length; offset += 4) {
      projects.push(...await Promise.all(selected.slice(offset, offset + 4).map(row => this.project(row.id))));
    }
    return projects;
  }

  async project(id: string): Promise<Project> {
    const row = this.requireProject(id);
    const states = this.db.prepare('SELECT id,name,owner,base FROM states WHERE project=? ORDER BY rowid').all(id) as unknown as StateRow[];
    const origin = this.db.prepare('SELECT url,branch,revision FROM origins WHERE project=?').get(id) as unknown as ProjectOrigin | undefined;
    const refs = new Map<string, string>();
    const rows = await git(this.repo(id), 'for-each-ref', '--format=%(refname)%00%(objectname)', 'refs/heads');
    for (const line of rows.trim().split('\n')) {
      const [ref, head] = line.split('\0');
      if (head) refs.set(ref, head);
    }
    const stable = refs.get('refs/heads/main');
    if (!stable) throw new InputError('Stable Git revision is unavailable', 409);
    const result: State[] = [];
    for (let offset = 0; offset < states.length; offset += 4) {
      result.push(...await Promise.all(states.slice(offset, offset + 4).map(state => {
        const head = refs.get('refs/heads/' + branch(state.id));
        if (!head) throw new InputError('State Git revision is unavailable', 409);
        return this.stateInfo(id, state, head);
      })));
    }
    const github = this.githubLink(id) ? true : undefined;
    const githubUpdate = github ? this.db.prepare('SELECT revision, receivedAt FROM github_updates WHERE project=?').get(id) as
      unknown as Project['githubUpdate'] : undefined;
    if(githubUpdate&&this.db.prepare('SELECT 1 FROM github_deleted_branches WHERE project=?').get(id))githubUpdate.deleted=true;
    return { ...row, origin, stable, states: result, github, githubUpdate };
  }

  async create(name: string, files: { path: string; content: string }[], id = randomUUID()) {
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
      await writeFile(join(repo, 'info', 'attributes'), safeAttributes);
      await git(initial, 'init', '--initial-branch=main');
      await writeFile(join(initial, '.git', 'info', 'attributes'), safeAttributes);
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

  async importGit(name: string, url: string, branch: string, github?: GitHubImport, id = randomUUID()) {
    const source = remoteSource(url, branch);
    return this.mutation('remote-import', async () => {
      if (Number(this.db.prepare('SELECT count(*) AS count FROM projects').get()?.count) >= 100) {
        throw new InputError('Workspace project limit reached');
      }
      const repo = this.repo(id);
      try {
        await mkdir(repo, { recursive: true, mode: 0o700 });
        await git(repo, 'init', '--bare', '--initial-branch=main');
        await writeFile(join(repo, 'info', 'attributes'), safeAttributes);
        try { await git(repo, 'check-ref-format', 'refs/heads/' + source.branch); }
        catch { throw new InputError('Invalid source branch'); }
        try { await this.fetchSource(repo, source.url, source.branch, github?.credential); }
        catch { throw new InputError(github
          ? 'GitHub import failed. Check repository permissions, branch access and import limits.'
          : 'Git import failed. Check that the public branch is accessible and within import limits.', 422); }
        const revision = await this.head(repo, 'refs/heads/main^{commit}');
        validateRemoteTree(await tree(repo, revision));
        this.db.exec('BEGIN');
        try {
          this.db.prepare('INSERT INTO projects VALUES (?,?)').run(id, name);
          this.db.prepare('INSERT INTO origins VALUES (?,?,?,?)').run(id, source.url, source.branch, revision);
          if (github) this.db.prepare('INSERT INTO github_links VALUES (?,?,?)').run(id, github.installation, github.repository);
          this.db.exec('COMMIT');
        } catch (error) {
          this.db.exec('ROLLBACK');
          throw error;
        }
      } catch (error) {
        await rm(join(this.root, id), { recursive: true, force: true });
        throw error;
      }
      return this.project(id);
    });
  }

  githubLink(project: string) {
    return this.db.prepare('SELECT installation, repository FROM github_links WHERE project=?').get(project) as
      unknown as GitHubLink | undefined;
  }

  private linkedGitHub(project: string, expected: GitHubLink) {
    const link = this.githubLink(project);
    if (!link || link.installation !== expected.installation || link.repository !== expected.repository) {
      throw new InputError('This project is no longer connected to this GitHub installation', 409);
    }
    this.requireGitHubAccess(link);
    return this.db.prepare('SELECT branch, revision FROM origins WHERE project=?').get(project) as
      unknown as Pick<ProjectOrigin, 'branch' | 'revision'>;
  }

  private githubRevocation(link: GitHubLink) {
    const records = this.db.prepare('SELECT delivery FROM github_revocations WHERE installation=? AND repository IN (0,?) ORDER BY repository')
      .all(link.installation, link.repository);
    return records.map(row => String(row.delivery)).join(':');
  }

  githubAccessBlocked(link: GitHubLink) {
    const revoked = this.githubRevocation(link);
    return Boolean(revoked && this.db.prepare('SELECT epoch FROM github_revalidations WHERE installation=? AND repository=?')
      .get(link.installation, link.repository)?.epoch !== revoked);
  }

  requireGitHubAccess(link: GitHubLink) {
    if (this.githubAccessBlocked(link))
      throw new InputError('GitHub reported that repository access was removed. Revalidate access first.', 409);
  }

  async revalidateGitHub(project: string, link: GitHubLink, verify: () => Promise<void>) {
    return this.mutation(project, async () => {
      const revocation = this.githubRevocation(link);
      await verify();
      if (revocation !== this.githubRevocation(link))
        throw new InputError('A GitHub access update arrived. Refresh and verify again.', 409);
      this.db.prepare(`INSERT INTO github_revalidations VALUES (?,?,?)
        ON CONFLICT(installation,repository) DO UPDATE SET epoch=excluded.epoch`).run(link.installation, link.repository, revocation);
      return { accessBlocked: false };
    });
  }

  private recordGitHubDelivery(delivery: string) {
    const claimed = this.db.prepare('INSERT OR IGNORE INTO github_deliveries VALUES (?)').run(delivery);
    if (claimed.changes === 0) return false;
    this.db.exec('DELETE FROM github_deliveries WHERE rowid <= (SELECT rowid FROM github_deliveries ORDER BY rowid DESC LIMIT 1 OFFSET 10000)');
    return true;
  }

  revokeGitHubAccess(installation: number, repositories: number[] | null, delivery: string) {
    const linked = this.db.prepare('SELECT project,repository FROM github_links WHERE installation=?').all(installation);
    const affected = repositories ? linked.filter(row => repositories.includes(Number(row.repository))) : linked;
    if (!affected.length) return [];
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (!this.recordGitHubDelivery(delivery)) { this.db.exec('COMMIT'); return []; }
      const update = this.db.prepare(`INSERT INTO github_revocations VALUES (?,?,?)
        ON CONFLICT(installation,repository) DO UPDATE SET delivery=excluded.delivery`);
      for (const repository of repositories ? new Set(affected.map(row => Number(row.repository))) : [0]) {
        update.run(installation, repository, delivery);
      }
      for (const row of affected) this.db.prepare('DELETE FROM github_updates WHERE project=?').run(String(row.project));
      this.db.exec('COMMIT');
      return affected.map(row => String(row.project));
    } catch (issue) { this.db.exec('ROLLBACK'); throw issue; }
  }

  recordGitHubUpdate(installation: number, repository: number, branch: string, revision: string, delivery: string, deleted=false) {
    if (this.githubAccessBlocked({ installation, repository })) return [];
    const rows = this.db.prepare(`SELECT link.project FROM github_links AS link
      JOIN origins ON origins.project=link.project
      WHERE link.installation=? AND link.repository=? AND origins.branch=?`).all(installation, repository, branch);
    if (!rows.length) return [];
    this.db.exec('BEGIN');
    try {
      if (!this.recordGitHubDelivery(delivery)) { this.db.exec('COMMIT'); return []; }
      const upsert = this.db.prepare(`INSERT INTO github_updates VALUES (?,?,?)
        ON CONFLICT(project) DO UPDATE SET revision=excluded.revision, receivedAt=excluded.receivedAt`);
      const receivedAt = new Date().toISOString();
      const projects = rows.map(row => String(row.project));
      const deletion=this.db.prepare(deleted?'INSERT OR IGNORE INTO github_deleted_branches VALUES(?)':'DELETE FROM github_deleted_branches WHERE project=?');
      for (const project of projects) {upsert.run(project, revision, receivedAt);deletion.run(project);}
      this.db.exec('COMMIT');
      return projects;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  async fetchGitHub(project: string, url: string, connection: GitHubImport, authorize?: () => void): Promise<GitHubComparison> {
    return this.mutation(project, async () => {
      const origin = this.linkedGitHub(project, connection);
      const source = remoteSource(url, origin.branch);
      const repo = this.repo(project);
      const ref = 'refs/dualstate/github';
      const stable = await this.head(repo, 'refs/heads/main');
      // Keep invalid objects and shallow metadata outside the live repository.
      const scratch = join(this.root, project, 'fetch-' + randomUUID());
      const pending = this.db.prepare('SELECT revision, receivedAt FROM github_updates WHERE project=?').get(project);
      try {
        await mkdir(scratch, { mode: 0o700 });
        await git(scratch, 'init', '--bare', '--initial-branch=main');
        try { await this.fetchSource(scratch, source.url, source.branch, connection.credential, 32); }
        catch { throw new InputError('GitHub fetch failed. Check branch access and import limits.', 422); }
        const revision = await this.head(scratch, 'refs/heads/main^{commit}');
        validateRemoteTree(await tree(scratch, revision));
        const tracked = (await git(repo, 'for-each-ref', '--format=%(objectname)', ref)).trim();
        const previous = tracked || origin.revision;
        if (tracked !== revision) {
          // Copy the validated objects first. The durable tracking ref moves only after the grant is rechecked.
          authorize?.();
          await git(repo, '-c', 'protocol.file.allow=always', 'fetch', '--update-shallow', '--no-tags',
            '--no-recurse-submodules', '--no-write-fetch-head', scratch, 'refs/heads/main');
        }
        const [changes, commonBase, log] = await Promise.all([
          delta(repo, stable, revision),
          git(repo, 'merge-base', stable, revision).then(value => value.trim()).catch(() => undefined),
          git(repo, 'log', '--first-parent', '-z', '--format=%H%x00%aI%x00%s', '--max-count=10', revision, '--'),
        ]);
        authorize?.();
        if (tracked !== revision) await git(repo, 'update-ref', ref, revision, tracked || '0'.repeat(40));
        if (pending) this.db.prepare('DELETE FROM github_updates WHERE project=? AND revision=? AND receivedAt=?')
          .run(project, pending.revision, pending.receivedAt);
        return { stable, previous, revision, changes, commonBase, commits: stateCommits(log) };
      } finally {
        await rm(scratch, { recursive: true, force: true });
      }
    });
  }

  async compareGitHubFile(project: string, link: GitHubLink, stable: string, revision: string, path: string) {
    this.linkedGitHub(project, link);
    sourcePath(path);
    const repo = this.repo(project);
    const [current, fetched] = await Promise.all([
      this.head(repo, 'refs/heads/main'),
      git(repo, 'for-each-ref', '--format=%(objectname)', 'refs/dualstate/github'),
    ]);
    if (current !== stable || fetched.trim() !== revision) throw new InputError('The comparison moved. Fetch and compare again.', 409);
    const [left, right] = await Promise.all([this.comparisonFile(repo, stable, path), this.comparisonFile(repo, revision, path)]);
    if (left === null && right === null) throw new InputError('File not found in either revision', 404);
    return { left, right };
  }

  async branchGitHub(project: string, link: GitHubLink, revision: string, name: string, owner: string, authorize?: () => void) {
    return this.mutation(project, async () => {
      this.linkedGitHub(project, link);
      const current = await git(this.repo(project), 'for-each-ref', '--format=%(objectname)', 'refs/dualstate/github');
      if (current.trim() !== revision) throw new InputError('Fetched revision changed. Fetch and review the comparison again.', 409);
      return this.createWorktreeState(project, name, owner, revision, { authorize });
    });
  }

  async disconnectGitHub(project: string) {
    this.requireProject(project);
    return this.mutation(project, async () => {
      await git(this.repo(project), 'update-ref', '-d', 'refs/dualstate/github');
      this.db.prepare('DELETE FROM github_links WHERE project=?').run(project);
      return { connected: false };
    });
  }

  private async createWorktreeState(project: string, name: string, owner: string, base: string,
    options: { head?: string; copiedFrom?: string; authorize?: () => void } = {}) {
    const { head = base, copiedFrom, authorize } = options;
    const count = this.db.prepare('SELECT count(*) AS count FROM states WHERE project=?').get(project);
    if (Number(count?.count) >= 12) throw new InputError('This project has reached the state limit');
    const repo = this.repo(project);
    const row = { id: randomUUID(), name, owner, base };
    const folder = this.work(project, row.id);
    await mkdir(join(this.root, project, 'work'), { recursive: true });
    authorize?.();
    await git(repo, 'worktree', 'add', '-b', branch(row.id), folder, head);
    this.db.exec('BEGIN');
    try {
      authorize?.();
      this.db.prepare('INSERT INTO states VALUES (?,?,?,?,?)').run(row.id, project, name, owner, base);
      if (copiedFrom) this.db.prepare('UPDATE state_rebases SET copy=? WHERE state=?').run(row.id, copiedFrom);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      await git(repo, 'worktree', 'remove', '--force', folder);
      await git(repo, 'branch', '-D', branch(row.id));
      throw error;
    }
    return this.stateInfo(project, row);
  }

  async createState(project: string, name: string, owner: string, authorize?: () => void) {
    this.requireProject(project);
    return this.mutation(project, async () =>
      this.createWorktreeState(project, name, owner, await this.head(this.repo(project), 'main'), { authorize }));
  }

  private storedRebase(source: string) {
    const row = this.db.prepare('SELECT report,copy FROM state_rebases WHERE state=?').get(source);
    return row ? { report: JSON.parse(String(row.report)) as RebaseRecord, copy: row.copy as string | null } : undefined;
  }

  async previewRebase(project: string, id: string): Promise<RebasePreview> {
    const source = this.stateRow(project, id);
    return this.mutation(project, async () => {
      this.requireActive(id);
      const stable = await this.head(this.repo(project), 'main');
      if (source.base === stable) throw new InputError('This state already uses the current stable base', 409);
      const head = await this.revision(project, id);
      const existing = this.storedRebase(id);
      if (existing?.report.stable === stable && existing.report.head === head &&
          (existing.report.candidate || existing.report.stoppedAt)) return publicRebase(existing.report);
      return this.replayRebase(project, source, stable, head);
    });
  }

  private async replayRebase(project: string, source: StateRow, stable: string, head: string,
    resolutions: Record<string, ConflictResolution[]> = {}): Promise<RebasePreview> {
    const repo = this.repo(project);
    const report: RebaseRecord = { id: randomUUID(), source: source.id, base: source.base, head, stable,
      candidate: null, conflicts: [], details: [], changes: [], resolutions };
    const folder = this.work(project, report.id);
    const applied = new Set<string>();
    let command = ['--onto', stable, source.base];
    await git(repo, 'worktree', 'add', '--detach', folder, head);
    try {
      while (true) {
        try {
          await git(folder, 'rebase', ...command);
        } catch (issue) {
          const conflicts = (await git(folder, 'diff', '--name-only', '--diff-filter=U', '-z')).split('\0').filter(Boolean);
          if (!conflicts.length) throw issue;
          const commit = await this.head(folder, 'REBASE_HEAD');
          const edits = resolutions[commit];
          if (!edits) {
            report.conflicts = conflicts;
            report.stoppedAt = commit;
            report.details = await this.conflictDetails(folder, conflicts);
            break;
          }
          if (applied.has(commit) || edits.length !== conflicts.length || edits.some(edit => !conflicts.includes(edit.path))) {
            throw new InputError('The conflict set changed during replay. Build a fresh preview.', 409);
          }
          applied.add(commit);
          for (const edit of edits) await this.applyResolution(folder, edit);
          // Keep the original commit's other staged edits. A fully empty result drops just this commit.
          const staged = await git(folder, 'diff', '--cached', '--name-only', '-z');
          command = [staged ? '--continue' : '--skip'];
          continue;
        }
        report.candidate = await this.head(folder, 'HEAD');
        report.changes = await delta(repo, stable, report.candidate);
        break;
      }
      if (applied.size !== Object.keys(resolutions).length) {
        throw new InputError('The conflict set changed during replay. Build a fresh preview.', 409);
      }
      const ref = 'refs/dualstate/rebases/' + source.id;
      if (report.candidate) await git(repo, 'update-ref', ref, report.candidate);
      else await git(repo, 'update-ref', '-d', ref);
    } finally { await git(repo, 'worktree', 'remove', '--force', folder); }
    this.db.prepare('INSERT OR REPLACE INTO state_rebases VALUES (?,?,NULL)').run(source.id, JSON.stringify(report));
    return publicRebase(report);
  }

  async resolveRebase(project: string, id: string, preview: string, edits: ConflictResolution[]) {
    const source = this.stateRow(project, id);
    return this.mutation(project, async () => {
      this.requireActive(id);
      const report = this.storedRebase(id)?.report;
      if (!report || report.id !== preview || !report.stoppedAt) throw new InputError('Build a current conflicted preview first', 409);
      if (await this.head(this.repo(project), 'main') !== report.stable ||
          await this.revision(project, id) !== report.head) {
        throw new InputError('Stable or the source state advanced. Build a fresh rebase preview.', 409);
      }
      this.validateResolutions(report.conflicts, report.details, edits);
      return this.replayRebase(project, source, report.stable, report.head,
        { ...report.resolutions, [report.stoppedAt]: edits });
    });
  }

  async copyRebase(project: string, id: string, preview: string, name: string, owner: string, authorize?: () => void) {
    this.stateRow(project, id);
    return this.mutation(project, async () => {
      this.requireActive(id);
      const stored = this.storedRebase(id);
      if (!stored || stored.report.id !== preview || !stored.report.candidate) {
        throw new InputError('Build a clean rebase preview first', 409);
      }
      const { report } = stored;
      authorize?.();
      if (stored.copy) return this.stateInfo(project, this.stateRow(project, stored.copy));
      const repo = this.repo(project);
      if (await this.head(repo, 'main') !== report.stable || await this.revision(project, id) !== report.head) {
        throw new InputError('Stable or the source state advanced. Build a fresh rebase preview.', 409);
      }
      const candidate = await this.head(repo, 'refs/dualstate/rebases/' + id);
      if (candidate !== report.candidate) throw new InputError('Build a fresh rebase preview', 409);
      return this.createWorktreeState(project, name, owner, report.stable, { head: candidate, copiedFrom: id, authorize });
    });
  }

  async rename(project: string, id: string, name: string, owner: string) {
    this.stateRow(project, id);
    this.requireActive(id);
    this.db.prepare('UPDATE states SET name=?,owner=? WHERE project=? AND id=?').run(name, owner, project, id);
    return this.stateInfo(project, this.stateRow(project, id));
  }

  async archive(project: string, id: string, archived: boolean, revision: string) {
    const row = this.stateRow(project, id);
    return this.mutation(project, async () => {
      if (await this.revision(project, id) !== revision) throw new InputError('State has changed. Reload before continuing.', 409);
      if (archived) this.db.prepare('INSERT OR IGNORE INTO state_archives VALUES (?)').run(id);
      else this.db.prepare('DELETE FROM state_archives WHERE id=?').run(id);
      return this.stateInfo(project, row);
    });
  }

  async history(project: string, id: string, offset: number, limit: number, path?: string): Promise<StateHistory> {
    const state = this.stateRow(project, id);
    const repo = this.repo(project);
    const head = await this.revision(project, id);
    const log = await git(repo, 'log', '--first-parent', '-z', '--format=%H%x00%aI%x00%s',
      '--skip=' + offset, '--max-count=' + (limit + 1), path ? head : state.base + '..' + head, '--', ...(path ? [sourcePath(path)] : []));
    const commits = stateCommits(log);
    return { commits: commits.slice(0, limit), next: commits.length > limit ? offset + limit : null };
  }

  async historicalFile(project: string, id: string, path: string, revision: string): Promise<SourceFile> {
    sourcePath(path);
    const head = await this.revision(project, id);
    const repo = this.repo(project);
    try { await git(repo, 'merge-base', '--is-ancestor', revision, head); }
    catch { throw new InputError('Revision is outside this state history', 404); }
    const content = await this.comparisonFile(repo, revision, path);
    if (content === null) throw new InputError('The file is missing at this revision', 404);
    return { path, revision, content };
  }

  async compare(project: string, left: string, right: string, path?: string) {
    this.requireStateAccess(project, left);
    this.requireStateAccess(project, right);
    const [a, b] = await Promise.all([this.revision(project, left), this.revision(project, right)]);
    const repo = this.repo(project);
    const base = (await git(repo, 'merge-base', a, b)).trim();
    const [changes, leftChanges, rightChanges] = await Promise.all([
      delta(repo, a, b), delta(repo, base, a), delta(repo, base, b),
    ]);
    const leftPaths = new Set(leftChanges.map(change => change.path));
    const overlap = rightChanges.filter(change => leftPaths.has(change.path)).map(change => change.path);
    let file: { path: string; left: string | null; right: string | null } | undefined;
    if (path) {
      sourcePath(path);
      const [old, current] = await Promise.all([this.comparisonFile(repo, a, path), this.comparisonFile(repo, b, path)]);
      file = { path, left: old, right: current };
    }
    return { base, changes, overlap, left: { head: a, changed: leftChanges.length }, right: { head: b, changed: rightChanges.length }, file };
  }

  private async comparisonFile(repo: string, revision: string, path: string) {
    const file = (await tree(repo, revision, [path])).find(item => item.path === path);
    if (!file) return null;
    if (!['100644', '100755'].includes(file.mode) || file.size > MAX_FILE) throw new InputError('One version exceeds the inline text comparison limit', 415);
    const text = await git(repo, 'cat-file', 'blob', file.oid);
    if (text.includes('\0') || text.includes('\uFFFD')) throw new InputError('Binary or non-UTF-8 versions cannot be compared inline', 415);
    return text;
  }

  async sourceRevision(project: string, id: string) {
    this.requireStateAccess(project, id);
    return this.revision(project, id);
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

  async save(project: string, id: string, path: string, content: string, revision: string, authorize?: () => void) {
    this.stateRow(project, id);
    sourcePath(path);
    if (Buffer.byteLength(content) > MAX_FILE || content.includes('\0')) throw new InputError('Invalid source content');
    return this.mutation(project, async () => {
      this.requireActive(id);
      const current = await this.revision(project, id);
      if (current !== revision) throw new InputError('State has changed. Reload the file before saving.', 409);
      const folder = this.work(project, id);
      const existing = await tree(this.repo(project), current);
      if (existing.length >= MAX_FILES && !existing.some(entry => entry.path === path)) throw new InputError('State file limit reached');
      if (existing.some(entry => entry.path.toLowerCase() === path.toLowerCase() && entry.path !== path)) throw new InputError('A path with different capitalization already exists');
      const entry = existing.find(row => row.path === path);
      if (entry && !['100644', '100755'].includes(entry.mode)) throw new InputError('Source path must be a regular file');
      if (entry && entry.size > MAX_FILE) throw new InputError('Source exceeds the editor size limit', 413);
      const previous = entry ? await git(this.repo(project), 'cat-file', 'blob', entry.oid) : undefined;
      if (previous?.includes('\0') || previous?.includes('\uFFFD')) throw new InputError('Only UTF-8 text files can be edited', 415);
      if (previous === content) {
        authorize?.();
        return { path, revision, content };
      }
      await this.write(folder, path, content);
      try {
        await git(folder, 'add', '-f', '--', path);
        authorize?.();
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

  async builderContext(project: string, state: string, revision: string, paths: string[]) {
    this.requireStateAccess(project, state, true);
    return collectBuilderContext(this.repo(project), revision, paths);
  }

  async builderReview(project: string, state: string, revision: string, changes: BuilderChange[]) {
    const head = await this.revision(project, state);
    const files = await reviewBuilderChanges(this.repo(project), revision, changes);
    return { stale: this.archived(state) || head !== revision,
      files: files.map(({ kind, path, to, before, after }) => ({ kind, path, to, before, after })) };
  }

  exportAuthoredReviews(actor:string,projects:string[],after:string,limit:number){
    const rows=this.db.prepare(`SELECT * FROM (
      SELECT i.id||':note:'||printf('%03d',n.key) recordKey,i.id report,i.project,'note' kind,json_extract(n.value,'$.text') text,json_extract(n.value,'$.at') at,json_extract(n.value,'$.revision') revision,json_extract(n.value,'$.report') originalReport,NULL decision
      FROM integrations i,json_each(i.report,'$.notes') n WHERE i.project IN (SELECT value FROM json_each(:projects)) AND json_extract(n.value,'$.actor.id')=:actor
      UNION ALL
      SELECT i.id||':review:'||printf('%03d',r.key),i.id,i.project,'review',NULL,json_extract(r.value,'$.at'),json_extract(r.value,'$.revision'),NULL,json_extract(r.value,'$.decision')
      FROM integrations i,json_each(i.report,'$.reviews') r WHERE i.project IN (SELECT value FROM json_each(:projects)) AND json_extract(r.value,'$.actor.id')=:actor
    ) WHERE recordKey>:after ORDER BY recordKey COLLATE BINARY LIMIT :limit`).all({projects:JSON.stringify(projects),actor,after,limit:limit+1});
    return {items:rows.slice(0,limit),next:rows.length>limit?String(rows[limit-1].recordKey):null,consistency:'live-keyset',identity:'Context report/kind/array position; reviews are current retained decisions, not a reconstruction of replaced decisions'};
  }

  exportBuilderApplication(project:string,state:string,proposal:string,base:string,actor:string){
    this.requireProject(project);
    const entry=this.db.prepare('SELECT receipt,completed FROM builder_applications WHERE project=? AND state=? AND proposal=?').get(project,state,proposal);
    if(!entry)return null;
    this.stateRow(project,state);
    return applicationEvidence(entry.receipt,entry.completed,state,base,actor);
  }

  async builderReceipt(project: string, state: string, proposal: string): Promise<BuilderReceipt | null> {
    this.stateRow(project, state);
    const entry = this.db.prepare('SELECT receipt,completed FROM builder_applications WHERE project=? AND state=? AND proposal=?')
      .get(project, state, proposal);
    if (!entry) return null;
    const receipt = JSON.parse(String(entry.receipt)) as BuilderReceipt;
    if (!entry.completed) {
      const current = await this.revision(project, state);
      try { await git(this.repo(project), 'merge-base', '--is-ancestor', receipt.revision, current); }
      catch (issue) {
        if ((issue as { code?: number }).code === 1) return null;
        throw issue;
      }
      this.db.prepare('UPDATE builder_applications SET completed=1 WHERE project=? AND state=? AND proposal=? AND receipt=?')
        .run(project, state, proposal, String(entry.receipt));
    }
    return receipt;
  }

  async changeBuilderDisposition(project: string, state: string, proposal: string, change: () => void) {
    return this.mutation(project, async () => {
      if (await this.builderReceipt(project, state, proposal)) throw new InputError('The proposal was already applied', 409);
      change();
    });
  }

  async applyBuilderChanges(project:string,state:string,proposal:string,actor:string,base:string,changes:BuilderChange[],authorize:(retry:boolean)=>void){
    authorize(true);this.stateRow(project,state);
    const attempt=this.applicationJournal.start(project,state,proposal,actor,base);
    try{const result=await this.applyBuilderChangesOperation(project,state,proposal,actor,base,changes,authorize,attempt);this.applicationJournal.complete(attempt,result.receipt,result.replayed);return result;}
    catch(issue){this.applicationJournal.fail(attempt,issue instanceof InputError?issue.statusCode:null);throw issue;}
  }
  exportBuilderAttempts(project:string,state:string,proposal:string,actor:string,base:string,after:number,limit:number){
    this.stateRow(project,state);return this.applicationJournal.page(project,state,proposal,actor,base,after,limit);
  }

  private async applyBuilderChangesOperation(project: string, state: string, proposal: string, actor: string, base: string,
    changes: BuilderChange[], authorize: (retry: boolean) => void, attempt:number) {
    this.stateRow(project, state);
    return this.mutation(project, async () => {
      const existing = await this.builderReceipt(project, state, proposal);
      authorize(Boolean(existing));
      if (existing) return { receipt: existing, replayed: true };
      this.requireActive(state);
      const repo = this.repo(project);
      if (await this.revision(project, state) !== base)
        throw new InputError('The state advanced. Request a fresh proposal.', 409);
      const folder = this.work(project, state);
      if (await git(folder, 'status', '--porcelain', '--untracked-files=all'))
        throw new InputError('The managed worktree has pending changes', 409);
      const files = await reviewBuilderChanges(repo, base, changes);
      const scratch = join(this.root, project, 'proposal-' + randomUUID());
      await git(repo, 'worktree', 'add', '--detach', scratch, base);
      let revision: string;
      try {
        for (const file of files) {
          if (file.to || file.after === null) await rm(join(scratch, file.path));
          if (file.after !== null) await this.write(scratch, file.to ?? file.path, file.after);
        }
        await git(scratch, 'add', '-f', '-A', '--', ...files.flatMap(file => file.to ? [file.path, file.to] : [file.path]));
        for (const file of files) {
          if (file.to && file.executable) await git(scratch, 'update-index', '--chmod=+x', '--', file.to);
        }
        await git(scratch, 'commit', '-m', 'Apply reviewed Builder proposal ' + proposal);
        revision = await this.head(scratch, 'HEAD');
      } finally {
        await git(repo, 'worktree', 'remove', '--force', scratch);
      }
      authorize(false);
      const receipt: BuilderReceipt = { state, base, revision, actor, acceptedAt: new Date().toISOString(),
        files: files.map(({ kind, path, to }) => ({ kind, path, to })) };
      this.applicationJournal.prepared(attempt,receipt);
      this.db.prepare(`INSERT INTO builder_applications VALUES(?,?,?,?,0)
        ON CONFLICT(project,state,proposal) DO UPDATE SET receipt=excluded.receipt,completed=0`)
        .run(project, state, proposal, JSON.stringify(receipt));
      // Git advances the managed worktree to one commit. A pending receipt can be recovered
      // after interruption by checking whether that exact commit is reachable from the state.
      try {
        await git(folder, 'merge', '--ff-only', '--no-edit', revision);
      } catch {
        const applied = await this.builderReceipt(project, state, proposal);
        if (applied) return { receipt: applied, replayed: false };
        if (await this.revision(project, state) === base && await git(folder, 'status', '--porcelain', '--untracked-files=all'))
          await git(folder, 'reset', '--hard', base);
        throw new InputError('The proposal could not be applied to this state', 409);
      }
      this.db.prepare('UPDATE builder_applications SET completed=1 WHERE project=? AND state=? AND proposal=?').run(project, state, proposal);
      return { receipt, replayed: false };
    });
  }

  async transform(project: string, id: string, operation: FileOperation, preview: boolean, authorize?: () => void) {
    const state = this.stateRow(project, id);
    const repo = this.repo(project);
    const path = sourcePath(operation.path);
    const to = operation.operation === 'rename' ? sourcePath(operation.to) : undefined;
    const run = async () => {
      if (!preview) this.requireActive(id);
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
      if (preview) {
        const report = await this.report(repo, state.base, current, [
          { path, content: null }, ...(to ? [{ path: to, content }] : []),
        ]);
        authorize?.();
        return report;
      }

      const folder = this.work(project, id);
      authorize?.();
      try {
        if (to) await this.write(folder, to, content);
        await rm(join(folder, path));
        const affected = to ? [path, to] : [path];
        await git(folder, 'add', '-f', '-A', '--', ...affected);
        if (to && entry.mode === '100755') await git(folder, 'update-index', '--chmod=+x', '--', to);
        authorize?.();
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

  private async snapshot(repo: string, rev: string, signal?: AbortSignal) {
    const entries = (await tree(repo, rev)).filter(entry =>
      ['100644', '100755'].includes(entry.mode) && isAnalysisInput(entry.path));
    if (entries.length > MAX_FILES || entries.some(entry => entry.size > MAX_FILE) ||
        entries.reduce((sum, entry) => sum + entry.size, 0) > analysisLimit) {
      throw new InputError('JavaScript/TypeScript snapshot exceeds analysis limits', 413);
    }
    const contents = new Map<string, string>();
    const missing = new Map<string, number>();
    for (const { oid, size } of entries) {
      const cached = this.blobs.get(oid);
      if (cached === undefined) missing.set(oid, size);
      else contents.set(oid, cached);
    }
    const blobs = [...missing];
    for (let offset = 0; offset < blobs.length; offset += 128) {
      signal?.throwIfAborted();
      const batch = blobs.slice(offset, offset + 128);
      const values = await readBlobs(repo, batch.map(([oid]) => oid), batch.reduce((sum, [, size]) => sum + size, 0), signal);
      for (const [oid, bytes] of values) {
        const content = bytes.toString('utf8');
        contents.set(oid, content);
        if (this.blobs.size >= 300) this.blobs.delete(this.blobs.keys().next().value!);
        this.blobs.set(oid, content);
      }
    }
    return new Map(entries.map(({ path, oid }) => [path, contents.get(oid)!] as const).sort(([a], [b]) => a.localeCompare(b)));
  }

  private async report(repo: string, base: string, head: string, proposed: { path: string; content: string | null }[] = [], signal?: AbortSignal): Promise<Impact> {
    if (this.analyses >= 2) throw new InputError('Analysis capacity is busy. Try again shortly.', 429);
    this.analyses++;
    try {
      signal?.throwIfAborted();
      const before = await this.snapshot(repo, base, signal);
      const after = base === head ? new Map(before) : await this.snapshot(repo, head, signal);
      const changed = (await delta(repo, base, head)).map(change => change.path);
      for (const edit of proposed) {
        if (edit.content === null) after.delete(edit.path);
        else if (isAnalysisInput(edit.path)) after.set(edit.path, edit.content);
        if (!changed.includes(edit.path)) changed.push(edit.path);
      }
      signal?.throwIfAborted();
      return await new Promise<Impact>((resolve, reject) => {
        const worker = new Worker(new URL(import.meta.url.endsWith('.ts') ? './worker.ts' : './worker.js', import.meta.url), {
          workerData: { before, after, changed },
          resourceLimits: { maxOldGenerationSizeMb: 256 },
          execArgv: [],
        });
        const timer = setTimeout(() => {
          void worker.terminate();
          reject(new InputError('Static analysis timed out', 503));
        }, 12_000);
        worker.on('message', (message: { type?: string; report?: Impact }) => {
          if (message.type === 'impact' && message.report) resolve(message.report);
        });
        worker.once('error', reject);
        worker.once('exit', code => reject(new Error('Analysis worker exited with code ' + code)));
        const cancel = () => {
          void worker.terminate();
          reject(new InputError('Static analysis cancelled', 409));
        };
        signal?.addEventListener('abort', cancel, { once: true });
        worker.once('exit', () => {
          clearTimeout(timer);
          signal?.removeEventListener('abort', cancel);
        });
      });
    } finally { this.analyses--; }
  }

  async analysisTarget(project: string, id: string) {
    return { base: this.stateRow(project, id).base, revision: await this.revision(project, id) };
  }

  runAnalysis(project: string, base: string, revision: string, signal: AbortSignal) {
    return this.report(this.repo(project), base, revision, [], signal);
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
      .map(row => publicIntegration(JSON.parse(String(row.report)) as IntegrationRecord));
  }

  private integration(project: string, id: string): IntegrationRecord {
    const row = this.db.prepare('SELECT report FROM integrations WHERE project=? AND id=?').get(project, id);
    if (!row) throw new InputError('Integration not found', 404);
    const report: IntegrationRecord = JSON.parse(String(row.report));
    if (report?.id !== id) throw new InputError('Integration report identity is inconsistent', 409);
    return report;
  }

  private update(project: string, report: IntegrationRecord) {
    this.db.prepare('UPDATE integrations SET report=? WHERE project=? AND id=?').run(JSON.stringify(report), project, report.id);
    return publicIntegration(report);
  }

  private async selectedCommit(repo: string, folder: string, state: { head: string; base: string; paths: string[] }) {
    const changed = new Set((await delta(repo, state.base, state.head)).map(change => change.path));
    if (state.paths.some(path => !changed.has(sourcePath(path)))) {
      throw new InputError('One or more selected files are absent from this state’s diff', 409);
    }
    const patch = await git(repo, 'diff', '--binary', '--full-index', '--no-ext-diff', '--no-textconv',
      '--no-renames', state.base, state.head, '--', ...state.paths);
    const patchPath = folder + '.patch';
    await writeFile(patchPath, patch, { mode: 0o600, flag: 'wx' });
    try {
      await git(repo, 'worktree', 'add', '--detach', folder, state.base);
      try {
        await git(folder, 'apply', '--index', '--whitespace=nowarn', patchPath);
        await git(folder, 'commit', '-m', 'Select ' + state.paths.length + ' files from development state');
        return await this.head(folder, 'HEAD');
      } finally { await git(repo, 'worktree', 'remove', '--force', folder); }
    } finally { await rm(patchPath, { force: true }); }
  }

  private async conflictDetails(folder: string, conflicts: string[]): Promise<ConflictDetail[]> {
    const paths = conflicts.slice(0, 12);
    const rows = (await git(folder, 'ls-files', '--unmerged', '-z', '--', ...paths)).split('\0').filter(Boolean);
    const details = new Map(paths.map(path => [path, { path, versions: [] } as ConflictDetail]));
    const sides = { '1': 'base', '2': 'candidate', '3': 'incoming' } as const;
    for (const row of rows) {
      const separator = row.indexOf('\t');
      const [mode, blob, stage] = row.slice(0, separator).split(' ');
      const detail = details.get(row.slice(separator + 1));
      const side = sides[stage as keyof typeof sides];
      if (!detail || !side) continue;
      let content: string | null = null;
      if (['100644', '100755'].includes(mode) && Number(await git(folder, 'cat-file', '-s', blob)) <= 16_384) {
        const text = await git(folder, 'cat-file', 'blob', blob);
        if (!text.includes('\0') && !text.includes('\uFFFD')) content = text;
      }
      detail.versions.push({ side, content });
    }
    return [...details.values()];
  }

  private validateResolutions(conflicts: string[], versions: ConflictDetail[], edits: ConflictResolution[]) {
    if (!conflicts.length || conflicts.length !== versions.length) {
      throw new InputError('Build a preview with at most 12 conflicts before attempting inline resolution', 409);
    }
    const details = new Map(versions.map(detail => [detail.path, detail]));
    if (edits.length !== conflicts.length || new Set(edits.map(edit => sourcePath(edit.path))).size !== edits.length) {
      throw new InputError('Provide one resolution for every conflicting path');
    }
    for (const edit of edits) {
      const detail = details.get(edit.path);
      if (!detail) throw new InputError('Only conflicting paths can be resolved');
      if ('content' in edit) {
        if (!detail.versions.some(version => version.content !== null) ||
            Buffer.byteLength(edit.content) > MAX_FILE || edit.content.includes('\0')) {
          throw new InputError('Manual resolution is available for bounded UTF-8 text conflicts');
        }
      } else if (edit.use !== 'delete' && !detail.versions.some(version => version.side === edit.use)) {
        throw new InputError('The selected version is absent. Choose remove file to resolve to a deletion.');
      }
    }
  }

  private async applyResolution(folder: string, edit: ConflictResolution) {
    if ('content' in edit) {
      await this.write(folder, edit.path, edit.content);
    } else if (edit.use === 'delete') {
      await git(folder, 'rm', '--force', '--', edit.path);
      return;
    } else {
      await git(folder, 'checkout', edit.use === 'candidate' ? '--ours' : '--theirs', '--', edit.path);
    }
    await git(folder, 'add', '-f', '--', edit.path);
  }

  async checkpoint(project:string,state:string,checkpoint:string) {
    await this.previewRevision(project,{state,checkpoint},checkpoint);
    const repo=this.repo(project);
    const [info,paths]=await Promise.all([
      git(repo,'show','-s','--format=%aI%x00%s',checkpoint),
      git(repo,'diff-tree','--root','--first-parent','-m','--no-commit-id','--no-renames','--name-only','-z','-r',checkpoint),
    ]);
    const [at,subject]=info.trimEnd().split('\0');
    const reports=this.db.prepare(`SELECT id,json_extract(report,'$.candidate') candidate,json_extract(report,'$.approved') approved FROM integrations
      WHERE project=? AND (json_extract(report,'$.candidate')=? OR EXISTS (SELECT 1 FROM json_each(integrations.report,'$.states') s
      WHERE json_extract(s.value,'$.id')=? AND json_extract(s.value,'$.head')=?)) ORDER BY rowid DESC LIMIT 20`).all(project,checkpoint,state,checkpoint)
      .map(row=>({id:String(row.id),candidate:row.candidate?.toString()??null,approved:!!row.approved}));
    return {revision:checkpoint,at,subject,changed:[...new Set(paths.split('\0').filter(Boolean))].slice(0,200),reports};
  }
  forecasts(project:string) {
    this.requireProject(project);
    return this.db.prepare('SELECT f.created,i.report FROM forecasts f JOIN integrations i ON i.id=f.report AND i.project=f.project WHERE f.project=? ORDER BY f.created DESC,f.rowid DESC LIMIT 12').all(project)
      .map(row=>{const r=JSON.parse(String(row.report)) as Integration;
        return {report:r.id,created:Number(row.created),stable:r.stable,states:r.states,candidate:r.candidate,conflicts:r.conflicts,diagnostics:r.impact?.diagnostics.length??null,approved:r.approved};});
  }
  async forecast(project:string,stable:string,states:{id:string;head:string}[],authorize:()=>void) {
    this.requireProject(project);
    return this.mutation(project,async()=>{
      if(await this.revision(project,'stable')!==stable)throw new InputError('Stable changed. Reload the selected combination.',409);
      for(const s of states) {
        this.requireStateAccess(project,s.id,true);
        if(await this.revision(project,s.id)!==s.head)throw new InputError('A selected state changed. Reload its revision.',409);
      }
      authorize();
      // Merge order is part of the evidence. Reversing the inputs can change the first conflict.
      const key=createHash('sha256').update(JSON.stringify([1,stable,states.map(s=>[s.id,s.head])])).digest('hex');
      const cached=this.db.prepare('SELECT report FROM forecasts WHERE project=? AND cache_key=?').get(project,key);
      if(cached)return {report:String(cached.report),reused:true};
      const count=this.db.prepare('SELECT count(*) n FROM forecasts WHERE project=? AND created>?').get(project,Date.now()-3_600_000);
      if(Number(count?.n)>=12)throw new InputError('This project reached its twelve new forecasts per hour',429);
      const result = await this.buildPreview(project, stable, states, authorize, undefined, {}, key);
      return {report:result.id,reused:false};
    });
  }

  async preview(project: string, ids: string[], selected: Record<string, string[]> = {}, authorize?: () => void) {
    this.requireProject(project);
    return this.mutation(project, async () => {
      const stable = await this.head(this.repo(project), 'main');
      for (const id of ids) this.requireActive(id);
      const states = await Promise.all(ids.map(async id => ({
        id, head: await this.revision(project, id), paths: selected[id],
      })));
      return this.buildPreview(project, stable, states, authorize);
    });
  }

  private async buildPreview(project: string, stable: string, states: Integration['states'], authorize?: () => void,
    previous?: IntegrationRecord, resolutions: Record<string, ConflictResolution[]> = {}, forecastKey?: string) {
    const repo = this.repo(project);
    await checkCandidateCapacity(repo,this.capacity);
    const report: IntegrationRecord = { id: randomUUID(), createdAt: new Date().toISOString(), stable, states, candidate: null, conflicts: [],
      impact: null, tests: 'unavailable', approved: false, notes: previous?.notes ?? [],
      previousReport: previous?.id, resolutions };
    const folder = this.work(project, report.id);
    await mkdir(join(this.root, project, 'work'), { recursive: true });
    await git(repo, 'worktree', 'add', '--detach', folder, stable);
    try {
      for (const state of states) {
        const incoming = state.paths
          ? await this.selectedCommit(repo, this.work(project, report.id + '-' + state.id),
            { head: state.head, base: this.stateRow(project, state.id).base, paths: state.paths })
          : state.head;
        try {
          await git(folder, 'merge', '--no-ff', '--no-edit', incoming);
          if (resolutions[state.id]) throw new InputError('The conflict set changed during replay. Create a fresh preview.', 409);
        }
        catch (error) {
          const conflicts = (await git(folder, 'diff', '--name-only', '--diff-filter=U', '-z')).split('\0').filter(Boolean);
          if (!conflicts.length) throw error;
          const edits = resolutions[state.id];
          if (!edits) {
            report.conflicts = conflicts;
            report.conflictedState = state.id;
            report.conflictDetails = await this.conflictDetails(folder, conflicts);
            break;
          }
          if (edits.length !== conflicts.length || edits.some(edit => !conflicts.includes(edit.path))) {
            throw new InputError('The conflict set changed during replay. Create a fresh preview.', 409);
          }
          for (const edit of edits) await this.applyResolution(folder, edit);
          await git(folder, 'commit', '-m', 'Resolve integration conflicts');
        }
      }
      if (!report.conflicts.length) {
        report.candidate = await this.head(folder, 'HEAD');
        if (report.candidate === stable) throw new InputError('The selected states have no changes to integrate');
        report.impact = await this.report(repo, stable, report.candidate);
      }
    } finally { await git(repo, 'worktree', 'remove', '--force', folder); }

    const ref = 'refs/dualstate/integrations/' + report.id;
    if (report.candidate) {
      // The merge may have materialized additional loose objects since preflight.
      await checkCandidateCapacity(repo,this.capacity);
      authorize?.();
      await git(repo, 'update-ref', ref, report.candidate, '');
    }
    try {
      // Membership can change while Git is pinning the candidate.
      authorize?.();
      this.db.exec('BEGIN IMMEDIATE');
      try {
        this.db.prepare('INSERT INTO integrations VALUES (?,?,?)').run(report.id, project, JSON.stringify(report));
        if (forecastKey) {
          this.db.prepare('INSERT INTO forecasts VALUES (?,?,?,?)').run(project, forecastKey, report.id, Date.now());
        }
        this.db.exec('COMMIT');
      } catch (error) {
        this.db.exec('ROLLBACK');
        throw error;
      }
    } catch (error) {
      if (report.candidate) await git(repo, 'update-ref', '-d', ref, report.candidate);
      throw error;
    }
    return publicIntegration(report);
  }

  approvals(project: string, limit: number, offset: number) {
    this.requireProject(project);
    return this.db.prepare(`SELECT report FROM integrations WHERE project=? AND json_extract(report,'$.approved')=1
      ORDER BY COALESCE(json_extract(report,'$.approval.at'),'') DESC,rowid DESC LIMIT ? OFFSET ?`)
      .all(project, limit, offset).map(row => {
        const report = JSON.parse(String(row.report)) as Integration;
        return { report: report.id, revision: report.candidate, approval: report.approval ?? null };
      });
  }

  private async verifyCandidatePin(project: string, report: Integration) {
    if (!report.candidate) return;
    const pins = await candidatePins(this.repo(project),[report.id]).catch(() => undefined);
    if (pins?.get(report.id) !== report.candidate) throw new InputError('Candidate pin is missing or inconsistent with the report', 409);
  }

  candidateStorage(project: string) {
    this.requireProject(project);
    return measureCandidateCapacity(this.repo(project), this.capacity);
  }

  async checkCandidate(project: string, id: string) {
    const report = this.integration(project, id);
    if (!report.candidate || report.approved || report.conflicts.length || !report.impact) {
      throw new InputError('Build a clean integration candidate before requesting checks', 409);
    }
    const repo = this.repo(project);
    if (await this.head(repo, 'main') !== report.stable) throw new InputError('Stable advanced. Create a fresh preview.', 409);
    await this.requireCurrentInputs(project, report);
    await this.verifyCandidatePin(project, report);
    return report.candidate;
  }

  async dispatchCandidateCheck<T>(project: string, report: string, revision: string, dispatch: () => T) {
    return this.mutation(project, async () => {
      if (await this.checkCandidate(project, report) !== revision)
        throw new InputError('The selected candidate revision changed', 409);
      return dispatch();
    }, 429);
  }

  async organizationIntentEvidence(project: string, reportId: string, policy?: ActiveIntentPolicy) {
    const report = this.integration(project, reportId);
    if (report.approved) return report.approvalIntents;
    if (!report.candidate || !policy?.paths.length) return;
    const key = [project, report.stable, report.candidate, policy.organization, policy.version].join(':');
    let evidence = this.intentCache.get(key);
    if (!evidence) {
      if (this.intentCache.size >= 64) this.intentCache.delete(this.intentCache.keys().next().value!);
      evidence = inspectOrganizationIntents(this.repo(project), report.stable, report.candidate, policy).catch(issue => {
        this.intentCache.delete(key);
        throw issue;
      });
      this.intentCache.set(key, evidence);
    }
    return evidence;
  }

  requireProjectAccess(project: string) { this.requireProject(project); }

  requireStateAccess(project: string, id: string, writable = false) {
    this.stateRow(project, id);
    if (writable) this.requireActive(id);
  }

  requireIntegration(project: string, id: string) { this.integration(project, id); }

  integrationReport(project: string, id: string) { return publicIntegration(this.integration(project, id)); }

  async passport(project: string, id: string): Promise<Omit<IntegrationPassport, 'checks'>> {
    const original = this.integration(project, id);
    await this.verifyCandidatePin(project, original);
    const repo = this.repo(project);
    const entry = 'index.html';
    const [heads, files] = await Promise.all([
      git(repo, 'for-each-ref', '--format=%(refname)%00%(objectname)', 'refs/heads/main',
        ...original.states.map(state => 'refs/heads/' + branch(state.id))),
      original.candidate ? tree(repo, original.candidate, [entry, 'package.json', 'package-lock.json']) : [],
    ]);
    const refs = new Map(heads.trim().split('\n').filter(Boolean).map(line => {
      const [ref, head] = line.split('\0');
      return [ref, head];
    }));
    const current = refs.get('refs/heads/main');
    if (!current) throw new InputError('Stable Git revision is unavailable', 409);
    const regular = files.filter(file => ['100644', '100755'].includes(file.mode));
    const runtime = original.candidate ? await previewRuntime(repo, original.candidate, files) : null;
    const report = this.integration(project, id);
    const inputs = report.states.map(state => ({ state: state.id, revision: state.head,
      currentRevision: refs.get('refs/heads/' + branch(state.id)) ?? null, archived: this.archived(state.id),
      selectedPaths: state.paths ?? null }));
    const stale = current !== report.stable || inputs.some(input => input.archived || input.revision !== input.currentRevision);
    const html = regular.some(file => file.path === entry && file.size <= MAX_FILE);
    const { impact, candidate } = report;
    const analysis = impact && {
      diagnostics: impact.diagnostics, symbols: impact.symbols, removedExports: impact.removedExports,
      affected: impact.affected, tests: impact.tests, unsupported: impact.unsupported,
    };
    return {
      version: 1, project, report: id, pathIntents: report.pathIntents ?? [], previousReport: report.previousReport ?? null, createdAt: report.createdAt ?? null,
      observedAt: new Date().toISOString(), stable: { base: report.stable, current }, inputs,
      freshness: report.approved ? 'integrated' : stale ? 'stale' : 'current',
      merge: { status: report.expiredCandidate ? 'expired' : candidate ? 'candidate' : 'conflict',
        revision: candidate ?? report.expiredCandidate?.revision ?? null,
        ...(report.expiredCandidate && {expiredAt:report.expiredCandidate.at}), conflicts: report.conflicts,
        stoppedAt: report.conflictedState ?? null },
      changedFiles: impact?.changed ?? null, analysis,
      preview: { entry, staticHtml: !candidate ? 'no_candidate' : html ? 'entry_detected' : 'unavailable',
        runtime },
      reviews: report.reviews ?? [],
      approval: { approved: report.approved, decision: report.approval ?? null, checkEvidence: report.approved ? report.approvalChecks ?? null : null, peerReview: report.approved ? report.approvalReview : undefined },
      publication: report.publication ?? null,
      publicationEvidence:this.publicationReceipts.list(project,id,report.candidate??null),
    };
  }

  async exportCandidate(project: string, id: string, revision: string) {
    const report = this.integration(project, id);
    if (report.candidate !== revision) throw new InputError('Candidate revision does not match the lease', 409);
    const repo = this.repo(project);
    await this.verifyCandidatePin(project, report);
    return this.boundedCheckArchive(repo, revision);
  }

  async exportStateCheck(project: string, state: string, revision: string) {
    this.requireStateAccess(project, state);
    const repo = this.repo(project);
    try { await git(repo, 'merge-base', '--is-ancestor', revision, await this.revision(project, state)); }
    catch { throw new InputError('State check revision is no longer available', 409); }
    return this.boundedCheckArchive(repo, revision);
  }

  private async boundedCheckArchive(repo: string, revision: string) {
    const archive = await checkArchive(repo, revision);
    if (archive.length > MAX_CHECK_ARCHIVE) throw new InputError('Candidate exceeds the check archive limit', 413);
    return archive;
  }

  private async requireCurrentInputs(project: string, report: Integration) {
    for (const state of report.states) {
      this.requireActive(state.id);
      if (await this.revision(project, state.id) !== state.head) {
        throw new InputError('A selected state has changed. Create a fresh preview.', 409);
      }
    }
  }

  async previewRevision(project: string, target: PreviewRef, expectedRevision?: string) {
    let revision: string | null;
    if ('state' in target) {
      revision=await this.revision(project,target.state);
      if(target.checkpoint) {
        try {await git(this.repo(project),'merge-base','--is-ancestor',target.checkpoint,revision);}
        catch {throw new InputError('Checkpoint is outside this state history',404);}
        revision=target.checkpoint;
      }
    }
    else {
      const report=this.integration(project,target.report);
      if (!target.input) {
        if (report.expiredCandidate) throw new InputError('Candidate preview expired', 410);
        await this.verifyCandidatePin(project, report);
        revision = report.candidate;
      }
      else if(target.input==='stable') revision=report.stable;
      else {
        const input=report.states.find(state=>state.id===target.input);
        if(!input) throw new InputError('State is outside this integration report',404);
        revision=input.head;
      }
    }
    if (!revision) throw new InputError('Build a clean integration candidate first', 409);
    if (expectedRevision && expectedRevision !== revision) throw new InputError('The preview target changed. Open the latest revision to refresh.', 409);
    return revision;
  }

  async bindStateEvidence<T>(project:string,state:string,expected:string,path:string|undefined,record:()=>T) {
    return this.mutation(project,async()=>{
      if (state !== 'stable') this.requireActive(state);
      if (await this.revision(project,state) !== expected)
        throw new InputError('The state revision changed. Refresh the evidence before continuing.',409);
      if (path) {
        sourcePath(path);
        const entries=await tree(this.repo(project),expected,[path]);
        if (!entries.some(entry=>entry.path===path && ['100644','100755'].includes(entry.mode)))
          throw new InputError('The confirmed path is absent from this state revision',409);
      }
      return record();
    });
  }

  async discoverRepository(project: string, state: string, expected: string) {
    const revision = await this.revision(project, state);
    if (revision !== expected) throw new InputError('The state revision changed. Reload before inspecting the repository.', 409);
    const repo = this.repo(project);
    const files = (await tree(repo, revision)).filter(file => ['100644', '100755'].includes(file.mode));
    const manifest = files.find(file => file.path === 'package.json' && file.size <= 64 * 1024);
    const text = manifest && await git(repo, 'cat-file', 'blob', manifest.oid);
    const manifests = files.filter(file => file.path.endsWith('/package.json') && !file.path.split('/').includes('node_modules'));
    const selected = manifests.slice(0,16);
    const readable = selected.filter(file => file.size <= 64 * 1024);
    const blobs = readable.length ? await readBlobs(repo,[...new Set(readable.map(file => file.oid))], 16 * 64 * 1024) : new Map<string,Buffer>();
    return repositoryProfile(revision, files.map(file => file.path), text,
      selected.map(file => ({path:file.path,text:blobs.get(file.oid)?.toString('utf8')})), manifests.length - selected.length);
  }

  async previewLocation(project:string,target:PreviewRef,revision:string,location:{path:string;line:number;oid:string;tag:string}) {
    sourcePath(location.path);
    await this.previewRevision(project,target,revision);
    const repo=this.repo(project);
    const entry=(await tree(repo,revision,[location.path])).find(file=>file.path===location.path && file.oid===location.oid && file.size<=MAX_FILE);
    if(!entry) return null;
    const content=await git(repo,'cat-file','blob',entry.oid);
    const line=content.split('\n')[location.line-1];
    if(line===undefined) return null;
    return {path:location.path,line:location.line,tag:location.tag,snippet:line.slice(0,320),revision};
  }
  async previewArchive(project:string,target:PreviewRef,expected:string) {
    const revision=await this.previewRevision(project,target,expected);
    return this.boundedCheckArchive(this.repo(project),revision);
  }

  async applicationRuntime(project: string, target: PreviewRef, expectedRevision: string) {
    const revision = await this.previewRevision(project, target, expectedRevision);
    const repo = this.repo(project);
    const files = await tree(repo, revision, ['package.json', 'package-lock.json']);
    return previewRuntime(repo, revision, files);
  }

  async applicationPreview(project: string, target: PreviewRef, entry: string, expectedRevision?: string) {
    const revision = await this.previewRevision(project, target, expectedRevision);
    const path = previewEntry(entry);
    const repo = this.repo(project);
    const fileMap = new Map((await tree(repo, revision)).filter(file => ['100644', '100755'].includes(file.mode)).map(file => [file.path, file]));
    const text = async (path: string) => {
      const file = fileMap.get(path);
      if (!file || file.size > MAX_FILE) return undefined;
      const content = await git(repo, 'cat-file', 'blob', file.oid);
      return content.includes('\0') || content.includes('\uFFFD') ? undefined : content;
    };
    const html = await text(path);
    if (html === undefined) throw new InputError('No supported HTML entry exists at ' + path + ' in this revision', 404);
    return renderStaticPreview(revision, path, html, text, async paths => {
      const selected = new Map<string, string>();
      let bytes = 0;
      for (const path of paths) {
        const file = fileMap.get(path);
        if (!file || file.size > previewImageBytes || bytes + file.size > previewImageBudget) continue;
        selected.set(path, file.oid);
        bytes += file.size;
      }
      if (!selected.size) return new Map();
      const blobs = await readBlobs(repo, [...new Set(selected.values())], previewImageBudget);
      return new Map([...selected].map(([path, oid]) => [path, blobs.get(oid)!]));
    });
  }

  async candidatePatch(project: string, id: string, path: string) {
    sourcePath(path);
    const report = this.integration(project, id);
    if (!report.candidate) throw new InputError('Build a clean candidate before reviewing its patch', 409);
    await this.verifyCandidatePin(project, report);
    try {
      const diff = await git(this.repo(project), 'diff', '--no-ext-diff', '--no-textconv',
        report.stable, report.candidate, '--', path);
      if (Buffer.byteLength(diff) > 512 * 1024) throw new InputError('Diff exceeds the inline review limit', 413);
      return { diff };
    } catch (error) {
      if ((error as { code?: string }).code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
        throw new InputError('Diff exceeds the inline review limit', 413);
      }
      throw error;
    }
  }

  async resolveIntegration(project: string, id: string, edits: ConflictResolution[], authorize?: () => void) {
    return this.mutation(project, async () => {
      const report = this.integration(project, id);
      if (!report.conflictedState) throw new InputError('Build a conflicted integration preview first', 409);
      this.validateResolutions(report.conflicts, report.conflictDetails ?? [], edits);
      if (await this.head(this.repo(project), 'main') !== report.stable) {
        throw new InputError('Stable advanced. Create a fresh preview.', 409);
      }
      for (const state of report.states) {
        this.requireActive(state.id);
        if (await this.revision(project, state.id) !== state.head) {
          throw new InputError('A selected state has changed. Create a fresh preview.', 409);
        }
      }
      return this.buildPreview(project, report.stable, report.states, authorize, report,
        { ...report.resolutions, [report.conflictedState]: edits });
    });
  }

  note(project: string, id: string, content: string, actor: IntegrationApproval['actor'], expected?: string,
    authorize?: () => void) {
    return this.mutation(project, async () => {
      const report = this.integration(project, id);
      const revision = report.candidate ?? report.stable;
      if (expected !== undefined && expected !== revision) throw new InputError('The selected review revision changed', 409);
      authorize?.();
      if (report.notes.length >= 100) throw new InputError('This integration has reached the note limit');
      report.notes.push({ text: content, at: new Date().toISOString(), actor, report: id, revision });
      return this.update(project, report);
    });
  }

  async reviewIntegration(project: string, id: string, revision: string, decision: IntegrationReview['decision'],
    actor: IntegrationReview['actor'], authorize: () => void) {
    return this.mutation(project, async () => {
      const report = this.integration(project, id);
      if (report.approved || report.candidate !== revision || report.conflicts.length ||
          await this.head(this.repo(project), 'main') !== report.stable) {
        throw new InputError('Review the current clean integration candidate', 409);
      }
      await this.verifyCandidatePin(project, report);
      await this.requireCurrentInputs(project, report);
      authorize();
      const current = this.integration(project, id);
      const reviews = (current.reviews ?? []).filter(item => item.actor.id !== actor.id);
      if (reviews.length >= 100) throw new InputError('This integration has reached the reviewer limit', 429);
      current.reviews = [...reviews, { at: new Date().toISOString(), revision, decision, actor }];
      return this.update(project, current);
    });
  }

  sharedPublicationEvidence(project:string,id:string) {
    const report=this.integration(project,id);
    return this.publicationReceipts.list(project,id,report.candidate??null);
  }
  githubPublicationStatus(project: string, id: string, app: GitHubApp) {
    return this.readPublication(project,id,app,(repository,base,publication)=>app.publicationStatus(repository,base,publication));
  }
  githubPublicationEvidence(project:string,id:string,app:GitHubApp,kind:PublicationEvidenceKind,page:number) {
    return this.readPublication(project,id,app,(repository,base,publication)=>app.publicationEvidence(repository,base,publication,kind,page));
  }
  private async readPublication<T>(project:string,id:string,app:GitHubApp,read:(repository:number,base:string,publication:GitHubPublication)=>Promise<T>) {
    const report = this.integration(project, id);
    if (!report.approved || !report.publication || report.publication.revision !== report.candidate || report.approval?.revision !== report.candidate) {
      throw new InputError('This candidate does not have a recorded GitHub publication', 404);
    }
    const link = this.githubLink(project);
    if (!link || link.installation !== app.installationId) throw new InputError('This project has no active GitHub connection for this installation', 409);
    const origin = this.linkedGitHub(project, link);
    const status = await read(link.repository, origin.branch, report.publication);
    this.linkedGitHub(project, link);
    return status;
  }

  async publishGitHub(project: string, id: string, revision: string, app: GitHubApp, authorize?: () => void) {
    return this.mutation(project, async () => {
      authorize?.();
      const report = this.integration(project, id);
      if (!report.approved || report.approval?.revision !== revision || report.candidate !== revision) {
        throw new InputError('Explicitly approve this integration revision before publishing it', 409);
      }
      const link = this.githubLink(project);
      if (!link || link.installation !== app.installationId) throw new InputError('This project has no active GitHub connection for this installation', 409);
      if (report.publication) return report.publication;
      const repo = this.repo(project);
      if (await this.head(repo, 'refs/heads/main') !== revision) throw new InputError('Local stable advanced. Review a new candidate before publishing.', 409);
      await this.requireCurrentInputs(project, report);
      const origin = this.linkedGitHub(project, link);
      const source = await app.source(link.repository);
      const branch = 'dualstate/review-' + report.id;
      const remote = await app.revision(source.name, origin.branch, source.credential);
      if (!remote || remote === revision) throw new InputError('There are no candidate commits to publish against this remote branch', 409);
      try { await git(repo, 'merge-base', '--is-ancestor', remote, revision); }
      catch { throw new InputError('The remote branch has advanced or diverged. Fetch it and review a new candidate first.', 409); }
      const existing = await app.revision(source.name, branch, source.credential, true);
      if (existing && existing !== revision) throw new InputError('The GitHub review branch already points to a different commit', 409);
      if (!existing) {
        const credential = await app.writeAccess(link.repository);
        authorize?.();
        await this.pushGitHub(repo, source.url, revision, branch, credential);
      }
      authorize?.();
      const isolated = report.approvalChecks?.run;
      const body = [
        'Approved DualState candidate commit: `' + revision + '`',
        '',
        '## Revision evidence',
        '',
        '- DualState report: `' + report.id + '`',
        '- Stable base: `' + report.stable + '`',
        ...report.states.map((state, index) => '- Input ' + (index + 1) + ': `' + state.head + '`' + (state.paths ? ' (selected changes)' : '')),
        '- Compiler diagnostics recorded: ' + (report.impact?.diagnostics.length ?? 'unavailable'),
        isolated?.revision === revision
          ? '- Isolated check at approval: ' + isolated.status + ' (run `' + isolated.id + '`)'
          : '- No isolated check result for this revision was recorded at approval.',
        '',
        'GitHub checks and review rules apply.',
      ].join('\n');
      let published;
      try { published = await app.openPullRequest(source, origin.branch, branch, revision, body, authorize); }
      catch (error) {
        if (error instanceof InputError) throw new InputError('The review branch is on GitHub. Pull request creation failed. ' + error.message, error.statusCode);
        throw error;
      }
      report.publication = { ...published, branch, revision, at: new Date().toISOString() };
      this.update(project, report);
      return report.publication;
    });
  }

  async addPathIntent(project: string, id: string, revision: string, path: string, description: string,
    actor: IntegrationApproval['actor'], authorize: () => void) {
    sourcePath(path);
    return this.mutation(project, async () => {
      const report = this.integration(project, id);
      if (report.approved || report.approvalIntent || report.candidate !== revision) throw new InputError('Select an open candidate at this revision', 409);
      const intents = report.pathIntents ?? [];
      if (intents.some(item => item.path === path)) throw new InputError('This file already has a constraint', 409);
      if (intents.length >= 24) throw new InputError('Candidate constraint limit reached', 429);
      const repo = this.repo(project);
      const [baseTree, futureTree] = await Promise.all([tree(repo, report.stable, [path]), tree(repo, revision, [path])]);
      const base = baseTree.find(entry => entry.path === path);
      if (!base) throw new InputError('Choose an existing stable file', 404);
      const future = futureTree.find(entry => entry.path === path);
      authorize();
      // Notes can be added during the asynchronous Git reads.
      const current = this.integration(project, id);
      const status = base.oid === future?.oid && base.mode === future.mode ? 'preserved' : 'changed';
      current.pathIntents = [...intents, { path, description, base: report.stable, revision, status, actor, at: new Date().toISOString() }];
      return this.update(project, current);
    });
  }

  projectIntentPolicy(project: string) {
    this.requireProject(project);
    const row=this.db.prepare('SELECT version,requirements FROM project_intent_policies WHERE project=?').get(project);
    return {version:Number(row?.version??0),requirements:row?testIntentSchema.array().max(16).parse(JSON.parse(String(row.requirements))):[]};
  }
  projectIntentHistory(project:string){
    this.requireProject(project);
    return this.db.prepare('SELECT version,actor,at,requirements FROM project_intent_history WHERE project=? ORDER BY version DESC LIMIT 100').all(project)
      .map(row=>({...row,actor:JSON.parse(String(row.actor)),requirements:JSON.parse(String(row.requirements))}));
  }
  async setProjectIntentPolicy(project:string, version:number, input:TestIntent[], actor:IntegrationApproval['actor'],authorize:()=>void){
    const requirements=testIntentSchema.array().max(16).parse(input);
    if(new Set(requirements.map(requirementKey)).size!==requirements.length)throw new InputError('Duplicate project requirements',422);
    return this.mutation(project,async()=>{
      authorize();
      const current=this.projectIntentPolicy(project);
      if(version!==current.version)throw new InputError('Project Intent Contracts changed. Refresh first.',409);
      if(JSON.stringify(requirements)===JSON.stringify(current.requirements))return current;
      const next=version+1, serialized=JSON.stringify(requirements);
      this.db.exec('BEGIN IMMEDIATE');
      try{
        this.db.prepare('INSERT INTO project_intent_policies VALUES(?,?,?) ON CONFLICT(project) DO UPDATE SET version=excluded.version,requirements=excluded.requirements').run(project,next,serialized);
        this.db.prepare('INSERT INTO project_intent_history VALUES(?,?,?,?,?)').run(project,next,JSON.stringify(actor),Date.now(),serialized);
        this.db.prepare('DELETE FROM project_intent_history WHERE project=? AND version<=?').run(project,next-100);
        this.db.exec('COMMIT');
      }catch(issue){this.db.exec('ROLLBACK');throw issue;}
      return {version:next,requirements};
    });
  }

  async editTestIntents(project: string, id: string, revision: string, actor: IntegrationApproval['actor'],
    authorize: () => void, edit: (report: Integration) => TestIntent[]) {
    return this.mutation(project, async () => {
      const report = this.integration(project, id);
      if (report.approved || report.approvalIntent || report.candidate !== revision)
        throw new InputError('Select an open candidate at this revision', 409);
      await this.requireCurrentInputs(project, report);
      if (await this.head(this.repo(project), 'main') !== report.stable)
        throw new InputError('Stable has advanced. Create a fresh preview.', 409);
      authorize();
      const current = this.integration(project, id);
      const tests = edit(current);
      const keys = tests.map(requirementKey);
      if (tests.length > 16) throw new InputError('Candidate test requirement limit reached', 429);
      if (new Set(keys).size !== keys.length) throw new InputError('This test requirement already exists', 409);
      if (JSON.stringify(keys) === JSON.stringify((current.testIntents ?? []).map(requirementKey))) return publicIntegration(current);
      const version = (current.testIntentVersion ?? 0) + 1;
      current.testIntents = tests;
      current.testIntentVersion = version;
      current.testIntentAudit = [...(current.testIntentAudit ?? []).slice(-19),
        { version, actor, at: new Date().toISOString(), count: tests.length }];
      return this.update(project, current);
    });
  }

  approvedArtifact(project: string, report: string, artifact: string) {
    const row = this.db.prepare(`SELECT revision,sha,data FROM approved_check_artifacts
      WHERE project=? AND report=? AND artifact=?`).get(project, report, artifact);
    if (!row) return;
    const record = this.integration(project, report);
    if (!record.approved) return;
    const run = record.approvalChecks?.run;
    const data = String(row.data);
    if (run?.id !== artifact || record.approval?.revision !== row.revision || run.revision !== row.revision ||
        run.evidence?.artifact?.sha256 !== row.sha || createHash('sha256').update(data).digest('hex') !== row.sha)
      throw new InputError('Approved evidence integrity failed', 409);
    return {sha: String(row.sha), data};
  }

  async approve(project: string, id: string, candidate: string, actor: IntegrationApproval['actor'],
    verifyApproval?: (report: Integration) => ApprovalCheckEvidence,
    verifyReview?: (report: Integration) => { policy: RequiredPeerPolicy; review: IntegrationReview } | undefined,
    intentPolicy?: () => ActiveIntentPolicy | undefined,
    readArtifact?: (artifact: string) => {sha: string; data: string}) {
    return this.mutation(project, async () => {
      const report = this.integration(project, id);
      if (report.candidate !== candidate || report.conflicts.length || !report.impact || report.impact.diagnostics.length) {
        throw new InputError('Only the reviewed candidate with passing supported static checks can be approved', 409);
      }
      await this.verifyCandidatePin(project, report);
      if (report.approved) return publicIntegration(report);
      if (report.pathIntents?.some(intent => intent.status !== 'preserved' || intent.revision !== candidate)) {
        throw new InputError('The candidate changes a file required to remain unchanged. Review it and build a new candidate.', 409);
      }
      const repo = this.repo(project);
      const stable = await this.head(repo, 'main');
      // An existing intent distinguishes a recoverable partial approval from another report reaching the same revision.
      const recovering = stable === candidate && report.approvalIntent?.revision === candidate;
      if (!recovering) {
        if (stable !== report.stable) throw new InputError('Stable has advanced. Create a fresh preview.', 409);
        await this.requireCurrentInputs(project, report);
        const policy = intentPolicy?.();
        const intents = policy?.paths.length ? await this.organizationIntentEvidence(project, id, policy) : undefined;
        const currentPolicy = intentPolicy?.();
        if (policy?.organization !== currentPolicy?.organization || policy?.version !== currentPolicy?.version)
          throw new InputError('Organization Intent Contracts changed. Review the current policy first.', 409);
        if (intents?.files.some(file => file.status === 'changed'))
          throw new InputError('The candidate changes an organization-protected file. Review the Intent Contracts.', 409);
        const latest = this.integration(project, id);
        const checkEvidence = verifyApproval?.(latest);
        const peer = verifyReview?.(latest);
        latest.approvalReview = peer?.review;
        latest.approvalChecks = checkEvidence;
        latest.approvalIntents = intents;
        latest.approvalIntent = { actor, at: new Date().toISOString(), revision: candidate, peerPolicy: peer?.policy };
        const ref = checkEvidence?.run?.evidence?.artifact;
        const archive = ref && readArtifact?.(ref.id);
        this.db.exec('BEGIN IMMEDIATE');
        try {
          this.db.prepare('DELETE FROM approved_check_artifacts WHERE project=? AND report=?').run(project,id);
          if (archive && ref) {
            const document = JSON.parse(archive.data);
            if (archive.sha !== ref.sha256 || document.check !== ref.id || document.revision !== candidate ||
                document.profile !== checkEvidence?.run?.profile || document.archiveSha256 !== checkEvidence?.run?.evidence?.archiveSha256)
              throw new InputError('Check evidence does not match approval', 409);
            const bytes = Buffer.byteLength(archive.data);
            const used = this.db.prepare('SELECT coalesce(sum(bytes),0) AS bytes FROM approved_check_artifacts WHERE project=?').get(project);
            if (Number(used?.bytes) + bytes > 64 * 1024 * 1024)
              throw new InputError('Protected project check evidence exceeds 64 MiB', 507);
            this.db.prepare('INSERT INTO approved_check_artifacts VALUES(?,?,?,?,?,?,?)')
              .run(project,id,ref.id,candidate,archive.sha,archive.data,bytes);
          }
          this.update(project, latest);
          this.db.exec('COMMIT');
        } catch (issue) { this.db.exec('ROLLBACK'); throw issue; }
        if (stable !== candidate) await git(repo, 'update-ref', 'refs/heads/main', candidate, stable);
      }
      const latest = this.integration(project, id);
      latest.approved = true;
      latest.approval = latest.approvalIntent;
      delete latest.approvalIntent;
      return this.update(project, latest);
    });
  }
}
