import { requirementKey } from './test-intents.ts';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { OrganizationChannels } from './org-channels.ts';
import { InputError, sourcePath } from './git.ts';
import type { OrganizationIntentPolicy, TestIntent } from '../../../packages/shared/src/intent-policy.ts';
import type { ProjectRole } from '../../../packages/shared/src/index.ts';

type Actor = { id: string; name: string };
export class Organizations {
  private db: DatabaseSync;
  readonly channels: OrganizationChannels;
  constructor(db: DatabaseSync) {
    this.db = db;
    db.exec(`
      CREATE TABLE IF NOT EXISTS organizations(id TEXT PRIMARY KEY, name TEXT NOT NULL, owner TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS org_people(org TEXT REFERENCES organizations, actor TEXT, name TEXT NOT NULL,
        PRIMARY KEY(org,actor));
      CREATE TABLE IF NOT EXISTS org_transfers(
        org TEXT PRIMARY KEY, id TEXT UNIQUE NOT NULL, sender TEXT NOT NULL, recipient TEXT NOT NULL, expires INTEGER NOT NULL,
        FOREIGN KEY(org,sender) REFERENCES org_people ON DELETE CASCADE,
        FOREIGN KEY(org,recipient) REFERENCES org_people ON DELETE CASCADE);
      CREATE TABLE IF NOT EXISTS org_admins(org TEXT, actor TEXT, PRIMARY KEY(org,actor),
        FOREIGN KEY(org,actor) REFERENCES org_people ON DELETE CASCADE);
      CREATE TABLE IF NOT EXISTS org_review_policy(
        org TEXT PRIMARY KEY REFERENCES organizations ON DELETE CASCADE,
        version INTEGER NOT NULL, peer INTEGER NOT NULL CHECK(peer IN (0,1))
      );
      CREATE TABLE IF NOT EXISTS org_review_policy_history(
        org TEXT NOT NULL REFERENCES organizations ON DELETE CASCADE,
        version INTEGER NOT NULL, peer INTEGER NOT NULL CHECK(peer IN (0,1)), actor TEXT NOT NULL, at INTEGER NOT NULL,
        PRIMARY KEY(org,version)
      );
      CREATE TABLE IF NOT EXISTS org_intent_versions(
        org TEXT NOT NULL REFERENCES organizations ON DELETE CASCADE,
        version INTEGER NOT NULL, paths TEXT NOT NULL, actor TEXT NOT NULL, at INTEGER NOT NULL,
        PRIMARY KEY(org,version)
      );
      CREATE TABLE IF NOT EXISTS teams(org TEXT REFERENCES organizations, id TEXT, name TEXT NOT NULL,
        PRIMARY KEY(org,id), UNIQUE(org,name COLLATE NOCASE));
      CREATE TABLE IF NOT EXISTS team_people(org TEXT, team TEXT, actor TEXT,
        PRIMARY KEY(org,team,actor), FOREIGN KEY(org,team) REFERENCES teams ON DELETE CASCADE,
        FOREIGN KEY(org,actor) REFERENCES org_people ON DELETE CASCADE);
      CREATE TABLE IF NOT EXISTS owned_projects(org TEXT REFERENCES organizations,id TEXT UNIQUE,name TEXT NOT NULL,PRIMARY KEY(org,id));
      CREATE TABLE IF NOT EXISTS team_grants(org TEXT,team TEXT,project TEXT,role TEXT CHECK(role IN ('reader','contributor','maintainer')),
        PRIMARY KEY(org,team,project), FOREIGN KEY(org,team) REFERENCES teams ON DELETE CASCADE,
        FOREIGN KEY(org,project) REFERENCES owned_projects ON DELETE CASCADE);
      CREATE TABLE IF NOT EXISTS org_invites(id TEXT PRIMARY KEY, org TEXT REFERENCES organizations, digest TEXT UNIQUE, expires INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS org_actor ON org_people(actor,org);
      CREATE VIEW IF NOT EXISTS effective_project_roles AS
        SELECT project,member,CASE MAX(power) WHEN 3 THEN 'maintainer' WHEN 2 THEN 'contributor' ELSE 'reader' END role FROM (
          SELECT project,member,CASE role WHEN 'maintainer' THEN 3 WHEN 'contributor' THEN 2 ELSE 1 END power FROM project_roles
          WHERE project NOT IN (SELECT id FROM owned_projects)
          UNION ALL SELECT g.project,p.actor,CASE g.role WHEN 'maintainer' THEN 3 WHEN 'contributor' THEN 2 ELSE 1 END
          FROM team_grants g JOIN team_people p ON p.org=g.org AND p.team=g.team
        ) GROUP BY project,member;
    `);
    if (!db.prepare('PRAGMA table_info(org_intent_versions)').all().some(column => column.name === 'tests'))
      db.exec("ALTER TABLE org_intent_versions ADD COLUMN tests TEXT NOT NULL DEFAULT '[]'");
    this.channels = new OrganizationChannels(db);
    db.exec('CREATE INDEX IF NOT EXISTS channel_posts_author_export ON channel_posts(author,id)');
  }
  private one(sql: string, ...args: string[]) {
    return this.db.prepare(sql).get(...args);
  }
  private transaction<T>(work: () => T) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.db.exec('COMMIT');
      return result;
    } catch (issue) {
      this.db.exec('ROLLBACK');
      throw issue;
    }
  }
  list(actor: string) {
    return this.db
      .prepare('SELECT o.* FROM organizations o JOIN org_people p ON p.org=o.id WHERE p.actor=? ORDER BY o.name,o.id')
      .all(actor);
  }
  create(name: string, actor: Actor) {
    if (Number(this.one('SELECT count(*) n FROM organizations WHERE owner=?', actor.id)?.n) >= 20)
      throw new InputError('Organization limit reached', 429);
    return this.transaction(() => {
      const id = randomUUID();
      this.db.prepare('INSERT INTO organizations VALUES(?,?,?)').run(id, name, actor.id);
      this.db.prepare('INSERT INTO org_people VALUES(?,?,?)').run(id, actor.id, actor.name);
      return { id, name, owner: actor.id };
    });
  }
  isOwner(org: string, actor: string) {
    return Boolean(this.one('SELECT 1 FROM organizations WHERE id=? AND owner=?', org, actor));
  }
  owner(org: string, actor: string) {
    if (!this.isOwner(org, actor)) throw new InputError('Organization owner access required', 403);
  }
  isAdmin(org: string, actor: string) {
    return this.hasSeat(org, actor) && Boolean(this.one('SELECT 1 FROM org_admins WHERE org=? AND actor=?', org, actor));
  }
  manage(org: string, actor: string) {
    if (!this.isOwner(org, actor) && !this.isAdmin(org, actor))
      throw new InputError('Organization administrator access required', 403);
  }
  requireMember(org: string, actor: string) {
    if (!this.one('SELECT 1 FROM org_people WHERE org=? AND actor=?', org, actor))
      throw new InputError('Organization not found', 404);
    if (!this.hasSeat(org, actor)) throw new InputError('An active organization seat is required', 403);
  }
  reviewPolicy(org: string) {
    const row = this.one('SELECT version,peer FROM org_review_policy WHERE org=?', org);
    return { version: Number(row?.version ?? 0), requirePeerReview: Boolean(row?.peer) };
  }
  setReviewPolicy(org: string, actor: string, expected: number, requirePeerReview: boolean) {
    this.requireMember(org, actor);
    this.owner(org, actor);
    return this.transaction(() => {
      const current = this.reviewPolicy(org);
      if (current.version !== expected) throw new InputError('The organization review policy changed. Refresh first.', 409);
      if (current.requirePeerReview === requirePeerReview) return current;
      const version = current.version + 1;
      this.db.prepare(`INSERT INTO org_review_policy VALUES (?,?,?)
        ON CONFLICT(org) DO UPDATE SET version=excluded.version,peer=excluded.peer`)
        .run(org, version, Number(requirePeerReview));
      this.db.prepare('INSERT INTO org_review_policy_history VALUES (?,?,?,?,?)')
        .run(org, version, Number(requirePeerReview), actor, Date.now());
      this.db.prepare('DELETE FROM org_review_policy_history WHERE org=? AND version<=?').run(org, version - 100);
      return { version, requirePeerReview };
    });
  }
  reviewPolicyHistory(org: string, actor: string) {
    this.requireMember(org, actor);
    this.manage(org, actor);
    return this.db.prepare('SELECT version,peer,actor,at FROM org_review_policy_history WHERE org=? ORDER BY version DESC')
      .all(org).map(row => ({ version: Number(row.version), requirePeerReview: Boolean(row.peer), actor: String(row.actor), at: Number(row.at) }));
  }
  intentPolicy(org: string): OrganizationIntentPolicy {
    const row = this.one('SELECT version,paths,tests FROM org_intent_versions WHERE org=? ORDER BY version DESC LIMIT 1', org);
    if (!row) return { version: 0, paths: [] };
    const tests = JSON.parse(String(row.tests)) as TestIntent[];
    return { version: Number(row.version), paths: JSON.parse(String(row.paths)) as string[], ...(tests.length && { tests }) };
  }
  intentHistory(org: string, actor: string) {
    this.requireMember(org, actor);
    this.manage(org, actor);
    return this.db.prepare('SELECT version,actor,at,paths,tests FROM org_intent_versions WHERE org=? ORDER BY version DESC')
      .all(org).map(row => ({ version: Number(row.version), actor: String(row.actor), at: Number(row.at),
        paths: JSON.parse(String(row.paths)) as string[], tests: JSON.parse(String(row.tests)) as TestIntent[] }));
  }
  setIntentPolicy(org: string, actor: string, expected: number, input: string[], inputTests?: TestIntent[]) {
    this.requireMember(org, actor);
    this.owner(org, actor);
    const paths = input.map(sourcePath).sort();
    if (new Set(paths.map(path => path.toLowerCase())).size !== paths.length)
      throw new InputError('Enter each policy path once', 422);
    return this.transaction(() => {
      const current = this.intentPolicy(org);
      if (current.version !== expected) throw new InputError('The organization Intent Contracts changed. Refresh first.', 409);
      const serialized = JSON.stringify(paths);
      const tests = inputTests ?? current.tests ?? [];
      if (new Set(tests.map(test => requirementKey(test))).size !== tests.length)
        throw new InputError('Enter each test requirement once', 422);
      const serializedTests = JSON.stringify(tests);
      if (serialized === JSON.stringify(current.paths) && serializedTests === JSON.stringify(current.tests ?? [])) return current;
      const version = current.version + 1;
      this.db.prepare('INSERT INTO org_intent_versions(org,version,paths,actor,at,tests) VALUES (?,?,?,?,?,?)')
        .run(org, version, serialized, actor, Date.now(), serializedTests);
      this.db.prepare('DELETE FROM org_intent_versions WHERE org=? AND version<=?').run(org, version - 100);
      return { version, paths, ...(tests.length && { tests }) };
    });
  }
  delegate(org: string, actor: string, enabled: boolean) {
    if (this.isOwner(org, actor)) throw new InputError('The owner already manages this organization', 409);
    if (!this.one('SELECT 1 FROM org_people WHERE org=? AND actor=?', org, actor))
      throw new InputError('Organization member not found', 404);
    if (enabled) this.db.prepare('INSERT OR IGNORE INTO org_admins VALUES(?,?)').run(org, actor);
    else this.db.prepare('DELETE FROM org_admins WHERE org=? AND actor=?').run(org, actor);
  }
  offerOwnership(org: string, sender: string, recipient: string) {
    this.owner(org, sender);
    if (sender === recipient) throw new InputError('Choose another member', 400);
    if (!this.one('SELECT 1 FROM org_people WHERE org=? AND actor=?', org, recipient))
      throw new InputError('Organization member not found', 404);
    const id = randomUUID(), expires = Date.now() + 86_400_000;
    this.db.prepare('INSERT OR REPLACE INTO org_transfers VALUES(?,?,?,?,?)').run(org,id,sender,recipient,expires);
    return { id, recipient, expires };
  }
  acceptOwnership(org: string, id: string, recipient: string) {
    return this.transaction(() => {
      const row = this.db.prepare('SELECT sender FROM org_transfers WHERE org=? AND id=? AND recipient=? AND expires>?')
        .get(org,id,recipient,Date.now());
      if (!row) throw new InputError('Ownership offer unavailable', 404);
      if (Number(this.one('SELECT COUNT(*) n FROM organizations WHERE owner=?',recipient)?.n) >= 20)
        throw new InputError('Organization ownership limit reached', 429);
      const updated = this.db.prepare('UPDATE organizations SET owner=? WHERE id=? AND owner=?').run(recipient,org,row.sender);
      if (!updated.changes) throw new InputError('The organization owner changed',409);
      this.db.prepare('DELETE FROM org_admins WHERE org=? AND actor IN (?,?)').run(org,row.sender,recipient);
      this.db.prepare('DELETE FROM org_transfers WHERE org=?').run(org);
      return { owner: recipient };
    });
  }
  cancelOwnership(org: string, id: string, actor: string) {
    const removed = this.db.prepare('DELETE FROM org_transfers WHERE org=? AND id=? AND (sender=? OR recipient=?)')
      .run(org,id,actor,actor);
    if (!removed.changes) throw new InputError('Ownership offer unavailable',404);
    return { cancelled:true };
  }
  detail(org: string, actor: string) {
    this.requireMember(org, actor);
    const managed = this.isOwner(org, actor) || this.isAdmin(org, actor);
    return {
      manages: managed,
      transfer: this.db.prepare('SELECT id,sender,recipient,expires FROM org_transfers WHERE org=? AND (sender=? OR recipient=?) AND expires>?')
        .get(org,actor,actor,Date.now()) ?? null,
      people: this.db
        .prepare(
          'SELECT p.actor,p.name,EXISTS(SELECT 1 FROM org_admins a WHERE a.org=p.org AND a.actor=p.actor) AS administrator FROM org_people p WHERE p.org=? ORDER BY p.name,p.actor',
        )
        .all(org),
      teams: this.db.prepare('SELECT id,name FROM teams WHERE org=? ORDER BY name,id').all(org),
      assignments: this.db.prepare('SELECT team,actor FROM team_people WHERE org=?').all(org),
      projects: this.db
        .prepare(
          'SELECT id,name FROM owned_projects WHERE org=? AND (? OR id IN (SELECT project FROM effective_project_roles WHERE member=?))',
        )
        .all(org, Number(managed), actor),
      grants: managed ? this.db.prepare('SELECT team,project,role FROM team_grants WHERE org=?').all(org) : [],
      invitations: managed
        ? this.db
            .prepare('SELECT id,expires FROM org_invites WHERE org=? AND expires>? ORDER BY expires')
            .all(org, Date.now())
        : [],
    };
  }
  invite(org: string) {
    this.db.prepare('DELETE FROM org_invites WHERE expires<=?').run(Date.now());
    if (Number(this.one('SELECT count(*) n FROM org_invites WHERE org=?', org)?.n) >= 25)
      throw new InputError('Invitation limit reached', 429);
    const id = randomUUID(),
      code = randomBytes(32).toString('base64url'),
      expires = Date.now() + 86_400_000;
    this.db
      .prepare('INSERT INTO org_invites VALUES(?,?,?,?)')
      .run(id, org, createHash('sha256').update(code).digest('hex'), expires);
    return { id, code, expires };
  }
  revoke(org: string, id: string) {
    if (!this.db.prepare('DELETE FROM org_invites WHERE org=? AND id=?').run(org, id).changes)
      throw new InputError('Invitation not found', 404);
  }
  private seatLimit?: (org: string) => number | undefined;
  configureSeatLimit(limit: (org: string) => number | undefined) { this.seatLimit = limit; }
  seatsUsed(org: string) { return Number(this.one('SELECT count(*) n FROM org_people WHERE org=?', org)?.n ?? 0); }

  exportAuthoredPosts(actor:string,after:number,limit:number){
    const rows=this.db.prepare(`SELECT p.id,p.org,p.channel,p.parent,p.at,p.title,p.text FROM channel_posts p JOIN channel_posts root ON root.id=coalesce(p.parent,p.id)
      WHERE p.author=? AND p.id>? AND root.updated>? ORDER BY p.id LIMIT ?`).all(actor,after,Date.now()-90*86400000,limit+1);
    const items=rows.slice(0,limit).filter(row=>!!this.one('SELECT 1 FROM org_people WHERE org=? AND actor=?',String(row.org),actor)&&this.hasSeat(String(row.org),actor)&&(row.channel==='general'||this.isTeamMember(String(row.org),String(row.channel),actor)));
    return {items,next:rows.length>limit?String(rows[limit-1].id):null,retentionDays:90,consistency:'live-keyset',pagination:'Scanned own records; a page can be empty with a continuation when access was revoked'};
  }

  hasSeat(org: string, actor: string) {
    const limit = this.seatLimit?.(org);
    if (limit === undefined) return true;
    const membership = this.one(`SELECT p.rowid position,o.owner FROM org_people p JOIN organizations o ON o.id=p.org
      WHERE p.org=? AND p.actor=?`, org, actor);
    if (!membership) return false;
    if (membership.owner === actor) return true;
    const rank = this.db.prepare('SELECT count(*) n FROM org_people WHERE org=? AND rowid<=? AND actor<>?')
      .get(org, membership.position, membership.owner)?.n;
    return Number(rank) < limit;
  }

  hasProjectSeat(project: string, actor: string) {
    if (!this.seatLimit) return true;
    const org = this.projectOrganization(project);
    return !org || this.hasSeat(org, actor);
  }

  join(code: string, resolveActor: () => Actor) {
    return this.transaction(() => {
      const row = this.db
        .prepare('DELETE FROM org_invites WHERE digest=? AND expires>? RETURNING org')
        .get(createHash('sha256').update(code).digest('hex'), Date.now());
      if (!row) throw new InputError('Invitation expired, revoked or already used', 404);
      const org = String(row.org);
      const actor = resolveActor();
      const limit = this.seatLimit?.(org);
      if (limit !== undefined && !this.one('SELECT 1 FROM org_people WHERE org=? AND actor=?', org, actor.id) &&
          this.seatsUsed(org) >= limit) throw new InputError('Organization seat limit reached', 409);
      this.db.prepare('INSERT OR IGNORE INTO org_people VALUES(?,?,?)').run(row.org, actor.id, actor.name);
      return { org: row.org };
    });
  }
  remove(org: string, member: string) {
    if (this.one('SELECT 1 FROM organizations WHERE id=? AND owner=?', org, member))
      throw new InputError('The organization owner cannot be removed', 409);
    if (!this.db.prepare('DELETE FROM org_people WHERE org=? AND actor=?').run(org, member).changes)
      throw new InputError('Member not found', 404);
  }
  team(org: string, name: string) {
    if (Number(this.one('SELECT count(*) n FROM teams WHERE org=?', org)?.n) >= 100)
      throw new InputError('Organization team limit reached', 429);
    if (this.one('SELECT 1 FROM teams WHERE org=? AND name=? COLLATE NOCASE', org, name))
      throw new InputError('Team name already used', 409);
    const id = randomUUID();
    this.db.prepare('INSERT INTO teams VALUES(?,?,?)').run(org, id, name);
    return { id, name };
  }
  isTeamMember(org: string, team: string, actor: string) {
    return this.hasSeat(org, actor) && !!this.one('SELECT 1 FROM team_people WHERE org=? AND team=? AND actor=?',org,team,actor);
  }
  teamTaskAccess(project:string,team:string,actor:string) {
    const org=this.projectOrganization(project);
    return !!org&&this.isTeamMember(org,team,actor)&&['maintainer','contributor'].includes(String(this.one('SELECT role FROM team_grants WHERE org=? AND team=? AND project=?',org,team,project)?.role));
  }
  taskTeams(project:string,actor:string) {
    const org=this.projectOrganization(project);if(!org||!this.hasSeat(org,actor))return [];
    return this.db.prepare(`SELECT t.id,t.name FROM teams t JOIN team_people p ON p.org=t.org AND p.team=t.id
      JOIN team_grants g ON g.org=t.org AND g.team=t.id WHERE t.org=? AND p.actor=? AND g.project=? AND g.role IN ('contributor','maintainer') ORDER BY t.name,t.id`)
      .all(org,actor,project).map(row=>({id:String(row.id),name:String(row.name)}));
  }
  teamProjects(org: string, team: string) {
    return this.db
      .prepare('SELECT project FROM team_grants WHERE org=? AND team=?')
      .all(org, team)
      .map((row) => String(row.project));
  }
  assign(org: string, team: string, actor: string, enabled: boolean) {
    if (
      !this.one('SELECT 1 FROM teams WHERE org=? AND id=?', org, team) ||
      !this.one('SELECT 1 FROM org_people WHERE org=? AND actor=?', org, actor)
    )
      throw new InputError('Team or organization member not found', 404);
    if (enabled) this.db.prepare('INSERT OR IGNORE INTO team_people VALUES(?,?,?)').run(org, team, actor);
    else this.db.prepare('DELETE FROM team_people WHERE org=? AND team=? AND actor=?').run(org, team, actor);
  }
  reconcileProjects(projects: ReadonlySet<string>) {
    // At startup the exclusive workspace lock guarantees no import can be in flight.
    for (const row of this.db.prepare('SELECT id FROM owned_projects').all()) {
      if (!projects.has(String(row.id))) this.release(String(row.id));
    }
  }
  reserve(org: string, name: string) {
    const id = randomUUID();
    this.db.prepare('INSERT INTO owned_projects VALUES(?,?,?)').run(org, id, name);
    return id;
  }
  release(id: string) {
    this.db.prepare('DELETE FROM owned_projects WHERE id=?').run(id);
  }
  projectOrganization(project: string) {
    return this.one('SELECT org FROM owned_projects WHERE id=?', project)?.org as string | undefined;
  }
  projectIds(org: string) {
    return this.db.prepare('SELECT id FROM owned_projects WHERE org=?').all(org).map(row => String(row.id));
  }
  ownsProject(project: string) {
    return Boolean(this.one('SELECT 1 FROM owned_projects WHERE id=?', project));
  }
  grant(org: string, team: string, project: string, role: ProjectRole | null) {
    if (
      !this.one('SELECT 1 FROM teams WHERE org=? AND id=?', org, team) ||
      !this.one('SELECT 1 FROM owned_projects WHERE org=? AND id=?', org, project)
    )
      throw new InputError('Team or project not found', 404);
    if (role)
      this.db
        .prepare(
          'INSERT INTO team_grants VALUES(?,?,?,?) ON CONFLICT(org,team,project) DO UPDATE SET role=excluded.role',
        )
        .run(org, team, project, role);
    else this.db.prepare('DELETE FROM team_grants WHERE org=? AND team=? AND project=?').run(org, team, project);
  }
}
