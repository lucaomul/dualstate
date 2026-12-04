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
  profile: string | null;
}
type Execute = (
  job: JobRow,
  signal: AbortSignal,
  check: () => void,
) => Promise<{ summary: string; diagnostics: CompanionJob['analysis']; checkId?: string }>;
export class CompanionJobs {
  private db: DatabaseSync;
  private running?: { id: string; abort: AbortController };
  private now: () => number;

  constructor(db: DatabaseSync, now = Date.now) {
    this.now = now;
    this.db = db;
    db.exec(`CREATE TABLE IF NOT EXISTS companion_jobs(id TEXT PRIMARY KEY,project TEXT,owner TEXT,state TEXT,revision TEXT,
      due INTEGER,updated INTEGER,attempts INTEGER,status TEXT,detail TEXT,analysis TEXT,grant_json TEXT,
      report TEXT,profile TEXT,check_id TEXT);
      CREATE INDEX IF NOT EXISTS job_due ON companion_jobs(status,due);
      CREATE INDEX IF NOT EXISTS job_owner ON companion_jobs(project,owner,updated);
      CREATE TABLE IF NOT EXISTS job_history(seq INTEGER PRIMARY KEY, job TEXT,at INTEGER, status TEXT);
      CREATE INDEX IF NOT EXISTS job_history_id ON job_history(job,seq);`);
    const columns = db.prepare('PRAGMA table_info(companion_jobs)').all();
    for (const column of ['report', 'profile', 'check_id', 'kind', 'request_key']) {
      if (!columns.some(field => field.name === column)) db.exec('ALTER TABLE companion_jobs ADD COLUMN ' + column + ' TEXT');
    }
    for (const column of ['notified_at', 'acknowledged_at']) {
      if (!columns.some(field => field.name === column)) db.exec('ALTER TABLE companion_jobs ADD COLUMN ' + column + ' INTEGER');
    }
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS companion_request_key ON companion_jobs(project,owner,request_key)');
    for (const row of this.db.prepare("SELECT id,attempts FROM companion_jobs WHERE status='running'").all())
      this.change(String(row.id), Number(row.attempts) < 3 ? 'queued' : 'failed', 'Interrupted during service restart');
  }
  private atomic<T>(action: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = action();
      this.db.exec('COMMIT');
      return result;
    } catch (issue) { this.db.exec('ROLLBACK'); throw issue; }
  }

  private change(id: string, status: CompanionJob['status'], detail: string) {
    const now = this.now();
    const updated=this.db.prepare('UPDATE companion_jobs SET status=?,detail=?,updated=? WHERE id=?').run(status, detail, now, id);
    if (!updated.changes) return;
    this.db.prepare('INSERT INTO job_history(job,at,status) VALUES(?,?,?)').run(id, now, status);
  }
  schedule(project: string, owner: string, state: string, revision: string, due: number, grant: WatchGrant,
    candidate?: { report: string; profile?: string; kind?: 'candidate_review' }, requestKey?: string) {
    return this.atomic(() => {
      const kind = candidate?.kind ?? (candidate ? 'candidate_check' : 'analysis');
      if (requestKey) {
        const previous = this.db.prepare('SELECT id,state,revision,report,kind,profile FROM companion_jobs WHERE project=? AND owner=? AND request_key=?')
          .get(project, owner, requestKey);
        if (previous) {
          if (previous.state !== state || previous.revision !== revision || previous.report !== (candidate?.report ?? null) ||
              previous.profile !== (candidate?.profile ?? null) || previous.kind !== kind)
            throw new InputError('This request has already scheduled different work', 409);
          return { id: String(previous.id) };
        }
      }
      const existing = this.db
        .prepare(
          "SELECT id FROM companion_jobs WHERE project=? AND owner=? AND state=? AND revision=? AND report IS ? AND profile IS ? AND coalesce(kind,CASE WHEN report IS NULL THEN 'analysis' ELSE 'candidate_check' END)=? AND status IN ('queued','running','paused')",
        )
        .get(project, owner, state, revision, candidate?.report ?? null, candidate?.profile ?? null, kind);
      if (existing && !requestKey) return { id: String(existing.id) };
      if (due >= grant.expires) throw new InputError('The session grant expires before the requested check', 409);
      if (
        Number(
          this.db
            .prepare(
              "SELECT count(*) n FROM companion_jobs WHERE status IN ('queued','running','paused') AND (owner=? OR project=?)",
            )
            .get(owner, project)?.n,
        ) >= 12 ||
        Number(this.db.prepare("SELECT count(*) n FROM companion_jobs WHERE status IN ('queued','running','paused')").get()?.n) >=
          100
      )
        throw new InputError('Pip’s scheduled job queue is full', 429);
      const id = randomUUID();
      this.db
        .prepare(`INSERT INTO companion_jobs(id,project,owner,state,revision,due,updated,attempts,status,detail,analysis,grant_json,report,profile,kind,request_key)
          VALUES(?,?,?,?,?,?,?,0,'queued','Waiting for scheduled time',NULL,?,?,?,?,?)`)
        .run(id, project, owner, state, revision, due, this.now(), JSON.stringify(grant), candidate?.report ?? null, candidate?.profile ?? null, kind, requestKey ?? null);
      this.change(id, 'queued', 'Waiting for scheduled time');
      return { id };
    });
  }
  list(project: string, owner: string): CompanionJob[] {
    return this.db
      .prepare(
        'SELECT id,state,revision,due,updated,attempts,status,detail,analysis,report,check_id,kind,notified_at,acknowledged_at FROM companion_jobs WHERE project=? AND owner=? ORDER BY updated DESC,rowid DESC LIMIT 50',
      )
      .all(project, owner)
      .map(
        ({ report, check_id, kind, notified_at, acknowledged_at, ...row }) =>
          ({ ...row, analysis: row.analysis ? JSON.parse(String(row.analysis)) : null,
            ...(report && { kind: kind ?? 'candidate_check', report, checkId: check_id || undefined }),
            ...(notified_at !== null && { notifiedAt: Number(notified_at) }),
            ...(acknowledged_at !== null && { acknowledgedAt: Number(acknowledged_at) }) }) as unknown as CompanionJob,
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
        .prepare("SELECT 1 FROM companion_jobs WHERE id=? AND project=? AND owner=? AND status IN ('queued','running','paused')")
        .get(id, project, owner)
    )
      throw new InputError('Pending task not found', 404);
    this.atomic(() => this.change(id, 'cancelled', 'Cancelled by its owner'));
    if (this.running?.id === id) this.running.abort.abort();
  }
  pause(project: string, owner: string, id: string, paused: boolean) {
    this.atomic(() => {
      const prior = this.db.prepare('SELECT status,grant_json FROM companion_jobs WHERE project=? AND owner=? AND id=?')
        .get(project, owner, id);
      if (!prior || !['queued','paused'].includes(String(prior.status))) throw new InputError('Pending task not found', 404);
      if (!paused && (JSON.parse(String(prior.grant_json)) as WatchGrant).expires <= this.now())
        throw new InputError('The original task authorization has expired', 409);
      const status = paused ? 'paused' : 'queued';
      if (prior.status !== status) this.change(id, status, paused ? 'Paused by its owner' : 'Waiting for scheduled time');
    });
  }

  briefing(project: string, owner: string, quiet: boolean) {
    if (quiet) return [];
    return this.atomic(() => {
      this.db.prepare(`UPDATE companion_jobs SET notified_at=?
        WHERE id IN (SELECT id FROM companion_jobs WHERE project=? AND owner=? AND notified_at IS NULL
          AND status IN ('complete','failed') ORDER BY updated DESC LIMIT 20)`).run(this.now(), project, owner);
      return this.db.prepare(`SELECT id,detail,status,revision,report,notified_at AS notifiedAt FROM companion_jobs
        WHERE project=? AND owner=? AND notified_at IS NOT NULL AND acknowledged_at IS NULL
        ORDER BY updated DESC LIMIT 20`).all(project, owner) as unknown as
          Pick<CompanionJob, 'id' | 'detail' | 'status' | 'revision' | 'report' | 'notifiedAt'>[];
    });
  }

  acknowledge(project: string, owner: string, id: string) {
    if (!this.db.prepare(`UPDATE companion_jobs SET acknowledged_at=coalesce(acknowledged_at,?)
      WHERE project=? AND owner=? AND id=? AND notified_at IS NOT NULL`).run(this.now(), project, owner, id).changes)
      throw new InputError('Scheduled result not found', 404);
  }

  clean() {
    this.db
      .prepare("DELETE FROM companion_jobs WHERE updated<? AND status NOT IN ('running','queued','paused')")
      .run(this.now() - 30 * 86_400_000);
    for (const row of this.db.prepare("SELECT id FROM companion_jobs WHERE status='paused' AND json_extract(grant_json,'$.expires')<=?").all(this.now()))
      this.atomic(() => this.change(String(row.id), 'failed', 'Task authorization expired while paused'));
    this.db.exec('DELETE FROM job_history WHERE job NOT IN (SELECT id FROM companion_jobs)');
  }
  async tick(allowed: (grant: WatchGrant, project: string) => boolean, execute: Execute, notify?: (actor: string) => void) {
    if (this.running) return;
    const row = this.atomic(() => {
      const next = this.db.prepare(`UPDATE companion_jobs SET attempts=attempts+1
        WHERE id=(SELECT id FROM companion_jobs WHERE due<=? AND status='queued' ORDER BY due,rowid LIMIT 1)
        AND status='queued' RETURNING *`).get(this.now()) as unknown as JobRow | undefined;
      if (next) this.change(next.id, 'running', 'Checking the selected revision');
      return next;
    });
    if (!row) return;
    const abort = new AbortController(),
      deadline = this.now() + 45_000;
    this.running = { id: row.id, abort };
    const grant: WatchGrant = JSON.parse(row.grant_json);
    const check = () => {
      if (this.now() >= deadline) throw new InputError('Scheduled check timed out', 408);
      if (grant.expires <= this.now() || !allowed(grant, row.project))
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
      this.atomic(() => {
        this.db
          .prepare('UPDATE companion_jobs SET analysis=?,check_id=? WHERE id=?')
          .run(JSON.stringify(result.diagnostics), result.checkId ?? null, row.id);
        this.change(row.id, 'complete', result.summary);
      });
    } catch (issue) {
      if (this.db.prepare('SELECT status FROM companion_jobs WHERE id=?').get(row.id)?.status !== 'running') return;
      const failure = abort.signal.reason instanceof InputError ? abort.signal.reason : issue;
      if (failure instanceof InputError && [408, 429, 503].includes(failure.statusCode) && row.attempts < 3 &&
          this.now() + 1000 * 2 ** row.attempts < grant.expires) {
        this.atomic(() => {
          this.change(row.id, 'queued', 'Worker temporarily unavailable. Retrying shortly.');
          this.db.prepare('UPDATE companion_jobs SET due=? WHERE id=?').run(this.now() + 1000 * 2 ** row.attempts, row.id);
        });
      } else
        this.atomic(() => this.change(
          row.id,
          'failed',
          failure instanceof InputError ? failure.message : 'The scheduled task could not finish',
        ));
    } finally {
      clearInterval(guard);
      this.running = undefined;
    }
    const status = this.db.prepare('SELECT status FROM companion_jobs WHERE id=?').get(row.id)?.status;
    if ((status === 'complete' || status === 'failed') && notify && allowed(grant, row.project)) notify(grant.actor);
  }
}
