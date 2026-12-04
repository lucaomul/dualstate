import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { AcceptedInvitation, ProjectInvitation, ProjectRole, WorkspaceAccess, WorkspaceMember } from '../../../packages/shared/src/index.ts';
import { AccountStore, accountIdentity } from './account-store.ts';
import { Organizations } from './organizations.ts';
import { InputError } from './git.ts';
import type { ExternalIdentity } from './supabase-auth.ts';

type ExternalAccount = Pick<ExternalIdentity, 'issuer' | 'subject'>;

interface MemberRow { id: string; name: string }
interface InviteRow { id: string; project: string; name: string; role: ProjectRole; expires: number }
const prefix = 'ds_';
const invitationDuration = 24 * 60 * 60 * 1_000;
const exposeInvite = (row: InviteRow): ProjectInvitation => ({
  id: row.id, name: row.name, role: row.role, expiresAt: new Date(row.expires).toISOString(),
});
export const adminActor = { id: 'workspace-admin', name: 'Workspace administrator' };
const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');
export const rolePower: Record<ProjectRole, number> = { reader: 1, contributor: 2, maintainer: 3 };

export class WorkspaceMembers {
  readonly organizations: Organizations;
  readonly accounts: AccountStore;
  private db: DatabaseSync;
  private now: () => number;
  constructor(database: string, now = Date.now) {
    this.now = now;
    this.db = new DatabaseSync(database);
    this.db.exec(`
      PRAGMA journal_mode=WAL;
      PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS members(id TEXT PRIMARY KEY, name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE);
      CREATE TABLE IF NOT EXISTS project_roles(
        project TEXT NOT NULL, member TEXT NOT NULL REFERENCES members(id),
        role TEXT NOT NULL CHECK(role IN ('reader','contributor','maintainer')),
        PRIMARY KEY(project, member)
      );
      CREATE INDEX IF NOT EXISTS project_roles_member ON project_roles(member);
      CREATE TABLE IF NOT EXISTS external_identities(
        issuer TEXT NOT NULL, subject TEXT NOT NULL,
        member TEXT NOT NULL UNIQUE REFERENCES members(id),
        PRIMARY KEY(issuer, subject)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS invites(
        id TEXT PRIMARY KEY, project TEXT NOT NULL, name TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('reader','contributor','maintainer')),
        hash TEXT NOT NULL UNIQUE, expires INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS invites_project ON invites(project, expires);

    `);
    this.organizations = new Organizations(this.db);
    this.accounts = new AccountStore(this.db);
  }

  close() { this.db.close(); }

  hasMembers() { return Boolean(this.db.prepare('SELECT 1 FROM members UNION ALL SELECT 1 FROM organizations UNION ALL SELECT 1 FROM closed_identities LIMIT 1').get()); }

  sessionEpoch(member: string) {
    const row=this.db.prepare('SELECT token_hash FROM members WHERE id=?').get(member);
    return row && tokenHash('pip-grant:' + String(row.token_hash));
  }
  authenticate(authorization?: string): MemberRow | undefined {
    const token = authorization?.match(/^Bearer (ds_[A-Za-z0-9_-]{43})$/)?.[1];
    if (!token) return;
    return this.db.prepare('SELECT id,name FROM members WHERE token_hash=?').get(tokenHash(token)) as unknown as MemberRow | undefined;
  }

  findExternal(account: ExternalAccount): MemberRow | undefined {
    return this.db.prepare(`SELECT members.id,members.name FROM external_identities
      JOIN members ON members.id=external_identities.member WHERE issuer=? AND subject=?`)
      .get(account.issuer, account.subject) as unknown as MemberRow | undefined;
  }

  organizationAccount(account: ExternalAccount, name: string): MemberRow {
    const existing = this.findExternal(account);
    if (existing) return existing;
    const provision = () => {
      if (Number(this.db.prepare('SELECT count(*) n FROM members').get()?.n) >= 100) throw new InputError('Workspace member limit reached',409);
      const id = randomUUID();
      this.db.prepare('INSERT INTO members VALUES(?,?,?)').run(id,name,'external:' + id);
      this.addIdentity(id,account);
      return {id,name};
    };
    return this.db.isTransaction ? provision() : this.transaction(provision);
  }

  updateProfile(actor: MemberRow, account: ExternalAccount | undefined, name: string, handle: string, version: number) {
    return this.transaction(() => {
      const member = account ? this.organizationAccount(account, name) : actor;
      return this.accounts.update(member, name, handle, version);
    });
  }

  linkExternal(id: string, account: ExternalAccount) {
    return this.transaction(() => {
      const member = this.db.prepare('SELECT id,name FROM members WHERE id=?').get(id) as unknown as MemberRow | undefined;
      if (!member) throw new InputError('Workspace member not found', 404);
      this.addIdentity(id, account);
      return member;
    });
  }

  unlinkExternal(id: string, issuer: string) {
    const change = this.db.prepare('DELETE FROM external_identities WHERE member=? AND issuer=?').run(id, issuer);
    if (!change.changes) throw new InputError('Linked identity not found', 404);
    return { revoked: true };
  }

  private addIdentity(id: string, account: ExternalAccount) {
    if (this.accounts.isClosed(accountIdentity(id,account))) throw new InputError('Workspace account closed',403);
    const existing = this.db.prepare('SELECT issuer,subject,member FROM external_identities WHERE member=? OR (issuer=? AND subject=?)')
      .all(id, account.issuer, account.subject);
    if (existing.length === 1 && existing[0].issuer === account.issuer && existing[0].subject === account.subject &&
        existing[0].member === id) return;
    if (existing.length) throw new InputError('That member or Supabase identity is already linked', 409);
    this.db.prepare('INSERT INTO external_identities VALUES (?,?,?)').run(account.issuer, account.subject, id);
  }

  session(member: MemberRow): WorkspaceAccess {
    const rows = this.db.prepare('SELECT project,role FROM effective_project_roles WHERE member=?').all(member.id);
    return { actor: member, admin: false, membershipEnabled: true,
      roles: Object.fromEntries(rows
        .filter(row => this.organizations.hasProjectSeat(String(row.project), member.id))
        .map(row => [String(row.project), row.role as ProjectRole])) };
  }

  canReadProject(member: string, project: string) {
    return this.organizations.hasProjectSeat(project, member) && Boolean(this.db.prepare('SELECT 1 FROM effective_project_roles WHERE member=? AND project=?').get(member, project));
  }

  list(project: string): WorkspaceMember[] {
    return this.db.prepare(`SELECT members.id,members.name,project_roles.role FROM members
      LEFT JOIN project_roles ON project_roles.member=members.id AND project_roles.project=?
      ORDER BY members.name,members.id LIMIT 100`).all(project) as unknown as WorkspaceMember[];
  }

  canContributeProject(member: string, project: string) {
    return this.organizations.hasProjectSeat(project, member) && Boolean(this.db.prepare(`SELECT 1 FROM effective_project_roles r JOIN members m ON m.id=r.member
      WHERE r.member=? AND r.project=? AND r.role IN ('contributor','maintainer')`).get(member, project));
  }

  projectMaintainers(project: string): Set<string> {
    const rows = this.db.prepare(`SELECT r.member FROM effective_project_roles r
      JOIN members m ON m.id=r.member WHERE r.project=? AND r.role='maintainer'`).all(project);
    return new Set(rows.map(row => String(row.member)).filter(member => this.organizations.hasProjectSeat(project, member)));
  }

  projectPeople(project: string, contributorsOnly = false): { id: string; name: string; handle:string|null }[] {
    const scope = contributorsOnly ? " AND r.role IN ('contributor','maintainer')" : '';
    const rows = this.db.prepare(`SELECT members.id,members.name,p.handle FROM members JOIN effective_project_roles r
      ON r.member=members.id LEFT JOIN member_profiles p ON p.member=members.id
      WHERE r.project=?${scope} ORDER BY members.name,members.id LIMIT 100`)
      .all(project) as unknown as { id: string; name: string; handle:string|null }[];
    return rows.filter(member => this.organizations.hasProjectSeat(project, member.id));
  }

  private transaction<T>(change: () => T) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = change();
      this.db.exec('COMMIT');
      return result;
    } catch (issue) { this.db.exec('ROLLBACK'); throw issue; }
  }

  private addMember(project: string, name: string, role: ProjectRole, account?: ExternalAccount) {
    const count = this.db.prepare('SELECT count(*) AS count FROM members').get();
    if (Number(count?.count) >= 100) throw new InputError('Workspace member limit reached', 409);
    const id = randomUUID();
    const token = account ? undefined : prefix + randomBytes(32).toString('base64url');
    this.db.prepare('INSERT INTO members VALUES (?,?,?)').run(id, name, token ? tokenHash(token) : 'external:' + id);
    if (account) this.addIdentity(id, account);
    this.db.prepare('INSERT INTO project_roles VALUES (?,?,?)').run(project, id, role);
    return { member: { id, name, role }, token };
  }

  create(project: string, name: string, role: ProjectRole, account?: ExternalAccount) {
    return this.transaction(() => this.addMember(project, name, role, account));
  }

  invites(project: string) {
    const rows = this.db.prepare('SELECT id,project,name,role,expires FROM invites WHERE project=? AND expires>? ORDER BY expires DESC')
      .all(project, this.now()) as unknown as InviteRow[];
    return rows.map(exposeInvite);
  }

  invite(project: string, name: string, role: ProjectRole) {
    return this.transaction(() => {
      const now = this.now();
      this.db.prepare('DELETE FROM invites WHERE expires<=?').run(now);
      const count = this.db.prepare('SELECT count(*) AS count FROM invites WHERE project=?').get(project);
      if (Number(count?.count) >= 25) throw new InputError('Project invitation limit reached', 429);
      const row = { id: randomUUID(), project, name, role, expires: now + invitationDuration };
      const code = 'dsi_' + randomBytes(32).toString('base64url');
      this.db.prepare('INSERT INTO invites VALUES (?,?,?,?,?,?)').run(row.id, project, name, role, tokenHash(code), row.expires);
      return { invitation: exposeInvite(row), code };
    });
  }

  revokeInvite(project: string, invite: string) {
    const updated = this.db.prepare('DELETE FROM invites WHERE project=? AND id=?').run(project, invite);
    if (!updated.changes) throw new InputError('Invitation not found', 404);
    return { revoked: true };
  }

  acceptInvite(code: string, identity?: { existing?: MemberRow; external?: ExternalAccount }): AcceptedInvitation {
    return this.transaction(() => {
      const existing = identity?.external ? this.findExternal(identity.external) : identity?.existing;
      const row = this.db.prepare('SELECT id,project,name,role,expires FROM invites WHERE hash=? AND expires>?')
        .get(tokenHash(code), this.now()) as unknown as InviteRow | undefined;
      if (!row) throw new InputError('Invitation is invalid, expired or already used', 404);
      if (existing) {
        const current = this.session(existing).roles[row.project];
        if (!current || rolePower[current] < rolePower[row.role]) this.setRole(row.project, existing.id, row.role);
      }
      const result = existing ? { project: row.project } : { project: row.project, token: this.addMember(row.project, row.name, row.role, identity?.external).token };
      this.db.prepare('DELETE FROM invites WHERE id=?').run(row.id);
      return result;
    });
  }

  setRole(project: string, id: string, role: ProjectRole | null) {
    const member = this.db.prepare('SELECT id,name FROM members WHERE id=?').get(id) as unknown as MemberRow | undefined;
    if (!member) throw new InputError('Workspace member not found', 404);
    if (role === null) this.db.prepare('DELETE FROM project_roles WHERE project=? AND member=?').run(project, id);
    else this.db.prepare(`INSERT INTO project_roles VALUES (?,?,?) ON CONFLICT(project,member)
      DO UPDATE SET role=excluded.role`).run(project, id, role);
    return { ...member, role };
  }

  rotate(id: string) {
    const token = prefix + randomBytes(32).toString('base64url');
    const result = this.db.prepare("UPDATE members SET token_hash=? WHERE id=? AND token_hash NOT LIKE 'external:%'").run(tokenHash(token), id);
    if (!result.changes) throw new InputError('Workspace member not found', 404);
    return { token };
  }
}
