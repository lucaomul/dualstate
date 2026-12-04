import {DatabaseSync} from 'node:sqlite';
import {expect,it} from 'vitest';
import {AccountErasure,supabaseEraser} from './account-erasure.ts';
it('persists deletion intent, gates upstream work on local cleanup and records only acknowledged success',async()=>{
 const db=new DatabaseSync(':memory:');try{
 let queue=new AccountErasure(db);const identity={issuer:'https://tenant.test/auth/v1',subject:'12345678-1234-1234-1234-123456789abc'};
 const id=queue.request('actor',identity);expect(queue.request('actor',identity)).toBe(id);
 let calls=0;await queue.tick(async()=>{calls++;});expect(calls).toBe(0);
 queue.localComplete('actor');queue=new AccountErasure(db);
 await queue.tick(async()=>{calls++;throw new Error('private upstream error');});
 expect(queue.status('actor')).toMatchObject({local:'complete',upstream:'pending',attempts:1});
 expect(JSON.stringify(queue.history(id))).not.toContain('private upstream error');
 db.prepare('UPDATE account_erasure_requests SET due=0').run();
 await queue.tick(async(g,request)=>{expect(g).toEqual(identity);expect(request).toBe(id);calls++;});
 expect(queue.status('actor')).toMatchObject({upstream:'acknowledged',attempts:2});
 expect(db.prepare('SELECT issuer,subject FROM account_erasure_requests').get()).toMatchObject({issuer:null,subject:null});
 expect(queue.history(id)[0].event).toBe('provider_acknowledged');
 }finally{db.close();}
});
it('keeps unconfigured deletion pending, bounds retry attempts and requires an explicit retry after exhaustion',async()=>{
 const db=new DatabaseSync(':memory:');try{
 const q=new AccountErasure(db),id=q.request('actor',{issuer:'https://a',subject:'id'});q.localComplete('actor');await q.tick();expect(q.status('actor')?.upstream).toBe('pending');
 for(let i=0;i<10;i++){db.prepare('UPDATE account_erasure_requests SET due=0').run();await q.tick(async()=>{throw new Error('failed');});}
 expect(q.status('actor')).toMatchObject({upstream:'failed',attempts:10});
 await q.tick(async()=>{throw new Error('must not run');});q.retry(id);expect(q.status('actor')).toMatchObject({upstream:'pending',attempts:0});
 expect(()=>q.retry('missing')).toThrow('not found');
 }finally{db.close();}
});
it('binds Supabase deletion to operator origin and subject, accepts absence, and rejects unauthorised provider responses',async()=>{
 const identity={issuer:'https://auth.test/auth/v1',subject:'12345678-1234-1234-1234-123456789abc'};
 for(const status of [204,404,401,500]){
 const erase=supabaseEraser(identity.issuer,'x'.repeat(32),async(url,init)=>{expect(String(url)).toBe(identity.issuer+'/admin/users/'+identity.subject);expect(init?.redirect).toBe('error');return new Response(null,{status});});
 const action=erase(identity,'request',new AbortController().signal);
 if(status<400||status===404)await action;else await expect(action).rejects.toThrow('acknowledge');
 await expect(erase({...identity,issuer:'https://evil.test/auth/v1'},'request',new AbortController().signal)).rejects.toThrow('binding');
 }
 expect(()=>supabaseEraser('http://auth.test/auth/v1','x'.repeat(32))).toThrow('configuration');
});
it('serializes duplicate ticks, recovers interrupted attempts and purges only terminal request metadata',async()=>{
 const db=new DatabaseSync(':memory:');try{
 const q=new AccountErasure(db),id=q.request('actor',{issuer:'https://a',subject:'subject'});q.localComplete('actor');
 let finish!:()=>void,calls=0;const work=q.tick(async()=>{calls++;await new Promise<void>(resolve=>{finish=resolve;});});await q.tick(async()=>{calls++;});expect(calls).toBe(1);finish();await work;
 const pending=q.request('second',{issuer:'https://a',subject:'other'});q.localComplete('second');
 db.prepare("UPDATE account_erasure_requests SET upstream='running',attempts=10 WHERE id=?").run(pending);
 const restored=new AccountErasure(db);expect(restored.status('second')?.upstream).toBe('failed');
 db.prepare('UPDATE account_erasure_requests SET updated=0').run();await restored.tick();
 expect(restored.status('actor')).toBeUndefined();expect(restored.status('second')?.upstream).toBe('failed');expect(restored.history(id)).toEqual([]);
 }finally{db.close();}
});
it('never queues provider deletion without explicit consent and retains no unnecessary provider identifiers',async()=>{
 const db=new DatabaseSync(':memory:');try{const q=new AccountErasure(db);q.request('actor',{issuer:'https://auth',subject:'subject'},false);q.localComplete('actor');let invoked=false;await q.tick(async()=>{invoked=true;});expect(invoked).toBe(false);expect(q.status('actor')?.upstream).toBe('not_requested');expect(db.prepare('SELECT issuer,subject FROM account_erasure_requests').get()).toMatchObject({issuer:null,subject:null});}finally{db.close();}
});
