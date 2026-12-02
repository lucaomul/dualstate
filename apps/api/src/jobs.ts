import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { AnalysisJob, Impact } from '../../../packages/shared/src/index.ts';
import { InputError } from './git.ts';

interface JobRow {
  id: string;
  project: string;
  state: string;
  base: string;
  revision: string;
  status: AnalysisJob['status'];
  report: string | null;
  message: string | null;
}

const engineVersion = 2;

type Execute = (job: JobRow, signal: AbortSignal) => Promise<Impact>;

export class AnalysisQueue {
  private db: DatabaseSync;
  private execute: Execute;
  private active?: { id: string; abort: AbortController; done: Promise<void> };
  private timer?: ReturnType<typeof setTimeout>;
  private closing = false;

  constructor(database: string, execute: Execute) {
    this.db = new DatabaseSync(database);
    this.execute = execute;
    this.db.exec(`
      PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS jobs(
        id TEXT PRIMARY KEY, project TEXT NOT NULL, state TEXT NOT NULL, base TEXT NOT NULL,
        revision TEXT NOT NULL, status TEXT NOT NULL, report TEXT, message TEXT,
        engine_version INTEGER NOT NULL DEFAULT 1
      );
      CREATE INDEX IF NOT EXISTS jobs_by_status ON jobs(status);
      CREATE INDEX IF NOT EXISTS jobs_by_state ON jobs(project, state, revision);
    `);
    if (!this.db.prepare("PRAGMA table_info(jobs)").all().some(column => column.name === 'engine_version')) {
      this.db.exec('ALTER TABLE jobs ADD COLUMN engine_version INTEGER NOT NULL DEFAULT 1');
    }
    // Interrupted work resumes under this release's engine. Completed historical reports remain intact.
    this.db.prepare("UPDATE jobs SET engine_version=? WHERE status IN ('queued','running')").run(engineVersion);
    this.db.prepare(`UPDATE jobs SET status='queued', message=NULL, report=NULL WHERE engine_version=? AND
      (status='running' OR (status='complete' AND COALESCE(json_type(report,'$.diagnostics'),'null') != 'array'))`).run(engineVersion);
    this.schedule();
  }

  private schedule(delay = 0) {
    if (this.closing || this.active || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      const row = this.db.prepare("SELECT * FROM jobs WHERE status='queued' ORDER BY rowid LIMIT 1").get() as unknown as JobRow | undefined;
      if (!row) return;
      this.db.prepare("UPDATE jobs SET status='running' WHERE id=?").run(row.id);
      const abort = new AbortController();
      const done = this.run(row, abort).then(delay => {
        this.active = undefined;
        this.schedule(delay);
      });
      this.active = { id: row.id, abort, done };
    }, delay);
  }

  private async run(row: JobRow, abort: AbortController) {
    try {
      const result = await this.execute(row, abort.signal);
      this.db.prepare("UPDATE jobs SET status='complete', report=? WHERE id=? AND status='running'")
        .run(JSON.stringify(result), row.id);
    } catch (issue) {
      if (this.closing || (issue instanceof InputError && issue.statusCode === 429)) {
        this.db.prepare("UPDATE jobs SET status='queued' WHERE id=? AND status='running'").run(row.id);
        return 250;
      }
      const message = issue instanceof InputError ? issue.message : 'Static analysis failed';
      this.db.prepare("UPDATE jobs SET status='failed', message=? WHERE id=? AND status='running'").run(message, row.id);
    }
    this.prune();
    return 0;
  }

  private prune() {
    this.db.exec(`
      DELETE FROM jobs WHERE status IN ('complete','failed','cancelled') AND rowid NOT IN
        (SELECT rowid FROM jobs WHERE status IN ('complete','failed','cancelled') ORDER BY rowid DESC LIMIT 50)
    `);
  }

  private serialize(row: JobRow): AnalysisJob {
    return { id: row.id, state: row.state, revision: row.revision, status: row.status,
      report: row.report ? JSON.parse(row.report) : null, message: row.message };
  }

  latest(project: string, state: string, revision: string) {
    const row = this.db.prepare('SELECT * FROM jobs WHERE project=? AND state=? AND revision=? AND engine_version=? ORDER BY rowid DESC LIMIT 1')
      .get(project, state, revision, engineVersion) as unknown as JobRow | undefined;
    return row ? this.serialize(row) : null;
  }

  enqueue(project: string, state: string, base: string, revision: string) {
    const existing = this.latest(project, state, revision);
    if (existing && ['queued', 'running', 'complete'].includes(existing.status)) return existing;
    const pending = this.db.prepare("SELECT count(*) AS count FROM jobs WHERE status IN ('queued','running')").get();
    if (Number(pending?.count) >= 12) throw new InputError('Analysis queue is full. Try again after a job completes.', 429);
    const id = randomUUID();
    this.db.prepare("INSERT INTO jobs(id, project, state, base, revision, status, engine_version) VALUES (?, ?, ?, ?, ?, 'queued', ?)")
      .run(id, project, state, base, revision, engineVersion);
    this.schedule();
    return { id, state, revision, status: 'queued', report: null, message: null } satisfies AnalysisJob;
  }

  cancel(project: string, state: string, id: string) {
    const result = this.db.prepare("UPDATE jobs SET status='cancelled' WHERE project=? AND state=? AND id=? AND status IN ('queued','running')")
      .run(project, state, id);
    if (!result.changes) throw new InputError('No matching pending analysis job', 409);
    if (this.active?.id === id) this.active.abort.abort();
    this.prune();
    return { cancelled: true };
  }

  counts() {
    return Object.fromEntries(this.db.prepare("SELECT status,count(*) AS total FROM jobs GROUP BY status").all()
      .map(row => [String(row.status), Number(row.total)]));
  }

  async close() {
    this.closing = true;
    clearTimeout(this.timer);
    this.active?.abort.abort();
    await this.active?.done;
    this.db.close();
  }
}
