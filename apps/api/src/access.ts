import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { AcceptedInvitation, ProjectInvitation, ProjectRole, WorkspaceAccess, WorkspaceMember } from '../../../packages/shared/src/index.ts';
import { InputError } from './git.ts';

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
      CREATE TABLE IF NOT EXISTS invites(
        id TEXT PRIMARY KEY, project TEXT NOT NULL, name TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('reader','contributor','maintainer')),
        hash TEXT NOT NULL UNIQUE, expires INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS invites_project ON invites(project, expires);

    `);
  }

  close() { this.db.close(); }

  hasMembers() { return Boolean(this.db.prepare('SELECT 1 FROM members LIMIT 1').get()); }

  authenticate(authorization?: string): MemberRow | undefined {
    const token = authorization?.match(/^Bearer (ds_[A-Za-z0-9_-]{43})$/)?.[1];
    if (!token) return;
    return this.db.prepare('SELECT id,name FROM members WHERE token_hash=?').get(tokenHash(token)) as unknown as MemberRow | undefined;
  }

  session(member: MemberRow): WorkspaceAccess {
    const rows = this.db.prepare('SELECT project,role FROM project_roles WHERE member=?').all(member.id);
    return { actor: member, admin: false, membershipEnabled: true,
      roles: Object.fromEntries(rows.map(row => [String(row.project), row.role as ProjectRole])) };
  }

  canReadProject(member: string, project: string) {
    return Boolean(this.db.prepare('SELECT 1 FROM project_roles WHERE member=? AND project=?').get(member, project));
  }

  list(project: string): WorkspaceMember[] {
    return this.db.prepare(`SELECT members.id,members.name,project_roles.role FROM members
      LEFT JOIN project_roles ON project_roles.member=members.id AND project_roles.project=?
      ORDER BY members.name,members.id LIMIT 100`).all(project) as unknown as WorkspaceMember[];
  }

  projectPeople(project: string): { id: string; name: string }[] {
    return this.db.prepare(`SELECT members.id,members.name FROM members JOIN project_roles
      ON project_roles.member=members.id WHERE project_roles.project=? ORDER BY members.name,members.id LIMIT 100`)
      .all(project) as unknown as { id: string; name: string }[];
  }

  private transaction<T>(change: () => T) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = change();
      this.db.exec('COMMIT');
      return result;
    } catch (issue) { this.db.exec('ROLLBACK'); throw issue; }
  }

  private addMember(project: string, name: string, role: ProjectRole) {
    const count = this.db.prepare('SELECT count(*) AS count FROM members').get();
    if (Number(count?.count) >= 100) throw new InputError('Workspace member limit reached', 409);
    const id = randomUUID();
    const token = prefix + randomBytes(32).toString('base64url');
    this.db.prepare('INSERT INTO members VALUES (?,?,?)').run(id, name, tokenHash(token));
    this.db.prepare('INSERT INTO project_roles VALUES (?,?,?)').run(project, id, role);
    return { member: { id, name, role }, token };
  }

  create(project: string, name: string, role: ProjectRole) {
    return this.transaction(() => this.addMember(project, name, role));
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

  acceptInvite(code: string, existing?: MemberRow): AcceptedInvitation {
    return this.transaction(() => {
      const row = this.db.prepare('SELECT id,project,name,role,expires FROM invites WHERE hash=? AND expires>?')
        .get(tokenHash(code), this.now()) as unknown as InviteRow | undefined;
      if (!row) throw new InputError('Invitation is invalid, expired or already used', 404);
      if (existing) {
        const current = this.session(existing).roles[row.project];
        if (!current || rolePower[current] < rolePower[row.role]) this.setRole(row.project, existing.id, row.role);
      }
      const result = existing ? { project: row.project } : { project: row.project, token: this.addMember(row.project, row.name, row.role).token };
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
    const result = this.db.prepare('UPDATE members SET token_hash=? WHERE id=?').run(tokenHash(token), id);
    if (!result.changes) throw new InputError('Workspace member not found', 404);
    return { token };
  }
}
