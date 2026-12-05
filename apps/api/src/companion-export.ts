import {createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import {z} from 'zod';
import {InputError} from './git.ts';
const cursorSchema=z.object({version:z.literal(1),project:z.uuid(),owner:z.string().length(64),after:z.uuid(),limit:z.number().int().min(1).max(20),expires:z.number().int().safe(),collection:z.literal('source-results').optional()}).strict();
/** Cursor authentication survives a writer restart; a cursor never grants project access. */
export class CompanionExport {
 private db:DatabaseSync;private key:Buffer;
 constructor(db:DatabaseSync){this.db=db;db.exec('CREATE TABLE IF NOT EXISTS companion_export_key(id INTEGER PRIMARY KEY CHECK(id=1),secret TEXT NOT NULL)');db.prepare('INSERT OR IGNORE INTO companion_export_key VALUES(1,?)').run(randomBytes(32).toString('hex'));this.key=Buffer.from(String(db.prepare('SELECT secret FROM companion_export_key WHERE id=1').get()!.secret),'hex');}
 private sign(payload:string){return createHmac('sha256',this.key).update(payload).digest('base64url');}
 page(project:string,owner:string,input:unknown,sourceResults=false){
  const query=z.object({cursor:z.string().max(2048).optional(),limit:z.coerce.number().int().min(1).max(20).optional()}).strict().parse(input);
  let after='',limit=query.limit??10,expires=Date.now()+3600000;
  if(query.cursor){try{
   const parts=query.cursor.split('.');if(parts.length!==2)throw new Error();
   const [payload,signature]=parts,expected=this.sign(payload),bytes=Buffer.from(signature,'base64url');
   if(bytes.toString('base64url')!==signature||bytes.length!==32||!timingSafeEqual(bytes,Buffer.from(expected,'base64url')))throw new Error();
   const decoded=cursorSchema.parse(JSON.parse(Buffer.from(payload,'base64url').toString('utf8')));
   if(decoded.collection!==(sourceResults?'source-results':undefined)||decoded.project!==project||decoded.owner!==owner||decoded.expires<=Date.now()||(query.limit!==undefined&&query.limit!==decoded.limit))throw new Error();
   ({after,limit,expires}=decoded);
  }catch{throw new InputError('Invalid or expired export cursor',400);}}
  const rows=this.db.prepare(`SELECT id,state,revision,due,updated,attempts,status,report,check_id AS checkId,kind,series,occurrence,occurrences,intervalSeconds,event_status AS eventStatus,event_attempts AS eventAttempts,event_due AS nextEventAt,event_updated AS eventUpdatedAt,notified_at AS notifiedAt,acknowledged_at AS acknowledgedAt${sourceResults?',detail,analysis':''}
    FROM companion_jobs WHERE project=? AND owner=? AND id>? ORDER BY id COLLATE BINARY LIMIT ?`).all(project,owner,after,limit+1);
  const items=rows.slice(0,limit).map(row=>{
    const {detail,analysis,...metadata}=row;
    if(sourceResults){
     const binding=z.object({id:z.uuid(),revision:z.string().regex(/^[a-f0-9]{40}$/),state:z.string().max(64),
      status:z.enum(['queued','running','paused','complete','failed','cancelled'])}).safeParse(metadata);
     if(!binding.success||Buffer.byteLength(JSON.stringify(metadata))>8192)
      throw new InputError('Stored task binding is malformed or exceeds export limits',409);
    }
    const result=sourceResults?sourceResult(detail,analysis):{};
    return {...metadata,...result,history:this.db.prepare('SELECT at,status FROM job_history WHERE job=? ORDER BY seq LIMIT 100').all(row.id)};});
  if(Buffer.byteLength(JSON.stringify(items))>262144)throw new InputError('Export page exceeds byte limit; request a smaller page',413);
  const next=rows.length>limit?Buffer.from(JSON.stringify({version:1,project,owner,after:String(rows[limit-1].id),limit,expires,...(sourceResults?{collection:'source-results'}:{})})).toString('base64url'):null;
  return {version:1,project,items,next:next?next+'.'+this.sign(next):null,consistency:'live-keyset',historyLimit:100,contentPolicy:sourceResults?'Source results omit entire text fields matching credential patterns; omissions are disclosed. Unknown secrets may be unrecognized.':'Metadata only; excludes grants, credentials, source diagnostics and free-text results'};
 }
}

const diagnostic=z.object({path:z.string().max(512).refine(value=>Buffer.byteLength(value)<=512),line:z.number().int().nonnegative(),code:z.number().int(),message:z.string().max(8192).refine(value=>Buffer.byteLength(value)<=8192)}).strip();
const secret=/-----BEGIN [\w ]*PRIVATE KEY|\b(?:gh[pousr]_|github_pat_|ds_|sk-(?:proj-)?|AIza)[\w-]{15,}|\beyJ[\w-]+\.eyJ[\w-]+\.[\w-]+|\b(?:bearer\s+|(?:api[_ -]?key|password|secret|access[_ -]?token)\s*[:=]\s*)\S+/i;
function sourceResult(detail:unknown,analysis:unknown){
 const omitted:string[]=[];
 function text(value:string,field:string){if(secret.test(value)){omitted.push(field);return null;}return value;}
 try{
  if(typeof detail!=='string'||Buffer.byteLength(detail)>8192)throw new Error();
  if(analysis!==null&&(typeof analysis!=='string'||Buffer.byteLength(analysis)>65536))throw new Error();
  const parsed=analysis===null?null:z.array(diagnostic).max(20).parse(JSON.parse(String(analysis)));
  return {detail:text(detail,'detail'),analysis:parsed?.map((row,index)=>({
   path:text(row.path,'analysis.'+index+'.path'),line:row.line,code:row.code,message:text(row.message,'analysis.'+index+'.message'),
  }))??null,omitted};
 }catch{throw new InputError('Stored task result is malformed or exceeds export limits',409);}
}
