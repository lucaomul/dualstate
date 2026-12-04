import {AccountErasure} from './account-erasure.ts';
import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { InputError } from './git.ts';

type Actor = { id: string; name: string };
export function accountIdentity(actor: string, external?: { issuer: string; subject: string }) {
  return JSON.stringify(external ? [external.issuer, external.subject] : ['local', actor]);
}
export function personalScope(identity: string) {
  return createHash('sha256').update(identity).digest('hex');
}
export class AccountStore {
  private db: DatabaseSync;
  readonly erasures:AccountErasure;
  constructor(db: DatabaseSync) {
    this.db = db;
    this.erasures=new AccountErasure(db);
    db.exec(`CREATE TABLE IF NOT EXISTS member_profiles(
        member TEXT PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
        handle TEXT NOT NULL UNIQUE COLLATE NOCASE, version INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS closed_identities(scope TEXT PRIMARY KEY, closed INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS account_cleanup(identity TEXT PRIMARY KEY, actor TEXT NOT NULL);`);
  }
  profile(actor: Actor) {
    const row = this.db.prepare('SELECT handle,version FROM member_profiles WHERE member=?').get(actor.id);
    return {
      id: actor.id,
      name: actor.name,
      handle: row ? String(row.handle) : null,
      version: Number(row?.version ?? 0),
    };
  }
  isClosed(identity: string) {
    return !!this.db.prepare('SELECT 1 FROM closed_identities WHERE scope=?').get(personalScope(identity));
  }
  update(actor: Actor, name: string, handle: string, version: number) {
    if (!this.db.prepare('SELECT 1 FROM members WHERE id=?').get(actor.id))
      throw new InputError('Named account required', 403);
    if (this.profile(actor).version !== version)
      throw new InputError('Profile changed. Reload before saving.', 409);
    if (this.db.prepare('SELECT 1 FROM member_profiles WHERE handle=? AND member<>?').get(handle, actor.id))
      throw new InputError('This handle is already in use', 409);
    this.db
      .prepare(
        'INSERT INTO member_profiles VALUES(?,?,?) ON CONFLICT(member) DO UPDATE SET handle=excluded.handle,version=excluded.version',
      )
      .run(actor.id, handle, version + 1);
    this.db.prepare('UPDATE members SET name=? WHERE id=?').run(name, actor.id);
    this.db.prepare('UPDATE org_people SET name=? WHERE actor=?').run(name, actor.id);
    return this.profile({ id: actor.id, name });
  }
  export(actor: Actor) {
    return {
      profile: this.profile(actor),
      projectGrants: this.db
        .prepare('SELECT project,role FROM effective_project_roles WHERE member=? ORDER BY project')
        .all(actor.id),
      organizations: this.db
        .prepare(
          'SELECT o.id,o.name,(o.owner=p.actor) AS owner FROM organizations o JOIN org_people p ON p.org=o.id WHERE p.actor=? ORDER BY o.id',
        )
        .all(actor.id),
      ownershipTransfers: this.db.prepare(`SELECT org, CASE WHEN sender=? THEN 'outgoing' ELSE 'incoming' END direction, expires
        FROM org_transfers WHERE (sender=? OR recipient=?) AND expires>? ORDER BY expires,org LIMIT 100`)
        .all(actor.id, actor.id, actor.id, Date.now()),
      teams: this.db
        .prepare(
          'SELECT t.org,t.id,t.name FROM teams t JOIN team_people p ON p.org=t.org AND p.team=t.id WHERE p.actor=? ORDER BY t.org,t.id',
        )
        .all(actor.id),
    };
  }
  ownsOrganization(actor: string) {
    return !!this.db.prepare('SELECT 1 FROM organizations WHERE owner=?').get(actor);
  }
  close(actor: string, currentIdentity: string, deleteIdentity=false) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (this.ownsOrganization(actor))
        throw new InputError('Transfer organization ownership before closing this account', 409);
      const external = this.db.prepare('SELECT issuer,subject FROM external_identities WHERE member=?').get(actor);
      this.erasures.request(actor,external?{issuer:String(external.issuer),subject:String(external.subject)}:undefined,deleteIdentity);
      const scopes = new Set([currentIdentity, accountIdentity(actor)]);
      if (external)
        scopes.add(accountIdentity(actor, { issuer: String(external.issuer), subject: String(external.subject) }));
      for (const identity of scopes) {
        this.db
          .prepare('INSERT OR IGNORE INTO closed_identities VALUES(?,?)')
          .run(personalScope(identity), Date.now());
        this.db.prepare('INSERT OR REPLACE INTO account_cleanup VALUES(?,?)').run(identity, actor);
      }
      this.db.prepare('DELETE FROM org_people WHERE actor=?').run(actor);
      this.db.prepare('DELETE FROM project_roles WHERE member=?').run(actor);
      this.db.prepare('DELETE FROM external_identities WHERE member=?').run(actor);
      this.db.prepare('DELETE FROM members WHERE id=?').run(actor);
      this.db.exec('COMMIT');
    } catch (issue) {
      this.db.exec('ROLLBACK');
      throw issue;
    }
  }
  drain(erase: (actor: string, identity: string) => void, onlyActor?: string) {
    const rows = onlyActor
      ? this.db.prepare('SELECT identity,actor FROM account_cleanup WHERE actor=?').all(onlyActor)
      : this.db.prepare('SELECT identity,actor FROM account_cleanup').all();
    let incomplete = false;
    for (const row of rows) {
      try {
        erase(String(row.actor), String(row.identity));
        this.db.prepare('DELETE FROM account_cleanup WHERE identity=?').run(row.identity);
        if(!this.db.prepare('SELECT 1 FROM account_cleanup WHERE actor=?').get(row.actor))this.erasures.localComplete(String(row.actor));
      } catch {
        incomplete = true;
      }
    }
    if (incomplete) throw new Error('Private account cleanup incomplete');
  }
}
