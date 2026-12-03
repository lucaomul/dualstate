import type { DatabaseSync } from 'node:sqlite';
import { InputError } from './git.ts';

type Scope = { org: string; channel: string };
type Actor = { id: string; name: string };
type Post = { nonce: string; text: string; mention?: string; title?: string };
const keepMs = 90 * 86_400_000;
const columns = 'id,author,name,at,title,text,mention';

export class OrganizationChannels {
  private db: DatabaseSync;
  constructor(db: DatabaseSync) {
    this.db = db;
    db.exec(`CREATE TABLE IF NOT EXISTS channel_posts(
      id INTEGER PRIMARY KEY AUTOINCREMENT, org TEXT NOT NULL REFERENCES organizations(id), channel TEXT NOT NULL,
      parent INTEGER REFERENCES channel_posts(id) ON DELETE CASCADE, nonce TEXT NOT NULL, author TEXT NOT NULL,
      name TEXT NOT NULL, at INTEGER NOT NULL, updated INTEGER NOT NULL, title TEXT, text TEXT NOT NULL, mention TEXT,
      UNIQUE(org,channel,author,nonce), CHECK((parent IS NULL) = (title IS NOT NULL))
    );
    CREATE INDEX IF NOT EXISTS channel_page ON channel_posts(org,channel,parent,id DESC);
    CREATE INDEX IF NOT EXISTS channel_expiry ON channel_posts(updated) WHERE parent IS NULL;`);
    this.clean();
  }
  private clean() {
    this.db.prepare('DELETE FROM channel_posts WHERE parent IS NULL AND updated<=?').run(Date.now() - keepMs);
  }
  private member({ org, channel }: Scope, actor: string) {
    return channel === 'general'
      ? this.db.prepare('SELECT 1 FROM org_people WHERE org=? AND actor=?').get(org, actor)
      : this.db.prepare('SELECT 1 FROM team_people WHERE org=? AND team=? AND actor=?').get(org, channel, actor);
  }
  private authorize(scope: Scope, actor: Actor) {
    if (!this.member(scope, actor.id)) throw new InputError('Channel not found', 404);
    this.clean();
  }
  private root({ org, channel }: Scope, thread: number) {
    const row = this.db
      .prepare('SELECT ' + columns + ' FROM channel_posts WHERE org=? AND channel=? AND id=? AND parent IS NULL')
      .get(org, channel, thread);
    if (!row) throw new InputError('Thread not found', 404);
    return row;
  }
  list(scope: Scope, actor: Actor, before: number) {
    this.authorize(scope, actor);
    const rows = this.db
      .prepare(
        `SELECT t.id,t.title,t.name,t.updated,
      (SELECT count(*) FROM channel_posts p WHERE p.org=t.org AND p.channel=t.channel AND p.parent=t.id) replies,
      (t.mention IS :actor OR EXISTS(SELECT 1 FROM channel_posts p WHERE p.org=t.org AND p.channel=t.channel AND p.parent=t.id AND p.mention=:actor)) mentioned
      FROM channel_posts t WHERE t.org=:org AND t.channel=:channel AND t.parent IS NULL AND t.id<:before ORDER BY t.id DESC LIMIT 26`,
      )
      .all({ ...scope, actor: actor.id, before });
    return { threads: rows.slice(0, 25), before: rows.length > 25 ? Number(rows[24].id) : null };
  }
  read(scope: Scope, actor: Actor, thread: number, before: number) {
    this.authorize(scope, actor);
    const root = this.root(scope, thread);
    const rows = this.db
      .prepare(
        'SELECT ' +
          columns +
          ' FROM channel_posts WHERE org=? AND channel=? AND parent=? AND id<? ORDER BY id DESC LIMIT 26',
      )
      .all(scope.org, scope.channel, thread, before);
    return { root, messages: rows.slice(0, 25).reverse(), before: rows.length > 25 ? Number(rows[24].id) : null };
  }
  post(scope: Scope, actor: Actor, thread: number | null, input: Post) {
    this.authorize(scope, actor);
    if (thread !== null) this.root(scope, thread);
    const { org, channel } = scope;
    const existing = this.db
      .prepare(
        'SELECT id,parent,title,text,mention FROM channel_posts WHERE org=? AND channel=? AND author=? AND nonce=?',
      )
      .get(org, channel, actor.id, input.nonce);
    if (existing) {
      if (
        existing.parent !== thread ||
        existing.text !== input.text ||
        existing.mention !== (input.mention ?? null) ||
        existing.title !== (input.title ?? null)
      )
        throw new InputError('This message identifier was already used', 409);
      return { id: Number(existing.id), repeated: true };
    }
    if (input.mention && !this.member(scope, input.mention)) throw new InputError('Choose a current channel member');
    const count = this.db
      .prepare('SELECT count(*) n FROM channel_posts WHERE org=? AND channel=? AND parent IS ?')
      .get(org, channel, thread);
    if (Number(count?.n) >= (thread === null ? 250 : 100))
      throw new InputError('Channel discussion limit reached', 429);
    const now = Date.now();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const row = this.db
        .prepare(
          'INSERT INTO channel_posts(org,channel,parent,nonce,author,name,at,updated,title,text,mention) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
        )
        .run(
          org,
          channel,
          thread,
          input.nonce,
          actor.id,
          actor.name,
          now,
          now,
          input.title ?? null,
          input.text,
          input.mention ?? null,
        );
      if (thread !== null)
        this.db
          .prepare('UPDATE channel_posts SET updated=? WHERE id=? AND org=? AND channel=?')
          .run(now, thread, org, channel);
      this.db.exec('COMMIT');
      return { id: Number(row.lastInsertRowid), repeated: false };
    } catch (issue) {
      this.db.exec('ROLLBACK');
      throw issue;
    }
  }
}
