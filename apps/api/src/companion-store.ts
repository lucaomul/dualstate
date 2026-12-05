import { CompanionNotifications } from './companion-notifications.ts';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { InputError } from './git.ts';
import type { CompanionTaskKind, Briefing, CompanionMemory, QuietHours, WatchEvent } from '../../../packages/shared/src/companion.ts';
import type { PipFinding } from '../../../packages/shared/src/pip.ts';
import type { ProjectTimeline } from './project-activity.ts';

const day = 86_400_000;
type MemoryInput = Pick<CompanionMemory, 'note' | 'source' | 'pinned' | 'revision'> & { days: number };
export function quietAt(policy: QuietHours, now: number) {
  const hour = new Date(now).getUTCHours();
  return (
    policy.snooze > now ||
    (policy.start < policy.end
      ? hour >= policy.start && hour < policy.end
      : policy.start > policy.end && (hour >= policy.start || hour < policy.end))
  );
}
const credential =
  /-----BEGIN [\w ]*PRIVATE KEY|\b(?:gh[pousr]_|github_pat_|ds_|sk-(?:proj-)?|AIza)[\w-]{15,}|\beyJ[\w-]+\.eyJ[\w-]+\.[\w-]+|\b(?:bearer\s+|(?:api[_ -]?key|password|secret|access[_ -]?token)\s*[:=]\s*)\S+/i;
export class CompanionStore {
  readonly db: DatabaseSync;
  readonly notifications:CompanionNotifications;
  private now: () => number;
  constructor(file: string, now = Date.now) {
    this.now = now;
    this.db = new DatabaseSync(file);
    this.db.exec(`PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS memories(id TEXT PRIMARY KEY, scope TEXT NOT NULL, space TEXT NOT NULL, owner TEXT NOT NULL,
        note TEXT NOT NULL, source TEXT NOT NULL, revision TEXT, pinned INTEGER NOT NULL, version INTEGER NOT NULL,
        created INTEGER NOT NULL, updated INTEGER NOT NULL, expires INTEGER NOT NULL, UNIQUE(scope,space,note));
      CREATE INDEX IF NOT EXISTS memory_scope ON memories(scope,space,pinned,updated);
      CREATE TABLE IF NOT EXISTS memory_history(seq INTEGER PRIMARY KEY,scope TEXT,space TEXT,memory TEXT,actor TEXT,action TEXT,at INTEGER);
      CREATE INDEX IF NOT EXISTS memory_history_scope ON memory_history(scope,space,seq);
      CREATE TABLE IF NOT EXISTS observations(id INTEGER PRIMARY KEY AUTOINCREMENT,project TEXT NOT NULL,
        fingerprint TEXT NOT NULL, observed INTEGER NOT NULL, finding TEXT NOT NULL, UNIQUE(project,fingerprint));
      CREATE INDEX IF NOT EXISTS observation_recent ON observations(project,id);
      CREATE TABLE IF NOT EXISTS inbox(project TEXT,actor TEXT,event INTEGER DEFAULT 0,activity INTEGER DEFAULT 0,
        start INTEGER DEFAULT 0,end INTEGER DEFAULT 0,snooze INTEGER DEFAULT 0, PRIMARY KEY(project,actor));
      CREATE TABLE IF NOT EXISTS dirty(project TEXT PRIMARY KEY, due INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS dirty_due ON dirty(due);
    `);
    this.notifications=new CompanionNotifications(this.db);
    this.clean();
  }
  eraseAccount(owner: string) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare("DELETE FROM memories WHERE scope='personal' AND space=?").run(owner);
      this.db.prepare("DELETE FROM memory_history WHERE scope='personal' AND space=?").run(owner);
      this.db.prepare('DELETE FROM inbox WHERE actor=?').run(owner);
      this.notifications.erase(owner);
      this.db.prepare('DELETE FROM companion_series_control WHERE owner=?').run(owner);
      this.db.prepare('DELETE FROM job_history WHERE job IN (SELECT id FROM companion_jobs WHERE owner=?)').run(owner);
      this.db.prepare('DELETE FROM companion_jobs WHERE owner=?').run(owner);
      this.db.exec('COMMIT');
    } catch (issue) { this.db.exec('ROLLBACK'); throw issue; }
  }
  clean() {
    this.db.prepare('DELETE FROM memory_history WHERE at<?').run(this.now() - 30 * day);
    this.db.prepare('DELETE FROM memories WHERE expires<=?').run(this.now());
    this.db.prepare('DELETE FROM observations WHERE observed<?').run(this.now() - 30 * day);
  }
  memories(scope: CompanionMemory['scope'], space: string): CompanionMemory[] {
    return this.db
      .prepare(
        'SELECT id,scope,owner,note,source,revision,pinned,version,created,updated,expires FROM memories WHERE scope=? AND space=? AND expires>? ORDER BY pinned DESC,updated DESC,id',
      )
      .all(scope, space, this.now())
      .map((row) => ({ ...row, pinned: !!row.pinned }) as unknown as CompanionMemory);
  }
  history(scope: CompanionMemory['scope'], space: string) {
    return this.db
      .prepare(
        'SELECT seq,memory,actor,action,at FROM memory_history WHERE scope=? AND space=? ORDER BY seq DESC LIMIT 50',
      )
      .all(scope, space);
  }
  private audit(
    scope: CompanionMemory['scope'],
    space: string,
    id: string,
    actor: string,
    action: string,
    change: () => void,
  ) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      change();
      this.db
        .prepare('INSERT INTO memory_history(scope,space,memory,actor,action,at) VALUES(?,?,?,?,?,?)')
        .run(scope, space, id, actor, action, this.now());
      this.db
        .prepare(
          'DELETE FROM memory_history WHERE scope=? AND space=? AND seq<=(SELECT seq FROM memory_history WHERE scope=? AND space=? ORDER BY seq DESC LIMIT 1 OFFSET 250)',
        )
        .run(scope, space, scope, space);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  save(
    scope: CompanionMemory['scope'],
    space: string,
    owner: string,
    input: MemoryInput,
    previous?: { id: string; version: number; moderate: boolean },
  ) {
    if (credential.test(input.note) || credential.test(input.source))
      throw new InputError('Remove credentials from the memory and its source', 422);
    const rows = this.memories(scope, space);
    const prior = previous && rows.find((row) => row.id === previous.id);
    if (previous) this.check(prior, owner, previous.version, previous.moderate);
    if (rows.some((row) => row.id !== prior?.id && row.note === input.note))
      throw new InputError('This scope already has that memory', 409);
    if (!previous && rows.length >= 100) throw new InputError('This memory space is full', 429);
    const id = prior?.id ?? randomUUID(),
      now = this.now();
    this.db.prepare('DELETE FROM memories WHERE scope=? AND space=? AND expires<=?').run(scope, space, now);
    this.audit(scope, space, id, owner, prior ? 'updated' : 'created', () => {
      if (prior)
        this.db
          .prepare(
            'UPDATE memories SET note=?,source=?,revision=?,pinned=?,version=version+1,updated=?,expires=? WHERE id=?',
          )
          .run(input.note, input.source, input.revision, Number(input.pinned), now, now + input.days * day, id);
      else
        this.db
          .prepare('INSERT INTO memories VALUES(?,?,?,?,?,?,?,?,1,?,?,?)')
          .run(
            id,
            scope,
            space,
            owner,
            input.note,
            input.source,
            input.revision,
            Number(input.pinned),
            now,
            now,
            now + input.days * day,
          );
    });
    return this.memories(scope, space).find((row) => row.id === id)!;
  }
  private check(row: CompanionMemory | undefined, owner: string, version: number, moderate: boolean) {
    if (!row) throw new InputError('Memory not found', 404);
    if (row.owner !== owner && !moderate) throw new InputError('Memory owner access required', 403);
    if (row.version !== version) throw new InputError('The memory changed. Refresh before editing.', 409);
  }
  remove(
    scope: CompanionMemory['scope'],
    space: string,
    owner: string,
    id: string,
    version: number,
    moderate: boolean,
  ) {
    this.check(
      this.memories(scope, space).find((row) => row.id === id),
      owner,
      version,
      moderate,
    );
    this.audit(scope, space, id, owner, 'deleted', () => {
      this.db.prepare('DELETE FROM memories WHERE id=? AND scope=? AND space=?').run(id, scope, space);
    });
  }
  dirty(project: string, delay = 900) {
    this.db
      .prepare('INSERT INTO dirty VALUES(?,?) ON CONFLICT(project) DO UPDATE SET due=min(due,excluded.due)')
      .run(project, this.now() + delay);
  }
  async collect(snapshot: (project: string) => Promise<PipFinding[]>) {
    const row = this.db.prepare('SELECT project FROM dirty WHERE due<=? ORDER BY due LIMIT 1').get(this.now());
    if (!row) return;
    const project = String(row.project);
    // Keep a newer change queued if it arrives during the Git read. Recover abandoned leases on restart.
    const lease = this.now() + 30_000;
    this.db.prepare('UPDATE dirty SET due=? WHERE project=?').run(lease, project);
    try {
      this.record(project, await snapshot(project));
      this.db.prepare('DELETE FROM dirty WHERE project=? AND due=?').run(project, lease);
    } catch {
      this.db.prepare('UPDATE dirty SET due=? WHERE project=? AND due=?').run(this.now() + 30_000, project, lease);
    }
  }
  record(project: string, findings: PipFinding[]) {
    const insert = this.db.prepare(
      'INSERT OR IGNORE INTO observations(project,fingerprint,observed,finding) VALUES(?,?,?,?)',
    );
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const finding of findings.slice(0, 100)) {
        const { disposition, ...shared } = finding;
        void disposition;
        const fingerprint = createHash('sha256')
          .update(
            JSON.stringify([
              finding.id,
              finding.conclusion,
              finding.evidence.map((e) => [e.source, e.entity, e.revision, e.label, e.paths, e.symbols]),
            ]),
          )
          .digest('hex');
        insert.run(project, fingerprint, this.now(), JSON.stringify(shared));
      }
      this.db
        .prepare(
          'DELETE FROM observations WHERE project=? AND id<=(SELECT id FROM observations WHERE project=? ORDER BY id DESC LIMIT 1 OFFSET 250)',
        )
        .run(project, project);
      this.db.exec('COMMIT');
    } catch (issue) {
      this.db.exec('ROLLBACK');
      throw issue;
    }
  }
  briefing(project: string, actor: string, timeline: ProjectTimeline): Briefing {
    const row = this.db.prepare('SELECT * FROM inbox WHERE project=? AND actor=?').get(project, actor);
    const event = Number(row?.event ?? 0),
      activity = Number(row?.activity ?? 0);
    const events: WatchEvent[] = this.db
      .prepare(
        'SELECT id,observed,finding FROM observations WHERE project=? AND id>? AND observed>=? ORDER BY id LIMIT 26',
      )
      .all(project, event, this.now() - 30 * day)
      .map((r) => ({ id: Number(r.id), observed: Number(r.observed), finding: JSON.parse(String(r.finding)) }));
    const changes = timeline.after(project, activity);
    const policy = { start: Number(row?.start ?? 0), end: Number(row?.end ?? 0), snooze: Number(row?.snooze ?? 0) };
    const page = events.slice(0, 25),
      activityPage = changes.slice(0, 25);
    return {
      events: page,
      activity: activityPage,
      more: events.length > 25 || changes.length > 25,
      policy,
      quiet: quietAt(policy, this.now()),
      through: { event: page.at(-1)?.id ?? event, activity: activityPage.at(-1)?.id ?? activity },
    };
  }
  acknowledge(project: string, actor: string, event: number, activity: number, timeline: ProjectTimeline) {
    const current = this.briefing(project, actor, timeline).through;
    if (event > current.event || activity > current.activity)
      throw new InputError('Refresh the briefing before acknowledging it', 409);
    this.db
      .prepare(
        'INSERT INTO inbox(project,actor,event,activity) VALUES(?,?,?,?) ON CONFLICT(project,actor) DO UPDATE SET event=max(event,excluded.event),activity=max(activity,excluded.activity)',
      )
      .run(project, actor, event, activity);
  }
  allowsTaskEvent(project: string, actor: string, kind: CompanionTaskKind) {
    if (!this.notifications.get(project,actor).enabledKinds.includes(kind)) return false;
    const row = this.db.prepare('SELECT start,end,snooze FROM inbox WHERE project=? AND actor=?').get(project,actor);
    return !row || !quietAt({ start:Number(row.start), end:Number(row.end), snooze:Number(row.snooze) }, this.now());
  }
  policy(project: string, actor: string, policy: QuietHours) {
    this.db
      .prepare(
        'INSERT INTO inbox(project,actor,start,end,snooze) VALUES(?,?,?,?,?) ON CONFLICT(project,actor) DO UPDATE SET start=excluded.start,end=excluded.end,snooze=excluded.snooze',
      )
      .run(project, actor, policy.start, policy.end, policy.snooze);
  }
}
