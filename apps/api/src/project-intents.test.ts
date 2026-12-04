import {randomBytes} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {expect,it} from 'vitest';
import {createApi} from './server.ts';
import type {TestIntent,TestIntentResult} from '../../../packages/shared/src/intent-policy.ts';

async function fixture(){
 const root=await mkdtemp(join(tmpdir(),'ds-project-intents-')),token=randomBytes(32).toString('hex');
 const mandatory:TestIntent[]=[{kind:'export',file:'src/api.ts',name:'Session'}];
 let api=await createApi({root,token,requiredTestIntents:mandatory});
 async function call(credential:string,method:'GET'|'POST'|'PUT',path:string,payload?:object,status=200){const res=await api.inject({method,url:'/api'+path,headers:{authorization:'Bearer '+credential},payload});expect(res.statusCode,res.body).toBe(status);return res.json();}
 const starter=await call(token,'POST','/projects',{name:'Identities'});
 const owner=await call(token,'POST','/projects/'+starter.id+'/members',{name:'Owner',role:'reader'});
 const editor=await call(token,'POST','/projects/'+starter.id+'/members',{name:'Contributor',role:'reader'});
 const org='/organizations/'+(await call(owner.token,'POST','/organizations',{name:'Contracts'})).id;
 const invite=await call(owner.token,'POST',org+'/invitations');await call(editor.token,'POST','/organizations/join',{code:invite.code});
 const p=await call(owner.token,'POST',org+'/projects',{name:'API'}),base='/projects/'+p.id;
 for(const [member,role] of [[owner,'maintainer'],[editor,'contributor']] as const){
  const team=org+'/teams/'+(await call(owner.token,'POST',org+'/teams',{name:role})).id;
  await call(owner.token,'PUT',team+'/members',{actor:member.member.id,enabled:true});await call(owner.token,'PUT',team+'/projects/'+p.id,{role});
 }
 const state=await call(owner.token,'POST',base+'/states',{name:'API contract',owner:'Owner'});
 const saved=await call(owner.token,'PUT',base+'/states/'+state.id+'/file',{path:'src/api.ts',revision:state.head,content:'export interface Session {name: string}\nexport const version=1;'});
 const candidate=await call(owner.token,'POST',base+'/integrations',{states:[state.id]});
 const url=base+'/integrations/'+candidate.id;
 return {root,token,owner:owner.token,editor:editor.token,org,base,p,candidate,url,call,mandatory,state,saved,
  restart:async()=>{await api.close();api=await createApi({root,token,requiredTestIntents:[{kind:'export',file:'src/api.ts',name:'Session'}]});},
  restartWith:async(requirements:TestIntent[])=>{await api.close();api=await createApi({root,token,requiredTestIntents:requirements});},
  close:async()=>{await api.close();await rm(root,{recursive:true,force:true});}};
}
it('inherits all four scopes, denies privilege escalation and stale policy writes, and persists policy/audit',async()=>{
 const f=await fixture(),{call,owner,editor,org,base,url,candidate}=f;
 try{
 const project={kind:'export',file:'src/api.ts',name:'version'};
 const organization={kind:'no_dependency',file:'src/api.ts',name:'secrets.ts'};
 await call(owner,'PUT',org+'/intent-policy',{version:0,paths:[],tests:[organization],confirm:true});
 const change={version:0,requirements:[project],confirm:true};
 await call(editor,'PUT',base+'/intent-policy',change,403);
 await call(editor,'GET',base+'/intent-policy/history',undefined,403);
 await call(owner,'PUT',base+'/intent-policy',{...change,requirements:[project,project]},422);
 await call(owner,'PUT',base+'/intent-policy',{...change,requirements:[{...project,file:'../api.ts'}]},400);
 expect(await call(owner,'PUT',base+'/intent-policy',change)).toMatchObject({version:1,requirements:[project],inherited:[{scope:'workspace'},{scope:'organization'}]});
 await call(owner,'PUT',base+'/intent-policy',change,409);
 await call(owner,'POST',url+'/test-intents',{candidate:candidate.candidate,requirement:project,confirm:true});
 const before=(await call(owner,'GET',url+'/checks')).testIntents;
 expect(new Set(before.results.map((item:TestIntentResult)=>item.scope))).toEqual(new Set(['workspace','organization','project','candidate']));
 expect(before.results.every((item:TestIntentResult)=>item.status==='passed')).toBe(true);
 await call(owner,'PUT',base+'/intent-policy',{version:1,requirements:[{...project,name:'Missing'}],confirm:true});
 await call(owner,'POST',url+'/approve',{candidate:candidate.candidate,testIntentFingerprint:before.fingerprint},409);
 const missing=(await call(owner,'GET',url+'/checks')).testIntents;
 expect(missing.results).toContainEqual(expect.objectContaining({scope:'project',status:'missing'}));
 await call(owner,'POST',url+'/approve',{candidate:candidate.candidate,testIntentFingerprint:missing.fingerprint},409);
 await f.restart();
 expect((await call(editor,'GET',base+'/intent-policy')).version).toBe(2);
 expect(await call(owner,'GET',base+'/intent-policy/history')).toMatchObject([{version:2,requirements:[{name:'Missing'}]},{version:1,actor:{name:'Owner'}}]);
 await call(owner,'PUT',base+'/intent-policy',{version:2,requirements:[],confirm:true});
 const current=(await call(owner,'GET',url+'/checks')).testIntents;
 expect(current.fingerprint).not.toBe(before.fingerprint);
 await call(owner,'POST',url+'/approve',{candidate:candidate.candidate,testIntentFingerprint:before.fingerprint},409);
 await call(owner,'POST',url+'/approve',{candidate:candidate.candidate,testIntentFingerprint:current.fingerprint});
 const frozen=(await call(owner,'GET',url+'/passport')).testIntents;
 await call(owner,'PUT',org+'/intent-policy',{version:1,paths:[],tests:[{...project,name:'Later'}],confirm:true});
 await call(owner,'PUT',base+'/intent-policy',{version:3,requirements:[{...project,name:'Later'}],confirm:true});
 expect((await call(owner,'GET',url+'/passport')).testIntents).toEqual(frozen);
 expect(frozen.results.every((item:TestIntentResult)=>item.status==='passed')).toBe(true);
 }finally{await f.close();}
},30000);
it('cannot clear parent requirements through project/candidate edits and snapshots immutable operator configuration',async()=>{
 const f=await fixture(),{call,owner,org,base,url,candidate}=f;
 try{
 f.mandatory[0].name='Model supplied replacement';
 expect((await call(owner,'GET',url+'/checks')).testIntents.results[0].requirement.name).toBe('Session');
 const missing={kind:'export' as const,file:'src/api.ts',name:'OrganizationRequired'};
 await call(owner,'PUT',org+'/intent-policy',{version:0,paths:[],tests:[missing],confirm:true});
 await call(owner,'PUT',base+'/intent-policy',{version:0,requirements:[{...missing,name:'Child'}],confirm:true});
 await call(owner,'PUT',base+'/intent-policy',{version:1,requirements:[],confirm:true});
 const before=(await call(owner,'GET',url+'/checks')).testIntents;
 await call(owner,'PUT',url+'/test-intents',{candidate:candidate.candidate,requirements:[],fingerprint:before.fingerprint,confirm:true});
 const after=(await call(owner,'GET',url+'/checks')).testIntents;
 expect(after.results).toMatchObject([{scope:'workspace',status:'passed'},{scope:'organization',status:'missing'}]);
 await call(owner,'POST',url+'/approve',{candidate:candidate.candidate,testIntentFingerprint:after.fingerprint},409);
 await call(owner,'PUT',org+'/intent-policy',{version:1,paths:[],tests:[],confirm:true});
 const old=(await call(owner,'GET',url+'/checks')).testIntents;
 await f.restartWith([{...missing,name:'OperatorRequired'}]);
 const changed=(await call(owner,'GET',url+'/checks')).testIntents;
 expect(changed.fingerprint).not.toBe(old.fingerprint);
 expect(changed.results).toMatchObject([{scope:'workspace',status:'missing'}]);
 await call(owner,'POST',url+'/approve',{candidate:candidate.candidate,testIntentFingerprint:old.fingerprint},409);
 await call(owner,'POST',url+'/approve',{candidate:candidate.candidate,testIntentFingerprint:changed.fingerprint},409);
 expect((await call(owner,'GET',base)).stable).toBe(f.p.stable);
 }finally{await f.close();}
},30000);
it('uses atomic compare-and-swap for concurrent policy replacements',async()=>{
 const f=await fixture(),{owner,base}=f;
 try{
 // Exercise the shared project mutation fence: only one concurrent version-zero edit may commit.
 const {Workspace}=await import('./workspace.ts');
 const workspace=new Workspace(f.root,join(f.root,'workspace.sqlite'));
 try{
 const actor={id:'trusted-maintainer',name:'Maintainer'},rule={kind:'export' as const,file:'src/api.ts',name:'Session'};
 const results=await Promise.allSettled([workspace.setProjectIntentPolicy(f.p.id,0,[rule],actor,()=>{}),workspace.setProjectIntentPolicy(f.p.id,0,[{...rule,name:'version'}],actor,()=>{})]);
 expect(results.filter(result=>result.status==='fulfilled')).toHaveLength(1);
 expect(workspace.projectIntentPolicy(f.p.id).version).toBe(1);
 expect(()=>workspace.projectIntentPolicy('missing')).toThrow('not found');
 await expect(workspace.setProjectIntentPolicy(f.p.id,1,[],actor,()=>{throw new Error('revoked');})).rejects.toThrow('revoked');
 expect((await f.call(owner,'GET',base+'/intent-policy')).version).toBe(1);
 }finally{workspace.close();}
 }finally{await f.close();}
},30000);
