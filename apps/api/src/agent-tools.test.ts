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
