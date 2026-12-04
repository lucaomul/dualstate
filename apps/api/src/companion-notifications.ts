import { z } from 'zod';
import type { DatabaseSync } from 'node:sqlite';
import { InputError } from './git.ts';
export const taskKinds=z.enum(['analysis','candidate_check','candidate_review']);
const kinds=z.array(taskKinds).max(3).refine(values=>new Set(values).size===values.length);
export class CompanionNotifications {
  private db:DatabaseSync;
  constructor(db:DatabaseSync){this.db=db;db.exec('CREATE TABLE IF NOT EXISTS companion_notifications(project TEXT,actor TEXT,version INTEGER NOT NULL,kinds TEXT NOT NULL,PRIMARY KEY(project,actor))');}
  get(project:string,actor:string){const row=this.db.prepare('SELECT version,kinds FROM companion_notifications WHERE project=? AND actor=?').get(project,actor);return {version:Number(row?.version??0),enabledKinds:row?kinds.parse(JSON.parse(String(row.kinds))):[...taskKinds.options]};}
  set(project:string,actor:string,version:number,input:unknown){
    const enabledKinds=kinds.parse(input).sort();z.number().int().nonnegative().parse(version);
    this.db.exec('BEGIN IMMEDIATE');
    try {const current=this.get(project,actor);if(current.version!==version)throw new InputError('Notification preferences changed. Refresh first.',409);
      if(JSON.stringify([...current.enabledKinds].sort())===JSON.stringify(enabledKinds)){this.db.exec('COMMIT');return current;}
      this.db.prepare('INSERT INTO companion_notifications VALUES(?,?,?,?) ON CONFLICT(project,actor) DO UPDATE SET version=excluded.version,kinds=excluded.kinds').run(project,actor,version+1,JSON.stringify(enabledKinds));
      this.db.exec('COMMIT');return {version:version+1,enabledKinds};
    }catch(issue){this.db.exec('ROLLBACK');throw issue;}
  }
  export(actor:string){const rows=this.db.prepare('SELECT project,version,kinds FROM companion_notifications WHERE actor=? ORDER BY project LIMIT 101').all(actor);return {notificationPreferences:rows.slice(0,100).map(row=>({project:String(row.project),version:Number(row.version),enabledKinds:kinds.parse(JSON.parse(String(row.kinds)))})),notificationPreferencesTruncated:rows.length>100};}
  erase(actor:string){this.db.prepare('DELETE FROM companion_notifications WHERE actor=?').run(actor);}
}
