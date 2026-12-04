import type {DatabaseSync} from 'node:sqlite';
import type {BuilderReceipt} from '../../../packages/shared/src/builder.ts';
import {InputError} from './git.ts';
import {applicationEvidence} from './builder-application-evidence.ts';
export class ApplicationJournal {
 private db:DatabaseSync;
 constructor(db:DatabaseSync){this.db=db;db.exec(`CREATE TABLE IF NOT EXISTS builder_application_journal(id INTEGER PRIMARY KEY AUTOINCREMENT,project TEXT NOT NULL,state TEXT NOT NULL,proposal TEXT NOT NULL,actor TEXT NOT NULL,base TEXT NOT NULL,status TEXT NOT NULL,receipt TEXT,started INTEGER NOT NULL,finished INTEGER,replayed INTEGER NOT NULL DEFAULT 0,error_code INTEGER);
 CREATE INDEX IF NOT EXISTS builder_application_journal_scope ON builder_application_journal(project,state,proposal,actor,id);
 UPDATE builder_application_journal SET status='interrupted' WHERE status='running';`);}
 start(project:string,state:string,proposal:string,actor:string,base:string){
  this.db.prepare("DELETE FROM builder_application_journal WHERE project=? AND state=? AND proposal=? AND status<>'running' AND id NOT IN (SELECT id FROM builder_application_journal WHERE project=? AND state=? AND proposal=? AND status<>'running' ORDER BY id DESC LIMIT max(0,99-(SELECT count(*) FROM builder_application_journal WHERE project=? AND state=? AND proposal=? AND status='running')))").run(project,state,proposal,project,state,proposal,project,state,proposal);
  if(Number(this.db.prepare('SELECT count(*) n FROM builder_application_journal WHERE project=? AND state=? AND proposal=?').get(project,state,proposal)?.n)>=100)throw new InputError('Application journal capacity reached',429);
  return Number(this.db.prepare("INSERT INTO builder_application_journal(project,state,proposal,actor,base,status,started) VALUES(?,?,?,?,?,'running',?)").run(project,state,proposal,actor,base,Date.now()).lastInsertRowid);
 }
 prepared(id:number,receipt:BuilderReceipt){this.db.prepare('UPDATE builder_application_journal SET receipt=? WHERE id=?').run(JSON.stringify(receipt),id);}
 complete(id:number,receipt:BuilderReceipt,replayed:boolean){this.db.prepare("UPDATE builder_application_journal SET status='completed',receipt=?,replayed=?,finished=? WHERE id=?").run(JSON.stringify(receipt),Number(replayed),Date.now(),id);}
 fail(id:number,code:number|null){this.db.prepare("UPDATE builder_application_journal SET status=CASE WHEN receipt IS NOT NULL THEN 'interrupted' WHEN ? IN (400,403,404,409,422) THEN 'rejected' ELSE 'failed' END,error_code=?,finished=? WHERE id=?").run(code,code,Date.now(),id);}
 page(project:string,state:string,proposal:string,actor:string,base:string,after:number,limit:number){
  const rows=this.db.prepare('SELECT id,base,status,receipt,started,finished,replayed,error_code FROM builder_application_journal WHERE project=? AND state=? AND proposal=? AND actor=? AND id>? ORDER BY id LIMIT ?').all(project,state,proposal,actor,after,limit+1);
  return {items:rows.slice(0,limit).map(({receipt,...row})=>{if(row.base!==base||!['running','completed','interrupted','rejected','failed'].includes(String(row.status)))throw new InputError('Application attempt source binding failed',409);return {id:Number(row.id),base:String(row.base),status:String(row.status),started:Number(row.started),finished:row.finished===null?null:Number(row.finished),replayed:Number(row.replayed),error_code:row.error_code===null?null:Number(row.error_code),application:receipt!==null?applicationEvidence(receipt,row.status==='completed'?1:0,state,base,actor):null};}),next:rows.length>limit?String(rows[limit-1].id):null,retentionPerProposal:100,coverage:'Retained application requests since journal support; older unrecorded attempts unavailable'};
 }
}
