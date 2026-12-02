import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { ProjectRole, WorkspaceAccess, WorkspaceMember } from '../../../packages/shared/src/index.ts';
import { InputError } from './git.ts';

interface MemberRow { id: string; name: string }
const prefix = 'ds_';
export const adminActor = { id: 'workspace-admin', name: 'Workspace administrator' };
const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');
export const rolePower: Record<ProjectRole, number> = { reader: 1, contributor: 2, maintainer: 3 };

export class WorkspaceMembers {
  private db: DatabaseSync;
  constructor(database: string) {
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

  create(project: string, name: string, role: ProjectRole) {
    const count = this.db.prepare('SELECT count(*) AS count FROM members').get();
    if (Number(count?.count) >= 100) throw new InputError('Workspace member limit reached', 409);
    const id = randomUUID();
    const token = prefix + randomBytes(32).toString('base64url');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('INSERT INTO members VALUES (?,?,?)').run(id, name, tokenHash(token));
      this.db.prepare('INSERT INTO project_roles VALUES (?,?,?)').run(project, id, role);
      this.db.exec('COMMIT');
    } catch (issue) {
      this.db.exec('ROLLBACK');
      throw issue;
    }
    return { member: { id, name, role }, token };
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
