import {randomUUID} from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import {InputError} from './git.ts';
export type IdentityEraser=(identity:{issuer:string;subject:string},request:string,signal:AbortSignal)=>Promise<void>;
/** Operator-only adapter. A 404 acknowledges an already absent identity, never an arbitrary failure. */
export function supabaseEraser(issuer:string,key:string,transport:typeof fetch=fetch):IdentityEraser{
 const url=new URL(issuer);
 if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||url.pathname!=='/auth/v1'||key.length<24)throw new Error('Invalid identity erasure configuration');
 return async(identity,request,signal)=>{
  if(identity.issuer!==issuer||! /^[0-9a-f-]{36}$/i.test(identity.subject))throw new Error('Identity outside erasure binding');
  const response=await transport(issuer+'/admin/users/'+encodeURIComponent(identity.subject),{method:'DELETE',redirect:'error',signal,body:JSON.stringify({should_soft_delete:false}),headers:{'content-type':'application/json',authorization:'Bearer '+key,apikey:key,'Idempotency-Key':request}});
  if(!response.ok&&response.status!==404)throw new Error('Identity provider did not acknowledge deletion');
 };
}
export class AccountErasure {
 private db:DatabaseSync;private busy=false;
 constructor(db:DatabaseSync){this.db=db;db.exec(`CREATE TABLE IF NOT EXISTS account_erasure_requests(id TEXT PRIMARY KEY,actor TEXT UNIQUE NOT NULL,issuer TEXT,subject TEXT,local TEXT NOT NULL,upstream TEXT NOT NULL,attempts INTEGER NOT NULL,due INTEGER NOT NULL,updated INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS account_erasure_audit(request TEXT,seq INTEGER PRIMARY KEY,at INTEGER NOT NULL,event TEXT NOT NULL);
 UPDATE account_erasure_requests SET upstream=CASE WHEN attempts>=10 THEN 'failed' ELSE 'pending' END WHERE upstream='running';`);}
 request(actor:string,external?:{issuer:string;subject:string},consent=true){
  const prior=this.db.prepare('SELECT id FROM account_erasure_requests WHERE actor=?').get(actor);if(prior)return String(prior.id);
  const id=randomUUID(),now=Date.now();this.db.prepare('INSERT INTO account_erasure_requests VALUES(?,?,?,?,?,?,?,?,?)').run(id,actor,consent?external?.issuer??null:null,consent?external?.subject??null:null,'pending',external?(consent?'pending':'not_requested'):'not_applicable',0,now,now);this.audit(id,'requested');return id;
 }
 private atomic<T>(action:()=>T){this.db.exec('BEGIN IMMEDIATE');try{const result=action();this.db.exec('COMMIT');return result;}catch(issue){this.db.exec('ROLLBACK');throw issue;}}
 private audit(id:string,event:string){this.db.prepare('INSERT INTO account_erasure_audit(request,at,event) VALUES(?,?,?)').run(id,Date.now(),event);this.db.prepare('DELETE FROM account_erasure_audit WHERE request=? AND seq NOT IN (SELECT seq FROM account_erasure_audit WHERE request=? ORDER BY seq DESC LIMIT 100)').run(id,id);}
 localComplete(actor:string){this.atomic(()=>{const row=this.db.prepare("UPDATE account_erasure_requests SET local='complete',updated=? WHERE actor=? AND local<>'complete' RETURNING id").get(Date.now(),actor);if(row)this.audit(String(row.id),'local_complete');});}
 status(actor:string){return this.db.prepare('SELECT id,local,upstream,attempts,updated FROM account_erasure_requests WHERE actor=?').get(actor);}
 list(){return this.db.prepare('SELECT id,actor,local,upstream,attempts,due,updated FROM account_erasure_requests ORDER BY updated DESC LIMIT 100').all();}
 history(id:string){return this.db.prepare('SELECT at,event FROM account_erasure_audit WHERE request=? ORDER BY seq DESC LIMIT 100').all(id);}
 retry(id:string){const row=this.db.prepare("UPDATE account_erasure_requests SET attempts=0,upstream='pending',due=?,updated=? WHERE id=? AND upstream='failed' RETURNING id").get(Date.now(),Date.now(),id);if(!row)throw new InputError('Failed erasure request not found',404);this.audit(id,'operator_retry');}
 async tick(erase?:IdentityEraser){
  if(this.busy)return;
  this.db.prepare("DELETE FROM account_erasure_audit WHERE request IN (SELECT id FROM account_erasure_requests WHERE local='complete' AND upstream IN ('acknowledged','not_applicable','not_requested') AND updated<?)").run(Date.now()-30*86400000);
  this.db.prepare("DELETE FROM account_erasure_requests WHERE local='complete' AND upstream IN ('acknowledged','not_applicable','not_requested') AND updated<?").run(Date.now()-30*86400000);
  if(!erase)return;this.busy=true;
  try{
   const now=Date.now(),row=this.atomic(()=>{const selected=this.db.prepare("UPDATE account_erasure_requests SET upstream='running',attempts=attempts+1,updated=? WHERE id=(SELECT id FROM account_erasure_requests WHERE local='complete' AND upstream='pending' AND due<=? AND attempts<10 ORDER BY due LIMIT 1) RETURNING *").get(now,now);if(selected)this.audit(String(selected.id),'provider_attempt');return selected;});if(!row)return;
   const id=String(row.id);const signal=AbortSignal.timeout(15000);
   let abort=()=>{};
   try{
    await Promise.race([erase({issuer:String(row.issuer),subject:String(row.subject)},id,signal),new Promise<never>((_,reject)=>{abort=()=>reject(new Error('Erasure timeout'));signal.addEventListener('abort',abort,{once:true});})]);
    signal.throwIfAborted();this.atomic(()=>{this.db.prepare("UPDATE account_erasure_requests SET upstream='acknowledged',issuer=NULL,subject=NULL,updated=? WHERE id=?").run(Date.now(),id);this.audit(id,'provider_acknowledged');});
   }catch{this.atomic(()=>{this.db.prepare("UPDATE account_erasure_requests SET upstream=?,due=?,updated=? WHERE id=?").run(Number(row.attempts)>=10?'failed':'pending',Date.now()+Math.min(3600000,1000*2**Number(row.attempts)),Date.now(),id);this.audit(id,'provider_retry_required');});}
   finally{signal.removeEventListener('abort',abort);}
  }finally{this.busy=false;}
 }
}
