import {createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import {z} from 'zod';
import {InputError} from './git.ts';
const payloadSchema=z.object({owner:z.string().length(64),scope:z.string().max(160),after:z.string().max(100),limit:z.number().int().min(1).max(20),expires:z.number().int().safe()}).strict();
export class ExportPagination {
 private key:Buffer;
 constructor(db:DatabaseSync){db.exec('CREATE TABLE IF NOT EXISTS export_pagination_key(id INTEGER PRIMARY KEY CHECK(id=1),secret TEXT NOT NULL)');db.prepare('INSERT OR IGNORE INTO export_pagination_key VALUES(1,?)').run(randomBytes(32).toString('hex'));this.key=Buffer.from(String(db.prepare('SELECT secret FROM export_pagination_key WHERE id=1').get()!.secret),'hex');if(this.key.length!==32)throw new Error('Invalid export signing key');}
 private mac(value:string){return createHmac('sha256',this.key).update(value).digest();}
 context(owner:string,scope:string,input:unknown){
  const query=z.object({cursor:z.string().max(2048).optional(),limit:z.coerce.number().int().min(1).max(20).optional()}).strict().parse(input);
  let after='',limit=query.limit??20,expires=Date.now()+3600000;
  if(query.cursor)try{
   const parts=query.cursor.split('.');if(parts.length!==2)throw new Error();const [encoded,signature]=parts,bytes=Buffer.from(signature,'base64url');
   if(bytes.length!==32||bytes.toString('base64url')!==signature||!timingSafeEqual(bytes,this.mac(encoded)))throw new Error();
   const data=payloadSchema.parse(JSON.parse(Buffer.from(encoded,'base64url').toString('utf8')));
   if(data.owner!==owner||data.scope!==scope||data.expires<=Date.now()||(query.limit!==undefined&&data.limit!==query.limit))throw new Error();
   ({after,limit,expires}=data);
  }catch{throw new InputError('Invalid or expired export cursor',400);}
  return {after,limit,next:(position:string)=>{const encoded=Buffer.from(JSON.stringify({owner,scope,after:position,limit,expires})).toString('base64url');return encoded+'.'+this.mac(encoded).toString('base64url');}};
 }
}
