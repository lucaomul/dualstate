import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { CompanionJob } from '../../../packages/shared/src/companion.ts';
import { InputError } from './git.ts';
import { CompanionNotifications } from './companion-notifications.ts';

const watchGrant = z.object({
  kind: z.enum(['supabase', 'local-member', 'local-admin']),
  actor: z.string().min(1), expires: z.number().int().safe(),
  issuer: z.string().optional(), subject: z.string().optional(),
  epoch: z.string().optional(), team: z.string().min(1).optional(),
}).strict();
export type WatchGrant = z.infer<typeof watchGrant>;

function readGrant(raw: string): WatchGrant {
  try { return watchGrant.parse(JSON.parse(raw)); }
  catch { throw new InputError('Stored task authorization is invalid', 409); }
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
  private stopped=false;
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
      CREATE INDEX IF NOT EXISTS job_history_id ON job_history(job,seq);
      CREATE TABLE IF NOT EXISTS companion_series_control(series TEXT PRIMARY KEY,project TEXT,owner TEXT,state TEXT NOT NULL,updated INTEGER NOT NULL);`);
    const columns = db.prepare('PRAGMA table_info(companion_jobs)').all();
    for (const column of ['report', 'profile', 'check_id', 'kind', 'request_key', 'series']) {
      if (!columns.some(field => field.name === column)) db.exec('ALTER TABLE companion_jobs ADD COLUMN ' + column + ' TEXT');
    }
    for (const column of ['notified_at', 'acknowledged_at', 'occurrence', 'occurrences', 'intervalSeconds']) {
      if (!columns.some(field => field.name === column)) db.exec('ALTER TABLE companion_jobs ADD COLUMN ' + column + ' INTEGER');
    }
    for (const [name, definition] of [
      ['event_status', "TEXT CHECK(event_status IN ('pending','held','retrying','published','suppressed','failed'))"],
      ['event_attempts', 'INTEGER NOT NULL DEFAULT 0'], ['event_due', 'INTEGER'], ['event_updated', 'INTEGER'],
    ]) {
      if (!columns.some(field => field.name === name)) db.exec('ALTER TABLE companion_jobs ADD COLUMN ' + name + ' ' + definition);
    }
    db.exec(`CREATE INDEX IF NOT EXISTS job_outbox_due ON companion_jobs(event_due) WHERE event_due IS NOT NULL`);
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS companion_request_key ON companion_jobs(project,owner,request_key)');
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS job_occurrence ON companion_jobs(series,occurrence)');
    for (const row of this.db.prepare("SELECT id,attempts,series FROM companion_jobs WHERE status='running'").all())
      this.change(String(row.id), Number(row.attempts) < 3 ? (row.series&&db.prepare('SELECT state FROM companion_series_control WHERE series=?').get(row.series)?.state==='paused'?'paused':'queued') : 'failed', 'Interrupted during service restart');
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
    const terminal = status === 'complete' || status === 'failed';
    const updated = this.db.prepare(`UPDATE companion_jobs SET status=?,detail=?,updated=?,
      event_status=?,event_attempts=0,event_due=?,event_updated=? WHERE id=?`)
      .run(status, detail, now, terminal ? 'pending' : null, terminal ? now : null, terminal ? now : null, id);
    if (!updated.changes) return;
    this.record(id,status);
  }
  private record(id:string,status:string){
    this.db.prepare('INSERT INTO job_history(job,at,status) VALUES(?,?,?)').run(id,this.now(),status);
    this.db.prepare('DELETE FROM job_history WHERE job=? AND seq NOT IN (SELECT seq FROM job_history WHERE job=? ORDER BY seq DESC LIMIT 100)').run(id,id);
  }
  private capacity(project:string,owner:string){
    if(Number(this.db.prepare("SELECT count(*) n FROM companion_jobs WHERE status IN ('queued','running','paused') AND (owner=? OR project=?)").get(owner,project)?.n)>=12||Number(this.db.prepare("SELECT count(*) n FROM companion_jobs WHERE status IN ('queued','running','paused')").get()?.n)>=100)throw new InputError('Pip’s scheduled job queue is full',429);
  }
  stop(){this.stopped=true;this.running?.abort.abort(new InputError('Worker stopping. Retry after service restart.',503));}
  schedule(project: string, owner: string, state: string, revision: string, due: number, grant: WatchGrant,
    candidate?: { report: string; profile?: string; kind?: 'candidate_review' }, requestKey?: string,
    recurrence?: { occurrences: number; intervalSeconds: number }) {
    if (recurrence && (candidate?.kind !== 'candidate_review' ||
      !Number.isInteger(recurrence.occurrences) || recurrence.occurrences < 2 || recurrence.occurrences > 8 ||
      !Number.isInteger(recurrence.intervalSeconds) || recurrence.intervalSeconds < 60 || recurrence.intervalSeconds > 86400))
      throw new InputError('Choose 2–8 recurring reviews at least one minute apart', 400);
    return this.atomic(() => {
      const kind = candidate?.kind ?? (candidate ? 'candidate_check' : 'analysis');
      if (requestKey) {
        const previous = this.db.prepare("SELECT id,state,revision,report,kind,profile,occurrences,intervalSeconds,json_extract(CASE WHEN json_valid(grant_json) THEN grant_json END,'$.team') AS team FROM companion_jobs WHERE project=? AND owner=? AND request_key=?")
          .get(project, owner, requestKey);
        if (previous) {
          if (previous.state !== state || previous.revision !== revision || previous.report !== (candidate?.report ?? null) ||
              previous.profile !== (candidate?.profile ?? null) || previous.kind !== kind ||
              previous.team !== (grant.team??null) || previous.occurrences !== (recurrence?.occurrences ?? null) || previous.intervalSeconds !== (recurrence?.intervalSeconds ?? null))
            throw new InputError('This request has already scheduled different work', 409);
          return { id: String(previous.id) };
        }
      }
      const existing = this.db
        .prepare(
          "SELECT id FROM companion_jobs WHERE project=? AND owner=? AND state=? AND revision=? AND report IS ? AND profile IS ? AND coalesce(kind,CASE WHEN report IS NULL THEN 'analysis' ELSE 'candidate_check' END)=? AND occurrences IS ? AND intervalSeconds IS ? AND json_extract(CASE WHEN json_valid(grant_json) THEN grant_json END,'$.team') IS ? AND status IN ('queued','running','paused')",
        )
        .get(project, owner, state, revision, candidate?.report ?? null, candidate?.profile ?? null, kind, recurrence?.occurrences ?? null, recurrence?.intervalSeconds ?? null,grant.team??null);
      if (existing && !requestKey) return { id: String(existing.id) };
      if (due + (recurrence ? (recurrence.occurrences - 1) * recurrence.intervalSeconds * 1000 : 0) >= grant.expires) throw new InputError('The session grant expires before the requested check', 409);
      this.capacity(project,owner);
      const id = randomUUID();
      this.db
        .prepare(`INSERT INTO companion_jobs(id,project,owner,state,revision,due,updated,attempts,status,detail,analysis,grant_json,report,profile,kind,request_key)
          VALUES(?,?,?,?,?,?,?,0,'queued','Waiting for scheduled time',NULL,?,?,?,?,?)`)
        .run(id, project, owner, state, revision, due, this.now(), JSON.stringify(grant), candidate?.report ?? null, candidate?.profile ?? null, kind, requestKey ?? null);
      if (recurrence) this.db.prepare('UPDATE companion_jobs SET series=id,occurrence=1,occurrences=?,intervalSeconds=? WHERE id=?')
        .run(recurrence.occurrences, recurrence.intervalSeconds, id);
      this.change(id, 'queued', 'Waiting for scheduled time');
      return { id };
    });
  }
  list(project: string, owner: string): CompanionJob[] {
    return this.db
      .prepare(
        `SELECT id,state,revision,due,updated,attempts,status,detail,analysis,report,check_id,kind,event_status AS eventStatus,event_attempts AS eventAttempts,event_due AS nextEventAt,event_updated AS eventUpdatedAt,notified_at,acknowledged_at,series,occurrence,occurrences,intervalSeconds, json_extract(CASE WHEN json_valid(grant_json) THEN grant_json END,'$.team') AS team,json_extract(CASE WHEN json_valid(grant_json) THEN grant_json END,'$.expires') AS authorizationExpires, coalesce((SELECT state FROM companion_series_control c WHERE c.series=companion_jobs.series),'active') AS seriesStatus FROM companion_jobs WHERE project=? AND owner=? ORDER BY CASE WHEN status IN ('queued','running','paused') THEN 0 ELSE 1 END,updated DESC,rowid DESC LIMIT 50`,
      )
      .all(project, owner)
      .map(
        ({ report, check_id, kind, notified_at, acknowledged_at, series, occurrence, occurrences, intervalSeconds, ...row }) =>
          ({ ...row, analysis: row.analysis ? JSON.parse(String(row.analysis)) : null,
            ...(series && {series, occurrence, occurrences, intervalSeconds}),
            kind:kind??(report?'candidate_check':'analysis'),...(report && {report, checkId: check_id || undefined }),
            ...(notified_at !== null && { notifiedAt: Number(notified_at) }),
            ...(acknowledged_at !== null && { acknowledgedAt: Number(acknowledged_at) }) }) as unknown as CompanionJob,
      );
  }
  history(project: string, owner: string, id: string) {
    return this.db
      .prepare(
        'SELECT h.at,h.status FROM job_history h JOIN companion_jobs j ON j.id=h.job WHERE j.project=? AND j.owner=? AND j.id=? ORDER BY h.seq DESC LIMIT 100',
      )
      .all(project, owner, id).reverse();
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
      const prior = this.db.prepare('SELECT status,grant_json,series FROM companion_jobs WHERE project=? AND owner=? AND id=?')
        .get(project, owner, id);
      if (!prior || !['queued','paused'].includes(String(prior.status))) throw new InputError('Pending task not found', 404);
      if(!paused&&prior.series&&this.db.prepare('SELECT state FROM companion_series_control WHERE series=?').get(prior.series)?.state==='paused')throw new InputError('Resume the series before resuming an occurrence',409);
      if (!paused && readGrant(String(prior.grant_json)).expires <= this.now())
        throw new InputError('The original task authorization has expired', 409);
      const status = paused ? 'paused' : 'queued';
      if (prior.status !== status) this.change(id, status, paused ? 'Paused by its owner' : 'Waiting for scheduled time');
    });
  }

  retryTarget(project:string,owner:string,id:string){
    const row=this.db.prepare('SELECT * FROM companion_jobs WHERE project=? AND owner=? AND id=?').get(project,owner,id) as unknown as JobRow|undefined;
    if(!row)throw new InputError('Task not found',404);
    return {state:row.state,revision:row.revision,report:row.report,team:readGrant(row.grant_json).team};
  }
  retry(project:string,owner:string,id:string,revision:string,grant:WatchGrant){return this.atomic(()=>{
    const row=this.db.prepare('SELECT * FROM companion_jobs WHERE project=? AND owner=? AND id=?').get(project,owner,id) as unknown as JobRow|undefined;
    if(!row)throw new InputError('Task not found',404);
    if(!['failed','cancelled'].includes(row.status)||row.attempts>=3||row.revision!==revision)throw new InputError('Task retry is unavailable or stale',409);
    const prior=readGrant(row.grant_json);
    if(prior.actor!==grant.actor||prior.team!==grant.team)throw new InputError('Retry cannot change task ownership or scope',403);
    if(row.series&&['paused','cancelled'].includes(String(this.db.prepare('SELECT state FROM companion_series_control WHERE series=?').get(row.series)?.state)))throw new InputError('The series is paused or cancelled. Review its controls before retrying.',409);
    if(this.now()+((row.occurrences??1)-(row.occurrence??1))*(row.intervalSeconds??0)*1000>=grant.expires)throw new InputError('Authorization expires before the remaining task occurrences',409);
    this.capacity(project,owner);
    this.db.prepare('UPDATE companion_jobs SET grant_json=?,due=?,notified_at=NULL,acknowledged_at=NULL WHERE id=?').run(JSON.stringify(grant),this.now(),id);
    this.change(id,'queued','Explicit retry requested by its owner');return {id,status:'queued'};
  });}
  controlSeries(project:string,owner:string,series:string,revision:string,action:'pause'|'resume'|'cancel',allowed:(g:WatchGrant)=>boolean){
    const ids=this.atomic(()=>{
      const rows=this.db.prepare("SELECT * FROM companion_jobs WHERE project=? AND owner=? AND series=? AND status IN ('queued','paused','running')").all(project,owner,series) as unknown as JobRow[];
      if(!rows.length)throw new InputError('Pending series not found',404);
      if(rows.some(row=>row.revision!==revision))throw new InputError('Series revision changed',409);
      if(action==='resume'&&rows.some(row=>{const grant=readGrant(row.grant_json);return grant.expires<=this.now()||!allowed(grant);}))throw new InputError('Series authorization expired or was revoked',403);
      const state=action==='resume'?'active':action==='pause'?'paused':'cancelled';
      this.db.prepare('INSERT INTO companion_series_control VALUES(?,?,?,?,?) ON CONFLICT(series) DO UPDATE SET state=excluded.state,updated=excluded.updated').run(series,project,owner,state,this.now());
      for(const row of rows)if(action==='cancel'||row.status!=='running')this.change(row.id,action==='cancel'?'cancelled':action==='pause'?'paused':'queued','Owner changed the remaining series: '+state);
      this.record(series,'series_'+state);return rows.map(row=>row.id);
    });
    if(action==='cancel'&&this.running&&ids.includes(this.running.id))this.running.abort.abort();
    return {series,action};
  }
  briefing(project: string, owner: string, quiet: boolean) {
    if (quiet) return [];
    const selected=new CompanionNotifications(this.db).get(project,owner).enabledKinds;
    if(!selected.length)return [];
    const mask=selected.map(()=>'?').join(',');
    return this.atomic(() => {
      this.db.prepare(`UPDATE companion_jobs SET notified_at=?
        WHERE id IN (SELECT id FROM companion_jobs WHERE project=? AND owner=? AND notified_at IS NULL
          AND coalesce(kind,CASE WHEN report IS NULL THEN 'analysis' ELSE 'candidate_check' END) IN (${mask})
          AND status IN ('complete','failed') ORDER BY updated DESC LIMIT 20)`).run(this.now(), project, owner,...selected);
      return this.db.prepare(`SELECT id,detail,status,revision,report,notified_at AS notifiedAt FROM companion_jobs
        WHERE project=? AND owner=? AND notified_at IS NOT NULL AND acknowledged_at IS NULL AND coalesce(kind,CASE WHEN report IS NULL THEN 'analysis' ELSE 'candidate_check' END) IN (${mask})
        ORDER BY updated DESC LIMIT 20`).all(project, owner,...selected) as unknown as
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
    for (const row of this.db.prepare("SELECT id FROM companion_jobs WHERE status='paused' AND json_extract(CASE WHEN json_valid(grant_json) THEN grant_json END,'$.expires')<=?").all(this.now()))
      this.atomic(() => this.change(String(row.id), 'failed', 'Task authorization expired while paused'));
    this.db.exec('DELETE FROM job_history WHERE job NOT IN (SELECT id FROM companion_jobs);DELETE FROM companion_series_control WHERE series NOT IN (SELECT series FROM companion_jobs WHERE series IS NOT NULL)');
  }
  async tick(allowed: (grant: WatchGrant, project: string) => boolean, execute: Execute) {
    if (this.running||this.stopped) return;
    const row = this.atomic(() => {
      const next = this.db.prepare(`UPDATE companion_jobs SET attempts=attempts+1
        WHERE id=(SELECT id FROM companion_jobs WHERE due<=? AND status='queued' ORDER BY due,rowid LIMIT 1)
        AND status='queued' RETURNING *`).get(this.now()) as unknown as JobRow | undefined;
      if (next) this.change(next.id, 'running', 'Checking the selected revision');
      return next;
    });
    if (!row) return;
    let grant: WatchGrant;
    try { grant = readGrant(row.grant_json); }
    catch {
      this.atomic(() => this.change(row.id, 'failed', 'Stored task authorization is invalid'));
      return;
    }
    const abort = new AbortController(),
      deadline = this.now() + 45_000;
    this.running = { id: row.id, abort };
    const check = () => {
      abort.signal.throwIfAborted();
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
    let onAbort=()=>{};
    const interrupted=new Promise<never>((_,reject)=>{onAbort=()=>reject(abort.signal.reason);abort.signal.addEventListener('abort',onAbort,{once:true});});
    try {
      check();
      const result = await Promise.race([execute(row, abort.signal, check),interrupted]);
      check();
      this.atomic(() => {
        this.db
          .prepare('UPDATE companion_jobs SET analysis=?,check_id=? WHERE id=?')
          .run(JSON.stringify(result.diagnostics), result.checkId ?? null, row.id);
        this.change(row.id, 'complete', result.summary);
        const seriesState=row.series?this.db.prepare('SELECT state FROM companion_series_control WHERE series=?').get(row.series)?.state:undefined;
        if (row.series && row.occurrence! < row.occurrences!&&seriesState!=='cancelled') {
          const next = randomUUID();
          // Completion and its sole successor commit together. Downtime never causes catch-up bursts.
          this.db.prepare(`INSERT INTO companion_jobs(id, project, owner, state, revision, due, updated, attempts, status, detail,
            grant_json, report, kind, series, occurrence, occurrences, intervalSeconds)
            SELECT ?, project, owner, state, revision, ?, ?, 0, 'queued', '', grant_json, report, kind, series,
            occurrence+1, occurrences, intervalSeconds FROM companion_jobs WHERE id=? AND kind='candidate_review'`)
            .run(next, this.now() + row.intervalSeconds! * 1000, this.now(), row.id);
          this.change(next,seriesState==='paused'?'paused':'queued',seriesState==='paused'?'Remaining series paused by its owner':'Waiting for next review');
        }
      });
    } catch (issue) {
      if (this.db.prepare('SELECT status FROM companion_jobs WHERE id=?').get(row.id)?.status !== 'running') return;
      const failure = abort.signal.reason instanceof InputError ? abort.signal.reason : issue;
      if (failure instanceof InputError && [408, 429, 503].includes(failure.statusCode) && row.attempts < 3 &&
          this.now() + 1000 * 2 ** row.attempts < grant.expires) {
        this.atomic(() => {
          const paused=row.series&&this.db.prepare('SELECT state FROM companion_series_control WHERE series=?').get(row.series)?.state==='paused';
          this.change(row.id, paused?'paused':'queued', 'Worker temporarily unavailable. Retrying shortly.');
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
      abort.signal.removeEventListener('abort',onAbort);
      this.running = undefined;
    }
  }

  deliverEvents(authorized: (grant: WatchGrant, project: string) => boolean,
    enabled: (project: string, owner: string, kind: NonNullable<CompanionJob['kind']>) => boolean,
    publish: (actor: string, effect: string) => void) {
    const now = this.now();
    const due = this.db.prepare(`SELECT id FROM companion_jobs WHERE event_due<=?
      ORDER BY event_due,rowid LIMIT 16`).all(now);
    for (const { id } of due) this.atomic(() => {
      const row = this.db.prepare(`SELECT project,owner,grant_json,attempts,status,event_attempts,
        coalesce(kind,CASE WHEN report IS NULL THEN 'analysis' ELSE 'candidate_check' END) AS kind
        FROM companion_jobs WHERE id=? AND event_due<=? AND status IN ('failed','complete')`).get(id,now);
      if (!row) return;
      let attempts = Number(row.event_attempts);
      const record = (status: NonNullable<CompanionJob['eventStatus']>, next: number | null) => {
        this.db.prepare('UPDATE companion_jobs SET event_status=?,event_due=?,event_updated=?,event_attempts=? WHERE id=?')
          .run(status,next,now,attempts,id);
      };
      let grant: WatchGrant;
      try { grant = readGrant(String(row.grant_json)); }
      catch { record('suppressed',null); return; }
      try {
        if (grant.expires <= now || !authorized(grant, String(row.project))) {
          record('suppressed',null); return;
        }
        if (!enabled(String(row.project),String(row.owner),row.kind as NonNullable<CompanionJob['kind']>)) {
          record('held',Math.min(now + 60000,grant.expires)); return;
        }
        // The event store commits independently. Its unique effect identifies this exact job attempt on replay.
        publish(grant.actor,`pip-job:${id}:${row.attempts}:${row.status}`);
      } catch {
        attempts++;
        record(attempts >= 5 ? 'failed' : 'retrying', attempts >= 5 ? null : now + 1000 * 2 ** (attempts - 1));
        return;
      }
      attempts++;
      record('published',null);
    });
  }
}
