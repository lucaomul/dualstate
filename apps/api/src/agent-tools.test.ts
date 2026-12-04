import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createApi } from './server.ts';

it('pins human-issued tools to actor, state, paths and bounded calls without source writes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ds-agent-tools-'));
  const admin = 'agent-tools-administrator-fixture';
  const api = await createApi({ root, token: admin });
  async function call(token: string, method: 'GET'|'POST'|'PUT'|'PATCH', url: string, payload?: object, status = 200) {
    const r = await api.inject({method, url:'/api'+url, payload, headers:{authorization:'Bearer '+token}});
    expect(r.statusCode,r.body).toBe(status); return r.json();
  }
  try {
    const project = await call(admin,'POST','/projects',{name:'Tool permissions', files:[{path:'app.ts',content:'export const value = 1;'}]});
    const base='/projects/'+project.id;
    const reader=await call(admin,'POST',base+'/members',{name:'Reader',role:'reader'});
    const peer=await call(admin,'POST',base+'/members',{name:'Peer',role:'reader'});
    const state=await call(admin,'POST',base+'/states',{name:'Working',owner:'Engineer'});
    const path=base+'/states/'+state.id+'/agent-tools';
    const spec={revision:state.head,paths:['app.ts'],tools:['read_source'],calls:1,confirm:true};
    await call(reader.token,'POST',path+'/grants',{...spec,confirm:false},400);
    await call(reader.token,'POST',path+'/grants',{...spec,tools:['shell']},400);
    const grant=await call(reader.token,'POST',path+'/grants',spec);
    const execute={token:grant.token,tool:'read_source',path:'app.ts'};
    await call(peer.token,'POST',path+'/execute',execute,404);
    await call(reader.token,'POST',path+'/execute',{...execute,path:'secret.ts'},403);
    await call(reader.token,'POST',path+'/execute',{...execute,path:'../app.ts'},400);
    const first=await call(reader.token,'POST',path+'/execute',execute);
    expect(first).toMatchObject({revision:state.head,remaining:0,result:{content:'export const value = 1;'}});
    await call(reader.token,'POST',path+'/execute',execute,429);
    const second=await call(reader.token,'POST',path+'/grants',{...spec,tools:['list_selected_paths']});
    expect(await call(reader.token,'POST',path+'/execute',{token:second.token,tool:'list_selected_paths'})).toMatchObject({result:{paths:['app.ts']}});
    const revoked=await call(reader.token,'POST',path+'/grants',spec);
    await call(reader.token,'POST',path+'/revoke',{token:revoked.token});
    await call(reader.token,'POST',path+'/execute',{...execute,token:revoked.token},404);
    const stale=await call(reader.token,'POST',path+'/grants',spec);
    await call(admin,'PUT',base+'/states/'+state.id+'/file',{path:'app.ts',content:'export const value = 2;',revision:state.head});
    await call(reader.token,'POST',path+'/execute',{...execute,token:stale.token},409);
    await call(reader.token,'POST',path+'/grants',spec,409);
    await call(admin,'PATCH',base+'/members/'+reader.member.id,{role:null});
    await call(reader.token,'POST',path+'/execute',execute,404);
  } finally { await api.close(); await rm(root,{recursive:true,force:true}); }
});

it('expires grants and rejects results revoked while an asynchronous read is pending', async () => {
  const {default:Fastify}=await import('fastify');
  const {agentToolRoutes}=await import('./agent-tools.ts');
  const {randomUUID}=await import('node:crypto');
  const api=Fastify();
  let now=0;
  const actor=randomUUID(), project=randomUUID(), state=randomUUID(), revision='a'.repeat(40);
  let release: (()=>void)|undefined;
  const workspace={sourceRevision:async()=>revision,file:async()=>{await new Promise<void>(r=>{release=r;});return {path:'app.ts',content:'private',revision};}};
  api.decorateRequest('access',null);
  api.addHook('preHandler',async req=>{req.access={actor:{id:actor}} as NonNullable<typeof req.access>;});
  agentToolRoutes(api,workspace as unknown as import('./workspace.ts').Workspace,()=>{},()=>now);
  const root='/api/projects/'+project+'/states/'+state+'/agent-tools';
  const grant=async()=> (await api.inject({method:'POST',url:root+'/grants',payload:{revision,paths:['app.ts'],tools:['read_source'],calls:1,confirm:true}})).json();
  try {
    const expired=await grant(); now=300_001;
    expect((await api.inject({method:'POST',url:root+'/execute',payload:{token:expired.token,tool:'read_source',path:'app.ts'}})).statusCode).toBe(404);
    const active=await grant();
    const pending=api.inject({method:'POST',url:root+'/execute',payload:{token:active.token,tool:'read_source',path:'app.ts'}}).then(r=>r);
    await expect.poll(()=>!!release).toBe(true);
    expect((await api.inject({method:'POST',url:root+'/execute',payload:{token:active.token,tool:'read_source',path:'app.ts'}})).statusCode).toBe(429);
    expect((await api.inject({method:'POST',url:root+'/revoke',payload:{token:active.token}})).statusCode).toBe(200);
    release!();
    const response=await pending;
    expect(response.statusCode).toBe(404); expect(response.body).not.toContain('private');
  } finally {await api.close();}
});

it('bounds literal search and ranged reads to explicitly selected source paths',async()=>{
  const root=await mkdtemp(join(tmpdir(),'ds-agent-navigation-')),token='agent-navigation-administrator-fixture';
  const api=await createApi({root,token});
  const call=async(method:'GET'|'POST',path:string,payload?:object,status=200)=>{const r=await api.inject({method,url:'/api'+path,payload,headers:{authorization:'Bearer '+token}});expect(r.statusCode,r.body).toBe(status);return r.json();};
  try {
    const p=await call('POST','/projects',{name:'Approved context',files:[{path:'app.ts',content:'first\nmatch visible\nthird\nfourth'},{path:'private.ts',content:'match PRIVATE'}]});
    const state=await call('POST','/projects/'+p.id+'/states',{name:'Working',owner:'Engineer'});
    const base='/projects/'+p.id+'/states/'+state.id+'/agent-tools';
    const grant=await call('POST',base+'/grants',{revision:state.head,paths:['app.ts'],tools:['search_source','read_source_range'],calls:8,confirm:true});
    const execute=(tool:string,args:unknown,status=200)=>call('POST',base+'/execute',{token:grant.token,tool,arguments:args},status);
    expect(await execute('search_source',{query:'match'})).toMatchObject({result:{matches:[{path:'app.ts',line:2,text:'match visible'}],truncated:false}});
    expect(await execute('read_source_range',{path:'app.ts',start:2,end:3})).toMatchObject({revision:state.head,result:{content:'match visible\nthird',start:2,end:3}});
    expect(await execute('search_source',{query:'(a+)+$'})).toMatchObject({result:{matches:[]}});
    await execute('read_source_range',{path:'private.ts',start:1,end:1},403);
    await execute('read_source_range',{path:'../private.ts',start:1,end:1},400);
    await execute('read_source_range',{path:'app.ts',start:1,end:201},400);
    await execute('read_source_range',{path:'app.ts',start:200,end:200},416);
    await execute('search_source',{query:'x'.repeat(81)},400);
    await execute('read_source',{path:'app.ts'},403);
    await execute('search_source',null,400);
  }finally{await api.close();await rm(root,{recursive:true,force:true});}
});

it('cancels a native source read even when the underlying read has not settled',async()=>{
  const {default:Fastify}=await import('fastify');const {agentToolRoutes}=await import('./agent-tools.ts');const {randomUUID}=await import('node:crypto');
  const api=Fastify(),actor=randomUUID(),project=randomUUID(),state=randomUUID(),revision='b'.repeat(40);
  let release:((value:{path:string;content:string;revision:string})=>void)|undefined;
  api.decorateRequest('access',null);api.addHook('preHandler',async req=>{req.access={actor:{id:actor}} as NonNullable<typeof req.access>;});
  const service=agentToolRoutes(api,{sourceRevision:async()=>revision,file:async()=>new Promise(resolve=>{release=resolve;})} as unknown as import('./workspace.ts').Workspace,()=>{});
  try {
    const issued=(await api.inject({method:'POST',url:'/api/projects/'+project+'/states/'+state+'/agent-tools/grants',payload:{revision,paths:['app.ts'],tools:['read_source'],calls:1,confirm:true}})).json();
    const req={access:{actor:{id:actor}}} as import('fastify').FastifyRequest;
    const runtime=await service.prepare(req,project,state,revision,issued.token),abort=new AbortController();
    const operation=runtime.execute('read_source',{path:'app.ts'},abort.signal);
    await expect.poll(()=>!!release).toBe(true);abort.abort(new Error('Cancelled by the user'));
    await expect(operation).rejects.toThrow('Cancelled by the user');release!({path:'app.ts',content:'late private output',revision});runtime.release();
  }finally{await api.close();}
});
