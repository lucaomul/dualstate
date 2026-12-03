import { DatabaseSync } from 'node:sqlite';
import type { ActivityAction, ProjectActivity } from '../../../packages/shared/src/index.ts';

interface ActivityInput {
  project: string;
  actor: string;
  action: ActivityAction;
  state?: string;
  path?: string;
  revision?: string;
  report?: string;
}

export class ProjectTimeline {
  private db: DatabaseSync;

  constructor(file: string) {
    this.db = new DatabaseSync(file);
    this.db.exec(`PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS project_activity(
        id INTEGER PRIMARY KEY AUTOINCREMENT, project TEXT NOT NULL, at TEXT NOT NULL,
        actor TEXT NOT NULL, action TEXT NOT NULL, state TEXT, path TEXT, revision TEXT, report TEXT
      ) STRICT;
      CREATE INDEX IF NOT EXISTS project_activity_recent ON project_activity(project, id DESC);`);
  }

  close() { this.db.close(); }

  add(item: ActivityInput) {
    this.db.prepare('INSERT INTO project_activity(project,at,actor,action,state,path,revision,report) VALUES (?,?,?,?,?,?,?,?)')
      .run(item.project, new Date().toISOString(), item.actor, item.action, item.state ?? null, item.path ?? null,
        item.revision ?? null, item.report ?? null);
    this.db.prepare(`DELETE FROM project_activity WHERE project=? AND id <=
      (SELECT id FROM project_activity WHERE project=? ORDER BY id DESC LIMIT 1 OFFSET 500)`).run(item.project, item.project);
  }

  after(project: string, id: number) {
    return this.read(project, id, true);
  }
  list(project: string, before?: number) {
    return this.read(project, before);
  }
  private read(project: string, before?: number, ascending = false): ProjectActivity[] {
    const rows = this.db.prepare(`SELECT id,at,actor,action,state,path,revision,report FROM project_activity
      WHERE project=? AND ${ascending ? 'id>? ORDER BY id LIMIT 26' : 'id<? ORDER BY id DESC LIMIT 25'}`).all(project, before ?? Number.MAX_SAFE_INTEGER);
    return rows.map(({ id, at, actor, action, state, path, revision, report }) => ({
      id: Number(id), at: String(at), actor: String(actor), action: action as ActivityAction,
      state: state?.toString(), path: path?.toString(), revision: revision?.toString(), report: report?.toString(),
    }));
  }
}
