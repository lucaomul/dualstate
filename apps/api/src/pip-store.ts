import {ExportPagination} from './export-pagination.ts';
import {createHash} from 'node:crypto';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { PipFinding, PipHistory, PipMilestone, PipTask } from '../../../packages/shared/src/pip.ts';
import {FeatureMap} from './feature-map.ts';
import { InputError } from './git.ts';

type Disposition = NonNullable<PipFinding['disposition']>;
type TaskFields = Omit<PipTask, 'id' | 'updatedAt'>;

export class PipStore {
  private db: DatabaseSync;
  readonly features:FeatureMap;
  private exportPagination:ExportPagination;

  constructor(file: string) {
    this.db = new DatabaseSync(file);
    this.features=new FeatureMap(this.db);
    this.exportPagination=new ExportPagination(this.db);
    this.db.exec(`PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS pip_tasks(project TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL,
        PRIMARY KEY(project,id));
      CREATE TABLE IF NOT EXISTS pip_milestones(project TEXT NOT NULL, id TEXT NOT NULL, title TEXT NOT NULL,
        status TEXT NOT NULL, updatedAt TEXT NOT NULL, PRIMARY KEY(project,id));
      CREATE UNIQUE INDEX IF NOT EXISTS pip_current_milestone ON pip_milestones(project) WHERE status='active';
      CREATE TABLE IF NOT EXISTS pip_responses(project TEXT NOT NULL, actor TEXT NOT NULL, finding TEXT NOT NULL,
        disposition TEXT NOT NULL, PRIMARY KEY(project,actor,finding));
      CREATE TABLE IF NOT EXISTS pip_history(id INTEGER PRIMARY KEY AUTOINCREMENT, project TEXT NOT NULL, actor TEXT NOT NULL,
        entity TEXT NOT NULL, action TEXT NOT NULL, at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS pip_history_project ON pip_history(project,id);
    `);
  }
  close() { this.db.close(); }
  eraseResponses(actor:string) { this.db.prepare('DELETE FROM pip_responses WHERE actor=?').run(actor); }

  exportPersonal(project:string,actor:string,kind:'responses'|'history',query:unknown){
    const page=this.exportPagination.context(createHash('sha256').update(actor).digest('hex'),'pip-'+kind+':'+project,query);
    const rows=kind==='responses'?this.db.prepare('SELECT finding,disposition FROM pip_responses WHERE project=? AND actor=? AND finding>? ORDER BY finding COLLATE BINARY LIMIT ?').all(project,actor,page.after,page.limit+1):
      this.db.prepare("SELECT id,entity,action,at FROM pip_history WHERE project=? AND actor=? AND action IN ('acknowledged','dismissed') AND id>? ORDER BY id LIMIT ?").all(project,actor,Number(page.after||0),page.limit+1);
    const last=rows[page.limit-1];
    return {version:1,items:rows.slice(0,page.limit),next:rows.length>page.limit?page.next(String(kind==='responses'?last.finding:last.id)):null,consistency:'live-keyset',coverage:'Retained personal finding dispositions and acknowledgment/dismissal audit only'};
  }

  tasks(project: string): PipTask[] {
    return this.db.prepare('SELECT data FROM pip_tasks WHERE project=? ORDER BY rowid DESC LIMIT 100').all(project)
      .map(row => JSON.parse(String(row.data)) as PipTask);
  }

  milestones(project: string): PipMilestone[] {
    return this.db.prepare('SELECT id,title,status,updatedAt FROM pip_milestones WHERE project=? ORDER BY rowid DESC LIMIT 50')
      .all(project) as unknown as PipMilestone[];
  }

  createMilestone(project: string, actor: string, title: string): PipMilestone {
    return this.transaction(() => {
      const existing = this.milestones(project);
      if (existing.some(item => item.status === 'active')) throw new InputError('Complete the current milestone before starting another', 409);
      if (existing.length >= 50) throw new InputError('The project reached the milestone limit', 429);
      const milestone = { id: randomUUID(), title, status: 'active' as const, updatedAt: new Date().toISOString() };
      this.db.prepare('INSERT INTO pip_milestones VALUES (?,?,?,?,?)').run(project, milestone.id, title, milestone.status, milestone.updatedAt);
      this.record(project, actor, milestone.id, 'milestone_started');
      return milestone;
    });
  }

  completeMilestone(project: string, actor: string, milestone: string) {
    return this.transaction(() => {
      const item = this.milestones(project).find(row => row.id === milestone);
      if (!item) throw new InputError('Milestone not found', 404);
      if (item.status === 'completed') return item;
      if (this.tasks(project).some(task => task.milestone === milestone && task.status !== 'done')) {
        throw new InputError('Finish or reassign the open work items before completing this milestone', 409);
      }
      const updatedAt = new Date().toISOString();
      this.db.prepare("UPDATE pip_milestones SET status='completed',updatedAt=? WHERE project=? AND id=?").run(updatedAt, project, milestone);
      this.record(project, actor, milestone, 'milestone_completed');
      return { ...item, status: 'completed' as const, updatedAt };
    });
  }

  history(project: string, actor: string): PipHistory[] {
    return this.db.prepare(`SELECT id,actor,entity,action,at FROM pip_history WHERE project=?
      AND (actor=? OR action NOT IN ('acknowledged','dismissed')) ORDER BY id DESC LIMIT 30`)
      .all(project, actor) as unknown as PipHistory[];
  }

  dispositions(project: string, actor: string) {
    return new Map(this.db.prepare('SELECT finding,disposition FROM pip_responses WHERE project=? AND actor=?')
      .all(project, actor).map(row => [String(row.finding), row.disposition as Disposition]));
  }

  private record(project: string, actor: string, entity: string, action: string) {
    this.db.prepare('INSERT INTO pip_history(project,actor,entity,action,at) VALUES (?,?,?,?,?)')
      .run(project, actor, entity, action, new Date().toISOString());
    this.db.prepare(`DELETE FROM pip_history WHERE project=? AND id <=
      (SELECT id FROM pip_history WHERE project=? ORDER BY id DESC LIMIT 1 OFFSET 500)`).run(project, project);
  }

  respond(project: string, actor: string, finding: string, disposition: Disposition) {
    this.transaction(() => {
      const current = this.db.prepare('SELECT disposition FROM pip_responses WHERE project=? AND actor=? AND finding=?')
        .get(project, actor, finding);
      if (current?.disposition === disposition) return;
      this.db.prepare(`INSERT INTO pip_responses VALUES (?,?,?,?)
        ON CONFLICT(project,actor,finding) DO UPDATE SET disposition=excluded.disposition`).run(project, actor, finding, disposition);
      this.db.prepare(`DELETE FROM pip_responses WHERE project=? AND actor=? AND rowid <=
        (SELECT rowid FROM pip_responses WHERE project=? AND actor=? ORDER BY rowid DESC LIMIT 1 OFFSET 500)`)
        .run(project, actor, project, actor);
      this.record(project, actor, finding, disposition);
    });
  }

  save(project: string, actor: string, fields: TaskFields, previous?: { id: string; updatedAt: string }): PipTask {
    return this.transaction(() => {
      const tasks = this.tasks(project);
      const current = previous && tasks.find(task => task.id === previous.id);
      if (previous && !current) throw new InputError('Work item not found', 404);
      if (current && previous?.updatedAt !== current.updatedAt) throw new InputError('The work item changed. Reload before editing.', 409);
      if (!current && tasks.length >= 100) throw new InputError('This project reached the work-item limit', 429);
      if (fields.milestone) {
        const milestone = this.milestones(project).find(item => item.id === fields.milestone);
        if (!milestone) throw new InputError('Choose a milestone in this project', 422);
        if (milestone.status === 'completed' && fields.status !== 'done') {
          throw new InputError('Open work needs an active milestone or no milestone', 409);
        }
      }
      const work = new Map(tasks.map(task => [task.id, task]));
      let parent = fields.dependsOn;
      while (parent) {
        if (parent === current?.id) throw new InputError('Work-item dependencies cannot contain cycles', 422);
        const dependency = work.get(parent);
        if (!dependency) throw new InputError('Choose a dependency in this project', 422);
        parent = dependency.dependsOn;
      }
      const time = Math.max(Date.now(), current ? Date.parse(current.updatedAt) + 1 : 0);
      const claim = current?.feature && fields.target===current.target && fields.state===current.state && fields.assignee===current.assignee
        ? {feature:current.feature,claimedRevision:current.claimedRevision} : {};
      const item = { ...claim, ...fields, id: current?.id ?? randomUUID(), updatedAt: new Date(time).toISOString() };
      this.db.prepare(`INSERT INTO pip_tasks VALUES (?,?,?) ON CONFLICT(project,id) DO UPDATE SET data=excluded.data`)
        .run(project, item.id, JSON.stringify(item));
      this.record(project, actor, item.id, current ? 'work_item_updated' : 'work_item_created');
      return item;
    });
  }

  private transaction<T>(change: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = change();
      this.db.exec('COMMIT');
      return result;
    } catch (issue) { this.db.exec('ROLLBACK'); throw issue; }
  }
}
