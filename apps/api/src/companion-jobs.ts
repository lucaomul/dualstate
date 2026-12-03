import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { CompanionJob } from '../../../packages/shared/src/companion.ts';
import { InputError } from './git.ts';

export interface WatchGrant {
  kind: 'supabase' | 'local-member' | 'local-admin';
  actor: string;
  expires: number;
  issuer?: string;
  subject?: string;
  epoch?: string;
}
interface JobRow extends CompanionJob {
  project: string;
  owner: string;
  grant_json: string;
}
type Execute = (
  job: JobRow,
  signal: AbortSignal,
  check: () => void,
) => Promise<{ summary: string; diagnostics: CompanionJob['analysis'] }>;
export class CompanionJobs {
  private db: DatabaseSync;
  private running?: { id: string; abort: AbortController };
  constructor(db: DatabaseSync) {
    this.db = db;
    db.exec(`CREATE TABLE IF NOT EXISTS companion_jobs(id TEXT PRIMARY KEY,project TEXT,owner TEXT,state TEXT,revision TEXT,
      due INTEGER,updated INTEGER,attempts INTEGER,status TEXT,detail TEXT,analysis TEXT,grant_json TEXT);
      CREATE INDEX IF NOT EXISTS job_due ON companion_jobs(status,due);
      CREATE INDEX IF NOT EXISTS job_owner ON companion_jobs(project,owner,updated);
      CREATE TABLE IF NOT EXISTS job_history(seq INTEGER PRIMARY KEY, job TEXT,at INTEGER, status TEXT);
      CREATE INDEX IF NOT EXISTS job_history_id ON job_history(job,seq);`);
    for (const row of this.db.prepare("SELECT id,attempts FROM companion_jobs WHERE status='running'").all())
      this.change(String(row.id), Number(row.attempts) < 3 ? 'queued' : 'failed', 'Interrupted during service restart');
  }
  private change(id: string, status: CompanionJob['status'], detail: string) {
    const now = Date.now();
    const updated=this.db.prepare('UPDATE companion_jobs SET status=?,detail=?,updated=? WHERE id=?').run(status, detail, now, id);
    if (!updated.changes) return;
    this.db.prepare('INSERT INTO job_history(job,at,status) VALUES(?,?,?)').run(id, now, status);
  }
  schedule(project: string, owner: string, state: string, revision: string, due: number, grant: WatchGrant) {
    if (due >= grant.expires) throw new InputError('The session grant expires before the requested check', 409);
    const existing = this.db
      .prepare(
        "SELECT id FROM companion_jobs WHERE project=? AND owner=? AND state=? AND revision=? AND status IN ('queued','running')",
      )
      .get(project, owner, state, revision);
    if (existing) return { id: String(existing.id) };
    if (
      Number(
        this.db
          .prepare(
            "SELECT count(*) n FROM companion_jobs WHERE status IN ('queued','running') AND (owner=? OR project=?)",
          )
          .get(owner, project)?.n,
      ) >= 12 ||
      Number(this.db.prepare("SELECT count(*) n FROM companion_jobs WHERE status IN ('queued','running')").get()?.n) >=
        100
    )
      throw new InputError('Scheduled analysis queue is full', 429);
    const id = randomUUID();
    this.db
      .prepare("INSERT INTO companion_jobs VALUES(?,?,?,?,?,?,?,0,'queued','Waiting for scheduled time',NULL,?)")
      .run(id, project, owner, state, revision, due, Date.now(), JSON.stringify(grant));
    this.change(id, 'queued', 'Waiting for scheduled time');
    return { id };
  }
  list(project: string, owner: string): CompanionJob[] {
    return this.db
      .prepare(
        'SELECT id,state,revision,due,updated,attempts,status,detail,analysis FROM companion_jobs WHERE project=? AND owner=? ORDER BY updated DESC,rowid DESC LIMIT 50',
      )
      .all(project, owner)
      .map(
        (row) =>
          ({ ...row, analysis: row.analysis ? JSON.parse(String(row.analysis)) : null }) as unknown as CompanionJob,
      );
  }
  history(project: string, owner: string, id: string) {
    return this.db
      .prepare(
        'SELECT h.at,h.status FROM job_history h JOIN companion_jobs j ON j.id=h.job WHERE j.project=? AND j.owner=? AND j.id=? ORDER BY h.seq',
      )
      .all(project, owner, id);
  }
  cancel(project: string, owner: string, id: string) {
    if (
      !this.db
        .prepare("SELECT 1 FROM companion_jobs WHERE id=? AND project=? AND owner=? AND status IN ('queued','running')")
        .get(id, project, owner)
    )
      throw new InputError('Pending task not found', 404);
    this.change(id, 'cancelled', 'Cancelled by its owner');
    if (this.running?.id === id) this.running.abort.abort();
  }
  clean() {
    this.db
      .prepare("DELETE FROM companion_jobs WHERE updated<? AND status NOT IN ('running','queued')")
      .run(Date.now() - 30 * 86_400_000);
    this.db.exec('DELETE FROM job_history WHERE job NOT IN (SELECT id FROM companion_jobs)');
  }
  async tick(allowed: (grant: WatchGrant, project: string) => boolean, execute: Execute) {
    if (this.running) return;
    const row = this.db
      .prepare("SELECT * FROM companion_jobs WHERE due<=? AND status='queued' ORDER BY due,rowid LIMIT 1")
      .get(Date.now()) as unknown as JobRow | undefined;
    if (!row) return;
    this.db.prepare('UPDATE companion_jobs SET attempts=attempts+1 WHERE id=?').run(row.id);
    this.change(row.id, 'running', 'Checking the selected revision');
    const abort = new AbortController(),
      deadline = Date.now() + 45_000;
    this.running = { id: row.id, abort };
    const grant: WatchGrant = JSON.parse(row.grant_json);
    const check = () => {
      if (Date.now() >= deadline) throw new InputError('Scheduled check timed out', 408);
      if (grant.expires <= Date.now() || !allowed(grant, row.project))
        throw new InputError('The task authorization expired or was revoked', 403);
      abort.signal.throwIfAborted();
    };
    const guard = setInterval(() => {
      try {
        check();
      } catch (issue) {
        abort.abort(issue);
      }
    }, 200);
    try {
      check();
      const result = await execute(row, abort.signal, check);
      check();
      this.db
        .prepare('UPDATE companion_jobs SET analysis=? WHERE id=?')
        .run(JSON.stringify(result.diagnostics), row.id);
      this.change(row.id, 'complete', result.summary);
    } catch (issue) {
      if (this.db.prepare('SELECT status FROM companion_jobs WHERE id=?').get(row.id)?.status !== 'running') return;
      const failure = abort.signal.reason instanceof InputError ? abort.signal.reason : issue;
      if (failure instanceof InputError && failure.statusCode === 429 && row.attempts < 2) {
        this.change(row.id, 'queued', 'Worker busy. Retrying shortly.');
        this.db.prepare('UPDATE companion_jobs SET due=? WHERE id=?').run(Date.now() + 2000, row.id);
      } else
        this.change(
          row.id,
          'failed',
          failure instanceof InputError ? failure.message : 'The analysis could not finish',
        );
    } finally {
      clearInterval(guard);
      this.running = undefined;
    }
  }
}
