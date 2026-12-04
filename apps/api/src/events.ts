import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { PassThrough } from 'node:stream';
import { InputError } from './git.ts';

interface WorkspaceChange {
  project?: string;
  membership?: string;
}

type Subscriber = {
  cursor: number;
  permits: (change: WorkspaceChange) => boolean;
  active: () => boolean;
};

const retention = 7 * 86_400_000;
const maxEvents = 10_000;
const maxReplay = 512;
export const eventLineageHeader = 'x-dualstate-event-lineage';
export const eventLineagePattern = /^[a-f0-9]{32}$/;

function initializeLineage(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS workspace_event_lineage(
    id INTEGER PRIMARY KEY CHECK(id=1), token TEXT NOT NULL, restored INTEGER NOT NULL CHECK(restored IN (0,1))
  );`);
  db.prepare('INSERT OR IGNORE INTO workspace_event_lineage VALUES(1,?,0)').run(randomBytes(16).toString('hex'));
}

export function resetRestoredEventLineage(root: string) {
  const db = new DatabaseSync(join(root, 'events.sqlite'));
  try {
    initializeLineage(db);
    db.prepare('UPDATE workspace_event_lineage SET token=?,restored=1 WHERE id=1').run(randomBytes(16).toString('hex'));
  } finally { db.close(); }
}

export class WorkspaceEvents {
  private db: DatabaseSync;
  private clients = new Map<PassThrough, Subscriber>();
  private heartbeat: ReturnType<typeof setInterval>;
  private watch: ReturnType<typeof setInterval>;
  private sweep: ReturnType<typeof setInterval>;
  private failures = 0;
  private resets = 0;
  private duplicates = 0;

  private now: () => number;
  readonly lineage: string;
  private restored: boolean;

  constructor(file: string, now = Date.now) {
    this.now = now;
    this.db = new DatabaseSync(file);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=1000;
      CREATE TABLE IF NOT EXISTS workspace_changes(
        seq INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, project TEXT, member TEXT
      );`);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const columns = this.db.prepare('PRAGMA table_info(workspace_changes)').all();
      if (!columns.some(column => column.name === 'effect')) this.db.exec('ALTER TABLE workspace_changes ADD COLUMN effect TEXT');
      if (!columns.some(column => column.name === 'recovery')) this.db.exec('ALTER TABLE workspace_changes ADD COLUMN recovery INTEGER NOT NULL DEFAULT 0');
      this.db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS workspace_event_effect ON workspace_changes(effect) WHERE effect IS NOT NULL;
        CREATE INDEX IF NOT EXISTS workspace_event_time ON workspace_changes(at);
        CREATE TRIGGER IF NOT EXISTS workspace_event_limit AFTER INSERT ON workspace_changes
        BEGIN DELETE FROM workspace_changes WHERE seq<=NEW.seq-${maxEvents}; END;
        COMMIT;`);
    } catch (issue) { this.db.close(); throw issue; }
    initializeLineage(this.db);
    const lineage = this.db.prepare('SELECT token,restored FROM workspace_event_lineage WHERE id=1').get();
    if (typeof lineage?.token !== 'string' || !eventLineagePattern.test(lineage.token)) {
      this.db.close();
      throw new Error('Workspace event lineage is invalid');
    }
    this.lineage = lineage.token;
    this.restored = lineage.restored === 1;
    this.cleanup();
    this.heartbeat = setInterval(() => {
      for (const [stream, client] of this.clients) {
        if (this.authorized(stream, client)) this.write(stream, ': heartbeat\n\n');
      }
    }, 15_000).unref();
    this.watch = setInterval(() => this.deliver(), 500).unref();
    this.sweep = setInterval(() => {
      try { this.cleanup(); } catch { this.failures++; }
    }, 60_000).unref();
  }

  private watermark() {
    return Number(this.db.prepare("SELECT seq FROM sqlite_sequence WHERE name='workspace_changes'").get()?.seq ?? 0);
  }

  connect(permits: Subscriber['permits'], active = () => true, after?: number, lineage?: string) {
    if (this.clients.size >= 24) throw new InputError('Live update capacity reached', 429);
    const stream = new PassThrough();
    const reset = after !== undefined && (lineage ? lineage !== this.lineage : this.restored);
    const cursor = reset || after === undefined ? this.watermark() : after;
    this.clients.set(stream, { permits, active, cursor });
    stream.once('close', () => this.clients.delete(stream));
    let initial = ': connected\n\n';
    if (reset) { this.resets++; initial += 'id: ' + cursor + '\nevent: reset\ndata: workspace\n\n'; }
    else if (after === undefined) initial += 'id: ' + cursor + '\nevent: checkpoint\ndata: cursor\n\n';
    this.write(stream, initial);
    this.deliver();
    return stream;
  }

  private write(stream: PassThrough, message: string) {
    if (!stream.write(message)) stream.destroy();
    return !stream.destroyed;
  }

  private authorized(stream: PassThrough, client: Subscriber) {
    try {
      if (client.active()) return true;
      stream.end();
    } catch {
      this.failures++;
      stream.destroy();
    }
    this.clients.delete(stream);
    return false;
  }

  private deliver() {
    try { this.flush(); } catch {
      this.failures++;
      for (const stream of this.clients.keys()) stream.destroy();
      this.clients.clear();
    }
  }

  private flush() {
    if (!this.clients.size) return;
    const floor = Number(this.db.prepare('SELECT min(seq) AS seq FROM workspace_changes').get()?.seq ?? this.watermark() + 1);
    const head = this.watermark();
    const read = this.db.prepare('SELECT seq,project,member,recovery FROM workspace_changes WHERE seq>? AND seq<=? ORDER BY seq LIMIT ?');
    for (const [stream, client] of this.clients) {
      if (!this.authorized(stream, client)) continue;
      if (client.cursor < floor - 1 || client.cursor > head || head - client.cursor > maxReplay) {
        client.cursor = head;
        this.resets++;
        this.write(stream, 'id: ' + head + '\nevent: reset\ndata: workspace\n\n');
        continue;
      }
      if (head === client.cursor) continue;
      const rows = read.all(client.cursor, head, maxReplay);
      if (rows.some(row => row.recovery === 1)) {
        client.cursor = head;
        this.resets++;
        this.write(stream, 'id: ' + head + '\nevent: reset\ndata: workspace\n\n');
        continue;
      }
      for (const row of rows) {
        client.cursor = Number(row.seq);
        if (!client.permits({ project: typeof row.project === 'string' ? row.project : undefined, membership: typeof row.member === 'string' ? row.member : undefined })) continue;
        if (!this.write(stream, 'id: ' + client.cursor + '\ndata: workspace\n\n')) break;
      }
    }
  }

  private cleanup() {
    this.db.prepare('DELETE FROM workspace_changes WHERE at<=?').run(this.now() - retention);
  }

  publish(change: WorkspaceChange, effect?: string) {
    const result = this.db.prepare(`INSERT INTO workspace_changes(at,project,member,effect)
      SELECT ?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM workspace_changes WHERE effect=?)`)
      .run(this.now(), change.project ?? null, change.membership ?? null, effect ?? null, effect ?? null);
    if (result.changes === 0) this.duplicates++;
    this.deliver();
  }

  recover() {
    this.db.prepare('INSERT INTO workspace_changes(at,recovery) VALUES(?,1)').run(this.now());
    this.deliver();
  }

  stats() {
    const head = this.watermark();
    return { retained: Number(this.db.prepare('SELECT count(*) AS n FROM workspace_changes').get()?.n),
      subscribers: this.clients.size, replayLag: Math.max(0, ...[...this.clients.values()].map(client => head - client.cursor)),
      resets: this.resets, duplicateEffects: this.duplicates, failures: this.failures };
  }

  stop() {
    clearInterval(this.heartbeat);
    clearInterval(this.watch);
    clearInterval(this.sweep);
    for (const stream of this.clients.keys()) stream.end();
    this.clients.clear();
  }

  close() {
    this.stop();
    this.db.close();
  }
}
