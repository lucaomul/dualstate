import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { ApprovalCheckEvidence, CandidateCheck, CandidateCheckOutcome, CandidateCheckStatus, CheckExecutionEvidence } from '../../../packages/shared/src/index.ts';
import type { CheckArtifact, CheckArtifactReference } from '../../../packages/shared/src/check-artifact.ts';
import type { TestReport } from './check-artifact.ts';
import { InputError } from './git.ts';

interface CheckRow {
  id: string;
  project: string;
  report: string;
  revision: string;
  profile: string;
  status: CandidateCheck['status'];
  outcome: CandidateCheckOutcome | null;
  created: number;
  finished: number | null;
  started: number | null;
  attempt: number;
  lease: string | null;
  expires: number | null;
  checksum: string | null;
  result_receipt: string | null;
}

interface ResultReceipt {
  signature: string;
  checksum: string | null;
  sandboxMs: number | null;
  artifact?: CheckArtifactReference;
}
const leaseMs = 5 * 60_000;
const maxAttempts = 2;
const stages = ['dependency_install', 'typecheck', 'build', 'test'] as const;

export function stateCheckTarget(state: string, revision: string) { return 'state:' + state + ':' + revision; }

export function checkTarget(value: string) {
  const match = /^state:([0-9a-f-]{36}):([0-9a-f]{40})$/.exec(value);
  return match ? { state: match[1], revision: match[2] } : null;
}

function publicCheck(row: CheckRow): CandidateCheck {
  const receipt = row.result_receipt ? JSON.parse(row.result_receipt) as ResultReceipt : null;
  const failed = row.outcome ? stages.findIndex(stage => stage === row.outcome) : -1;
  const evidence: CheckExecutionEvidence | undefined = receipt ? {
    archiveSha256: receipt.checksum, sandboxMs: receipt.sandboxMs, ...(receipt.artifact && { artifact: receipt.artifact }),
    stages: stages.map((id, index) => ({ id, status: row.outcome === 'passed' || (failed >= 0 && index < failed)
      ? 'passed' : index === failed ? 'failed' : failed >= 0 || row.outcome === 'unsupported_source' ? 'skipped' : 'unknown' })),
  } : undefined;
  return { id: row.id, revision: row.revision, profile: row.profile, status: row.status, outcome: row.outcome,
    requestedAt: new Date(row.created).toISOString(), startedAt: row.started === null ? null : new Date(row.started).toISOString(), finishedAt: row.finished === null ? null : new Date(row.finished).toISOString(),
    ...(evidence && { evidence }) };
}

export class CandidateChecks {
  private db: DatabaseSync;
  private now: () => number;
  private artifactRetentionMs: number;
  private artifactSweep: ReturnType<typeof setInterval>;
  readonly profile?: string;
  readonly required: boolean;


  constructor(database: string, options: { profile?: string; required?: boolean; now?: () => number; artifactRetentionDays?: number }) {
    const days = options.artifactRetentionDays ?? 30;
    if (!Number.isInteger(days) || days < 1 || days > 90) throw new Error('Artifact retention must be 1–90 days');
    this.artifactRetentionMs = days * 86_400_000;
    this.profile = options.profile;
    this.required = Boolean(options.required);
    this.now = options.now ?? Date.now;
    this.db = new DatabaseSync(database);
    this.db.exec(`
      PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS candidate_checks(
        id TEXT PRIMARY KEY, project TEXT NOT NULL, report TEXT NOT NULL, revision TEXT NOT NULL,
        profile TEXT NOT NULL, status TEXT NOT NULL, outcome TEXT, created INTEGER NOT NULL,
        finished INTEGER, started INTEGER, attempt INTEGER NOT NULL DEFAULT 0, lease TEXT, expires INTEGER, checksum TEXT, result_receipt TEXT,
        UNIQUE (project, report, profile)
      );
      CREATE TABLE IF NOT EXISTS runner_heartbeats(profile TEXT PRIMARY KEY, seen INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS checks_dispatch ON candidate_checks(profile, status, created);
      CREATE TABLE IF NOT EXISTS check_artifacts(
        id TEXT PRIMARY KEY, project TEXT NOT NULL, report TEXT NOT NULL,
        expires INTEGER NOT NULL, sha TEXT NOT NULL, data TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS check_artifacts_retention ON check_artifacts(project,expires);
      CREATE TABLE IF NOT EXISTS scheduled_check_dispatches(
        job TEXT PRIMARY KEY, check_id TEXT NOT NULL, created INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS scheduled_dispatch_expiry ON scheduled_check_dispatches(created);
    `);
    const columns = this.db.prepare("PRAGMA table_info(candidate_checks)").all();
    this.pruneArtifacts();
    this.artifactSweep = setInterval(() => this.pruneArtifacts(), 60_000).unref();
    if (!columns.some(column => column.name === 'started')) {
      this.db.exec('ALTER TABLE candidate_checks ADD COLUMN started INTEGER');
    }
    if (!columns.some(column => column.name === 'result_receipt')) this.db.exec('ALTER TABLE candidate_checks ADD COLUMN result_receipt TEXT');
  }

  counts() {
    return Object.fromEntries(this.db.prepare("SELECT status,count(*) AS total FROM candidate_checks GROUP BY status").all()
      .map(row => [String(row.status), Number(row.total)]));
  }

  health() {
    const now = this.now();
    const row = this.db.prepare(`SELECT count(*) FILTER(WHERE status='running' AND expires<=?) AS expired,
      count(*) FILTER(WHERE status='error') AS errors, COALESCE(sum(max(0,attempt-1)),0) AS retries,
      min(created) FILTER(WHERE status='queued') AS oldest FROM candidate_checks WHERE profile=?`)
      .get(now, this.profile ?? '');
    return { expiredLeases: Number(row?.expired), failedJobs: Number(row?.errors), retainedRetries: Number(row?.retries),
      oldestQueuedMs: typeof row?.oldest === 'number' ? Math.max(0, now - row.oldest) : null };
  }

  private pruneArtifacts() { this.db.prepare('DELETE FROM check_artifacts WHERE expires<=?').run(this.now()); }
  close() { clearInterval(this.artifactSweep); this.db.close(); }

  private requireProfile() {
    if (!this.profile) throw new InputError('An isolated check runner is not configured', 503);
    return this.profile;
  }

  private reclaim() {
    const now = this.now();
    this.db.prepare(`UPDATE candidate_checks SET status=CASE WHEN attempt<? THEN 'queued' ELSE 'error' END,
      outcome=CASE WHEN attempt<? THEN NULL ELSE 'runner_error' END,
      finished=CASE WHEN attempt<? THEN NULL ELSE ? END, lease=NULL, expires=NULL, checksum=NULL
      WHERE status='running' AND expires<=?`).run(maxAttempts, maxAttempts, maxAttempts, now, now);
  }

  private find(project: string, report: string, profile: string) {
    return this.db.prepare('SELECT * FROM candidate_checks WHERE project=? AND report=? AND profile=?')
      .get(project, report, profile) as unknown as CheckRow | undefined;
  }

  status(project: string, report: string, isState = false): CandidateCheckStatus {
    this.reclaim();
    const row = this.profile ? this.find(project, report, this.profile) : undefined;
    return { configured: Boolean(this.profile), required: !isState && this.required, runnerLastSeen: this.lastSeen(), check: row ? publicCheck(row) : null };
  }

  candidateResults(project: string, reports: string[]) {
    const results = new Map<string, CandidateCheck>();
    if (!this.profile || !reports.length) return results;
    this.reclaim();
    const placeholders = reports.map(() => '?').join(',');
    const rows = this.db.prepare(`SELECT * FROM candidate_checks WHERE project=? AND profile=? AND report IN (${placeholders})`)
      .all(project, this.profile, ...reports) as unknown as CheckRow[];
    for (const row of rows) results.set(row.report, publicCheck(row));
    return results;
  }

  scheduledDispatch(job: string) {
    const previous = this.db.prepare('SELECT check_id FROM scheduled_check_dispatches WHERE job=?').get(job);
    return previous ? String(previous.check_id) : undefined;
  }

  enqueueScheduled(project: string, report: string, revision: string, job: string) {
    return this.scheduledDispatch(job) ?? this.enqueue(project, report, revision, false, job).id;
  }

  enqueue(project: string, report: string, revision: string, rerun = false, scheduledJob?: string) {
    const profile = this.requireProfile();
    this.reclaim();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const existing = this.find(project, report, profile);
      if (existing && existing.revision !== revision) throw new InputError('Candidate revision changed', 409);
      const reference = existing?.status === 'passed' ? publicCheck(existing).evidence?.artifact : undefined;
      const evidenceRetained = !reference || this.db.prepare(
        'SELECT 1 FROM check_artifacts WHERE id=? AND project=? AND report=? AND expires>?'
      ).get(reference.id, project, report, this.now());
      if (existing && (existing.status === 'queued' || existing.status === 'running' ||
          (!rerun && existing.status === 'passed' && evidenceRetained))) {
        this.recordDispatch(scheduledJob, existing.id);
        this.db.exec('COMMIT');
        return publicCheck(existing);
      }
      const pending = this.db.prepare("SELECT count(*) AS count FROM candidate_checks WHERE profile=? AND status IN ('queued','running')").get(profile);
      if (Number(pending?.count) >= 12) throw new InputError('Candidate check queue is full. Try again later.', 429);
      const id = randomUUID();
      this.db.prepare(`INSERT INTO candidate_checks (id,project,report,revision,profile,status,created)
        VALUES (?,?,?,?,?,'queued',?) ON CONFLICT(project,report,profile) DO UPDATE SET
        id=excluded.id,status='queued',outcome=NULL,created=excluded.created,finished=NULL,started=NULL,attempt=0,lease=NULL,expires=NULL,checksum=NULL,result_receipt=NULL`)
        .run(id, project, report, revision, profile, this.now());
      const state = checkTarget(report);
      if (state) this.db.prepare(`DELETE FROM candidate_checks WHERE project=? AND report LIKE ?
        AND status NOT IN ('queued','running') AND id NOT IN (SELECT id FROM candidate_checks
          WHERE project=? AND report LIKE ? ORDER BY created DESC LIMIT 25)`)
        .run(project, 'state:' + state.state + ':%', project, 'state:' + state.state + ':%');
      const row = this.find(project, report, profile)!;
      this.recordDispatch(scheduledJob, row.id);
      this.db.exec('COMMIT');
      return publicCheck(row);
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  private recordDispatch(job: string | undefined, check: string) {
    if (!job) return;
    this.db.prepare('INSERT INTO scheduled_check_dispatches VALUES (?,?,?)').run(job, check, this.now());
    this.db.prepare('DELETE FROM scheduled_check_dispatches WHERE created<?').run(this.now() - 31 * 86_400_000);
  }

  private heartbeat() {
    this.db.prepare(`INSERT INTO runner_heartbeats VALUES(?,?) ON CONFLICT(profile)
      DO UPDATE SET seen=max(seen,excluded.seen)`).run(this.requireProfile(), this.now());
  }

  lastSeen() {
    if (!this.profile) return null;
    const seen = this.db.prepare('SELECT seen FROM runner_heartbeats WHERE profile=?').get(this.profile)?.seen;
    return seen === undefined ? null : new Date(Number(seen)).toISOString();
  }

  cancel(project: string, report: string) {
    const profile = this.requireProfile();
    this.reclaim();
    const update = this.db.prepare(`UPDATE candidate_checks SET status='cancelled', outcome=NULL, finished=?,
      lease=NULL, expires=NULL, checksum=NULL WHERE project=? AND report=? AND profile=? AND status IN ('queued','running')`)
      .run(this.now(), project, report, profile);
    if (!update.changes) throw new InputError('No pending candidate check to cancel', 409);
    return publicCheck(this.find(project, report, profile)!);
  }

  claim(profile: string) {
    if (this.requireProfile() !== profile) throw new InputError('Runner image does not match the configured profile', 409);
    this.heartbeat();
    this.reclaim();
    const lease = randomUUID();
    const row = this.db.prepare(`UPDATE candidate_checks SET status='running', attempt=attempt+1, lease=?, expires=?, started=?, checksum=NULL
      WHERE id=(SELECT id FROM candidate_checks WHERE profile=? AND status='queued' ORDER BY created LIMIT 1)
      AND (SELECT count(*) FROM candidate_checks WHERE profile=? AND status='running')<2 RETURNING *`)
      .get(lease, this.now() + leaseMs, this.now(), profile, profile) as unknown as CheckRow | undefined;
    return row ? { id: row.id, revision: row.revision, profile: row.profile, lease } : null;
  }

  leased(id: string, lease: string) {
    const row = this.db.prepare(`SELECT * FROM candidate_checks WHERE id=? AND lease=? AND
      status='running' AND expires>? AND profile=?`).get(id, lease, this.now(), this.requireProfile()) as unknown as CheckRow | undefined;
    if (!row) throw new InputError('Check lease is no longer active', 409);
    this.heartbeat();
    return row;
  }

  recordArchive(id: string, lease: string, checksum: string) {
    const row = this.leased(id, lease);
    if (row.checksum && row.checksum !== checksum) throw new InputError('Candidate archive changed during the lease', 409);
    const updated = this.db.prepare(`UPDATE candidate_checks SET checksum=?
      WHERE id=? AND lease=? AND expires>? AND status='running' AND (checksum IS NULL OR checksum=?)`)
      .run(checksum, id, lease, this.now(), checksum);
    if (!updated.changes) throw new InputError('Candidate archive or lease changed', 409);
  }

  finish(id: string, lease: string, revision: string, checksum: string | null, outcome: CandidateCheckOutcome, sandboxMs: number | null = null, testReport?: TestReport) {
    const row = this.db.prepare('SELECT * FROM candidate_checks WHERE id=? AND profile=?').get(id, this.requireProfile()) as
      unknown as CheckRow | undefined;
    const signature = createHash('sha256').update(JSON.stringify([id, lease, revision, checksum, outcome, sandboxMs, ...(testReport ? [testReport] : [])])).digest('hex');
    const previous = row?.result_receipt && JSON.parse(row.result_receipt) as ResultReceipt;
    if (row && previous && previous.signature === signature) {
      this.heartbeat();
      return { replayed: true, row } as const;
    }
    if (!row || row.status !== 'running' || row.lease !== lease || row.expires === null || row.expires <= this.now()) {
      throw new InputError('Check lease is no longer active', 409);
    }
    const infrastructure = outcome === 'runner_error' || outcome === 'unsupported_source';
    if (row.revision !== revision || (checksum !== null && row.checksum !== checksum) ||
      ((!infrastructure || sandboxMs !== null) && !checksum)) {
      throw new InputError('Result does not match the leased candidate archive', 409);
    }
    const status = outcome === 'passed' ? 'passed' : infrastructure ? 'error' : 'failed';
    const receipt: ResultReceipt = { signature, checksum, sandboxMs };
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (testReport && checksum) {
        const { tests, output, diagnostics, framework } = testReport;
        const counts = { passed: 0, failed: 0, skipped: 0 };
        for (const test of tests) counts[test.status]++;
        const complete = testReport.complete && tests.length > 0 &&
          ((outcome === 'passed' && !counts.failed) || (outcome === 'test' && counts.failed > 0));
        const artifact: CheckArtifact = { version: 1, check: id, attempt: row.attempt, revision, profile: row.profile,
          archiveSha256: checksum, complete, output, ...(framework && { framework }), ...(diagnostics && { diagnostics }),
          tests: tests.map(test => ({ ...test, caseId: createHash('sha256')
            .update(JSON.stringify([framework ?? 'node', test.file, test.suites ?? [], test.name])).digest('hex') })) };
        const data = JSON.stringify(artifact);
        const sha256 = createHash('sha256').update(data).digest('hex');
        const expires = this.now() + this.artifactRetentionMs;
        this.db.prepare('INSERT INTO check_artifacts VALUES(?,?,?,?,?,?)').run(id, row.project, row.report, expires, sha256, data);
        this.db.prepare('DELETE FROM check_artifacts WHERE expires<=?').run(this.now());
        this.db.prepare(`DELETE FROM check_artifacts WHERE project=? AND id NOT IN
          (SELECT id FROM check_artifacts WHERE project=? ORDER BY expires DESC, rowid DESC LIMIT 200)`).run(row.project, row.project);
        receipt.artifact = { id, sha256, expiresAt: new Date(expires).toISOString(), complete, counts };
      }
      const update = this.db.prepare(`UPDATE candidate_checks SET status=?,outcome=?,finished=?,lease=NULL,expires=NULL,result_receipt=?
      WHERE id=? AND lease=? AND status='running' AND expires>?`).run(status, outcome, this.now(), JSON.stringify(receipt), id, lease, this.now());
      if (!update.changes) throw new InputError('Check lease is no longer active', 409);
      this.db.exec('COMMIT');
    } catch (issue) { this.db.exec('ROLLBACK'); throw issue; }
    this.heartbeat();
    return { replayed: false, row } as const;
  }

  artifact(project: string, report: string, id: string) {
    const row = this.db.prepare('SELECT sha,data FROM check_artifacts WHERE project=? AND report=? AND id=? AND expires>?')
      .get(project, report, id, this.now());
    if (!row) throw new InputError('Check evidence is unavailable or has expired', 404);
    const data = String(row.data);
    if (createHash('sha256').update(data).digest('hex') !== row.sha) throw new InputError('Check evidence integrity failed', 409);
    return { sha: String(row.sha), data };
  }

  testEvidence(project: string, report: string, revision: string) {
    const check = this.status(project, report).check;
    const ref = check?.evidence?.artifact;
    if (!ref || check.revision !== revision) return;
    try {
      const result = this.artifact(project, report, ref.id);
      if (result.sha !== ref.sha256) return;
      const document = JSON.parse(result.data) as CheckArtifact;
      if (document.check === check.id && document.profile === check.profile &&
          document.archiveSha256 === check.evidence?.archiveSha256) return { document, ref };
    } catch (issue) {
      if (!(issue instanceof InputError)) throw issue;
    }
  }

  approvalEvidence(project: string, report: string, revision: string): ApprovalCheckEvidence {
    const row = this.profile ? this.find(project, report, this.profile) : undefined;
    const run = row?.revision === revision ? publicCheck(row) : null;
    if (this.required && run?.status !== 'passed') {
      throw new InputError('A passing isolated check of this candidate is required before approval', 409);
    }
    return { required: this.required, run };
  }
}
