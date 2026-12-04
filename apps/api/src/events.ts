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

export class WorkspaceEvents {
  private db: DatabaseSync;
  private clients = new Map<PassThrough, Subscriber>();
  private heartbeat: ReturnType<typeof setInterval>;
  private watch: ReturnType<typeof setInterval>;
  private sweep: ReturnType<typeof setInterval>;

  private now: () => number;

  constructor(file: string, now = Date.now) {
    this.now = now;
    this.db = new DatabaseSync(file);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=1000;
      CREATE TABLE IF NOT EXISTS workspace_changes(
        seq INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, project TEXT, member TEXT
      );`);
    this.cleanup();
    this.heartbeat = setInterval(() => {
      for (const [stream, client] of this.clients) {
        if (!client.active()) stream.end();
        else this.write(stream, ': heartbeat\n\n');
      }
    }, 15_000).unref();
    this.watch = setInterval(() => this.flush(), 500).unref();
    this.sweep = setInterval(() => this.cleanup(), 60_000).unref();
  }

  private watermark() {
    return Number(this.db.prepare("SELECT seq FROM sqlite_sequence WHERE name='workspace_changes'").get()?.seq ?? 0);
  }

  connect(permits: Subscriber['permits'], active = () => true, after?: number) {
    if (this.clients.size >= 24) throw new InputError('Live update capacity reached', 429);
    const stream = new PassThrough();
    const cursor = after ?? this.watermark();
    this.clients.set(stream, { permits, active, cursor });
    stream.once('close', () => this.clients.delete(stream));
    this.write(stream, ': connected\n\n' + (after === undefined ? 'id: ' + cursor + '\nevent: checkpoint\ndata: cursor\n\n' : ''));
    this.flush();
    return stream;
  }

  private write(stream: PassThrough, message: string) {
    if (!stream.write(message)) stream.destroy();
    return !stream.destroyed;
  }

  private flush() {
    if (!this.clients.size) return;
    const floor = Number(this.db.prepare('SELECT min(seq) AS seq FROM workspace_changes').get()?.seq ?? this.watermark() + 1);
    const head = this.watermark();
    const read = this.db.prepare('SELECT seq,project,member FROM workspace_changes WHERE seq>? AND seq<=? ORDER BY seq LIMIT ?');
    for (const [stream, client] of this.clients) {
      if (!client.active()) { stream.end(); this.clients.delete(stream); continue; }
      if (client.cursor < floor - 1 || client.cursor > head || head - client.cursor > maxReplay) {
        client.cursor = head;
        this.write(stream, 'id: ' + head + '\nevent: reset\ndata: workspace\n\n');
        continue;
      }
      if (head === client.cursor) continue;
      for (const row of read.all(client.cursor, head, maxReplay)) {
        client.cursor = Number(row.seq);
        if (!client.permits({ project: typeof row.project === 'string' ? row.project : undefined, membership: typeof row.member === 'string' ? row.member : undefined })) continue;
        if (!this.write(stream, 'id: ' + client.cursor + '\ndata: workspace\n\n')) break;
      }
    }
  }

  private cleanup() {
    this.db.prepare('DELETE FROM workspace_changes WHERE at<=?').run(this.now() - retention);
  }

  publish(change: WorkspaceChange) {
    const { lastInsertRowid } = this.db.prepare('INSERT INTO workspace_changes(at,project,member) VALUES(?,?,?)')
      .run(this.now(), change.project ?? null, change.membership ?? null);
    this.db.prepare('DELETE FROM workspace_changes WHERE seq<=?').run(Number(lastInsertRowid) - maxEvents);
    this.flush();
  }

  stats() {
    return { retained: Number(this.db.prepare('SELECT count(*) AS n FROM workspace_changes').get()?.n), subscribers: this.clients.size };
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
