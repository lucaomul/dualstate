import {expect,it} from 'vitest';
import {CompanionStore} from './companion-store.ts';
import {CompanionJobs} from './companion-jobs.ts';
import {InputError} from './git.ts';

it('pauses future occurrences even during execution, survives restart, and never revives a cancelled series',async()=>{
 let now=1000;const store=new CompanionStore(':memory:',()=>now);let jobs=new CompanionJobs(store.db,()=>now);
 try{
 const grant={actor:'u',kind:'local-member' as const,expires:300000,team:'t'};
 const {id}=jobs.schedule('p','owner','','sha',now,grant,{report:'r',kind:'candidate_review'},undefined,{occurrences:3,intervalSeconds:60});
 let finish!:(v:{summary:string;diagnostics:null})=>void;
 const run=jobs.tick(()=>true,()=>new Promise(resolve=>{finish=resolve;}));
 expect(()=>jobs.controlSeries('p','other',id,'sha','pause',()=>true)).toThrow('not found');
 jobs.controlSeries('p','owner',id,'sha','pause',()=>true);finish({summary:'finished current',diagnostics:null});await run;
 jobs=new CompanionJobs(store.db,()=>now);
 const second=jobs.list('p','owner').find(row=>row.occurrence===2)!;
 expect(second).toMatchObject({status:'paused',seriesStatus:'paused',team:'t'});
 expect(()=>jobs.pause('p','owner',second.id,false)).toThrow('Resume the series');
 expect(()=>jobs.controlSeries('p','owner',id,'stale','resume',()=>true)).toThrow('revision');
 expect(()=>jobs.controlSeries('p','owner',id,'sha','resume',()=>false)).toThrow('revoked');
 jobs.controlSeries('p','owner',id,'sha','resume',()=>true);
 jobs.controlSeries('p','owner',id,'sha','cancel',()=>true);
 expect(()=>jobs.retry('p','owner',second.id,'sha',grant)).toThrow('cancelled');
 now+=61000;await jobs.tick(()=>true,async()=>{throw new Error('cancelled work ran');});
 expect(jobs.list('p','owner')).toHaveLength(2);
 expect(jobs.history('p','owner',id).map(row=>row.status)).toContain('series_cancelled');
 }finally{store.db.close();}
});
it('requires an explicit fresh scope-preserving retry and never exceeds three attempts or queue capacity',async()=>{
 const now=1000;const store=new CompanionStore(':memory:',()=>now),jobs=new CompanionJobs(store.db,()=>now);
 try{
 const grant={actor:'u',kind:'local-member' as const,expires:100000,team:'team'};
 const {id}=jobs.schedule('p','u','s','r',now,grant);
 const fail=async()=>{throw new InputError('Permanent transport failure',502);};
 await jobs.tick(()=>true,fail);
 expect(()=>jobs.retry('p','other',id,'r',grant)).toThrow('not found');
 expect(()=>jobs.retry('p','u',id,'stale',grant)).toThrow('stale');
 expect(()=>jobs.retry('p','u',id,'r',{...grant,team:undefined})).toThrow('scope');
 expect(()=>jobs.retry('p','u',id,'r',{...grant,expires:now})).toThrow('expires');
 for(let i=0;i<12;i++)jobs.schedule('other'+i,'u','s','r',now+1,grant);
 expect(()=>jobs.retry('p','u',id,'r',grant)).toThrow('full');
 const extra=jobs.list('other0','u')[0];jobs.cancel('other0','u',extra.id);
 jobs.retry('p','u',id,'r',grant);await jobs.tick(()=>true,fail);
 jobs.retry('p','u',id,'r',grant);await jobs.tick(()=>true,fail);
 expect(jobs.list('p','u')[0]).toMatchObject({status:'failed',attempts:3});
 expect(()=>jobs.retry('p','u',id,'r',grant)).toThrow('unavailable');
 }finally{store.db.close();}
});
it('holds muted inbox results durably, honors quiet hours, checks versions, exports and erases private choices',async()=>{
 const store=new CompanionStore(':memory:'),jobs=new CompanionJobs(store.db);
 try{
 const grant={actor:'u',kind:'local-member' as const,expires:Date.now()+100000};
 const {id}=jobs.schedule('p','private','s','sha',Date.now(),grant);
 store.notifications.set('p','private',0,[]);
 expect(()=>store.notifications.set('p','private',0,['analysis'])).toThrow('Refresh');
 expect(()=>store.notifications.set('p','private',1,['analysis','analysis'])).toThrow();
 expect(()=>store.notifications.set('p','private',1,['shell'])).toThrow();
 await jobs.tick(()=>true,async()=>({summary:'done',diagnostics:null}));
 expect(jobs.briefing('p','private',false)).toEqual([]);
 expect(jobs.briefing('p','other',false)).toEqual([]);
 expect(jobs.list('p','private')[0].notifiedAt).toBeUndefined();
 store.notifications.set('p','private',1,['analysis']);
 expect(jobs.briefing('p','private',true)).toEqual([]);
 expect(jobs.briefing('p','private',false)).toMatchObject([{id}]);
 expect(store.notifications.export('other').notificationPreferences).toEqual([]);
 expect(store.notifications.export('private').notificationPreferences).toHaveLength(1);
 store.eraseAccount('private');expect(jobs.list('p','private')).toEqual([]);
 expect(store.notifications.export('private').notificationPreferences).toEqual([]);
 }finally{store.db.close();}
});
it('aborts uncooperative execution on revocation and shutdown, suppressing late outputs and future work',async()=>{
 const store=new CompanionStore(':memory:'),jobs=new CompanionJobs(store.db);
 try{
 const grant={actor:'u',kind:'local-member' as const,expires:Date.now()+100000};jobs.schedule('p','u','s','sha',Date.now(),grant);
 let finish!:(v:{summary:string;diagnostics:null})=>void,authorized=true;
 const run=jobs.tick(()=>authorized,()=>new Promise(resolve=>{finish=resolve;}));authorized=false;await run;
 finish({summary:'late secret',diagnostics:null});await Promise.resolve();
 expect(jobs.list('p','u')[0]).toMatchObject({status:'failed',analysis:null});
 authorized=true;const second=jobs.schedule('p','u','s','sha',Date.now(),grant);
 const active=jobs.tick(()=>authorized,()=>new Promise(()=>{}));jobs.stop();await active;
 expect(jobs.list('p','u').find(job=>job.id===second.id)?.status).toBe('queued');
 await jobs.tick(()=>true,async()=>{throw new Error('worker started after shutdown');});
 }finally{store.db.close();}
});

it('rejects invalid stored grants and processes the next job without a restart', async () => {
  const store = new CompanionStore(':memory:');
  const jobs = new CompanionJobs(store.db, () => 10);
  try {
    for (const [index, raw] of ['{', 'null', '{"kind":"unknown","actor":"u","expires":1000}'].entries()) {
      const bad = jobs.schedule('p', 'owner', 's', 'bad' + index, 10, { kind:'local-member', actor:'u', expires:1000 });
      store.db.prepare('UPDATE companion_jobs SET grant_json=? WHERE id=?').run(raw, bad.id);
      await jobs.tick(() => { throw new Error('Invalid grant reached authorization'); }, async () => {
        throw new Error('Invalid grant reached execution');
      });
      expect(jobs.list('p', 'owner').find(row => row.id === bad.id)).toMatchObject({
        status:'failed', detail:'Stored task authorization is invalid',
      });
    }
    const good = jobs.schedule('p', 'owner', 's', 'good', 10, { kind:'local-member', actor:'u', expires:1000 });
    await jobs.tick(() => true, async () => ({ summary:'Done', diagnostics:null }));
    expect(jobs.list('p', 'owner').find(row => row.id === good.id)?.status).toBe('complete');
  } finally { store.db.close(); }
});
