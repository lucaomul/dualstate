import {createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import {z} from 'zod';
import {InputError} from './git.ts';
const cursorSchema=z.object({version:z.literal(1),project:z.uuid(),owner:z.string().length(64),after:z.uuid(),limit:z.number().int().min(1).max(20),expires:z.number().int().safe()}).strict();
/** Cursor authentication survives a writer restart; a cursor never grants project access. */
export class CompanionExport {
 private db:DatabaseSync;private key:Buffer;
 constructor(db:DatabaseSync){this.db=db;db.exec('CREATE TABLE IF NOT EXISTS companion_export_key(id INTEGER PRIMARY KEY CHECK(id=1),secret TEXT NOT NULL)');db.prepare('INSERT OR IGNORE INTO companion_export_key VALUES(1,?)').run(randomBytes(32).toString('hex'));this.key=Buffer.from(String(db.prepare('SELECT secret FROM companion_export_key WHERE id=1').get()!.secret),'hex');}
 private sign(payload:string){return createHmac('sha256',this.key).update(payload).digest('base64url');}
 page(project:string,owner:string,input:unknown){
  const query=z.object({cursor:z.string().max(2048).optional(),limit:z.coerce.number().int().min(1).max(20).optional()}).strict().parse(input);
  let after='',limit=query.limit??10,expires=Date.now()+3600000;
  if(query.cursor){try{
   const parts=query.cursor.split('.');if(parts.length!==2)throw new Error();
   const [payload,signature]=parts,expected=this.sign(payload),bytes=Buffer.from(signature,'base64url');
   if(bytes.toString('base64url')!==signature||bytes.length!==32||!timingSafeEqual(bytes,Buffer.from(expected,'base64url')))throw new Error();
   const decoded=cursorSchema.parse(JSON.parse(Buffer.from(payload,'base64url').toString('utf8')));
   if(decoded.project!==project||decoded.owner!==owner||decoded.expires<=Date.now()||(query.limit!==undefined&&query.limit!==decoded.limit))throw new Error();
   ({after,limit,expires}=decoded);
  }catch{throw new InputError('Invalid or expired export cursor',400);}}
  const rows=this.db.prepare(`SELECT id,state,revision,due,updated,attempts,status,report,check_id AS checkId,kind,series,occurrence,occurrences,intervalSeconds,notified_at AS notifiedAt,acknowledged_at AS acknowledgedAt
    FROM companion_jobs WHERE project=? AND owner=? AND id>? ORDER BY id COLLATE BINARY LIMIT ?`).all(project,owner,after,limit+1);
  const items=rows.slice(0,limit).map(row=>({...row,history:this.db.prepare('SELECT at,status FROM job_history WHERE job=? ORDER BY seq LIMIT 100').all(row.id)}));
  const next=rows.length>limit?Buffer.from(JSON.stringify({version:1,project,owner,after:String(rows[limit-1].id),limit,expires})).toString('base64url'):null;
  return {version:1,project,items,next:next?next+'.'+this.sign(next):null,consistency:'live-keyset',historyLimit:100,contentPolicy:'Metadata only; excludes grants, credentials, source diagnostics and free-text results'};
 }
}
