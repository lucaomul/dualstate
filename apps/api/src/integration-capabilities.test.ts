import { mkdtemp,rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect,it } from 'vitest';
import { IntegrationCapabilities,builtinIntegrationCapabilities } from './integration-capabilities.ts';
import { createApi } from './server.ts';

it('requires trusted unique capability registration and confirmation for mutating operations',()=>{
  const r=new IntegrationCapabilities();
  const op={id:'read',role:'reader' as const,readOnly:true,requiresConfirmation:false,revisionBound:true as const};
  r.register('fixture',1,[op],()=>true);
  expect(()=>r.register('fixture',1,[op],()=>true)).toThrow('Duplicate');
  expect(()=>r.register('bad',1,[{...op,readOnly:false}],()=>true)).toThrow();
  expect(()=>r.register('duplicate-ops',1,[op,op],()=>true)).toThrow();
  const built=builtinIntegrationCapabilities();
  const reader=built.catalog({project:'p',actor:'a',role:'reader',connections:new Set(['github','vercel'])});
  expect(reader.find(p=>p.provider==='github')!.operations.every(o=>!o.available)).toBe(true);
  expect(reader.find(p=>p.provider==='vercel')!.operations[0].available).toBe(true);
  expect(built.catalog({project:'p',actor:'a',role:'maintainer',connections:new Set(['github'])})[0].operations.find(o=>o.id==='publish_candidate')?.available).toBe(false);
  expect(built.catalog({project:'p',actor:'a',role:'maintainer',connections:new Set(['github','github_publish'])})[0].operations.find(o=>o.id==='publish_candidate')?.available).toBe(true);
  expect(built.catalog({project:'p',actor:'a',role:'maintainer',connections:new Set()}).every(p=>p.operations.every(o=>!o.available))).toBe(true);
});
it('derives catalog authority from the current project session and never treats discovery as upstream verification',async()=>{
  const root=await mkdtemp(join(tmpdir(),'ds-integration-catalog-')),token='catalog-administrator-token-fixture';
  const app=await createApi({root,token});
  const call=async(method:'GET'|'POST',url:string,payload?:object,credential=token,status=200)=>{const r=await app.inject({method,url:'/api'+url,payload,headers:{authorization:'Bearer '+credential}});expect(r.statusCode,r.body).toBe(status);return r.json();};
  try {
    const p=await call('POST','/projects',{name:'Capabilities'}),path='/projects/'+p.id;
    const reader=await call('POST',path+'/members',{name:'Reader',role:'reader'});
    const outside=await call('POST','/projects',{name:'Outside'}),stranger=await call('POST','/projects/'+outside.id+'/members',{name:'Stranger',role:'reader'});
    const response=await call('GET',path+'/integration-capabilities?role=maintainer&connections=github',undefined,reader.token);
    expect(response).toMatchObject({version:1,upstreamValidation:'not-implied',authorization:'current-server-policy'});
    expect(response.adapters.every((a:{operations:{available:boolean}[]})=>a.operations.every(o=>!o.available))).toBe(true);
    await call('GET',path+'/integration-capabilities',undefined,stranger.token,404);
    await call('POST',path+'/integration-capabilities',{provider:'shell'},token,404);
  }finally{await app.close();await rm(root,{recursive:true,force:true});}
});
