import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {expect,it,vi} from 'vitest';
import {createApi} from './server.ts';

it('reclaims malformed allocations and discards late live start and sync frames while preserving frozen previews',async()=>{
  const root=await mkdtemp(join(tmpdir(),'ds-live-revision-'));
  const api=await createApi({root,token:'admin-credential',liveBroker:{port:10001,token:'l'.repeat(32)}});
  const headers={authorization:'Bearer admin-credential'};
  const call=(method:'POST'|'PUT'|'DELETE',url:string,payload?:object)=>api.inject({method,url,payload,headers});
  try {
    const project=(await call('POST','/api/projects',{name:'Live'})).json();
    const base='/api/projects/'+project.id;
    const state=(await call('POST',base+'/states',{name:'Dev',owner:'Ada'})).json();
    const target=base+'/states/'+state.id;
    let current=state.head;
    const edit=async(content:string)=>{
      const result=await call('PUT',target+'/file',{path:'change.ts',revision:current,content});
      expect(result.statusCode,result.body).toBe(200);
      current=result.json().revision;
    };
    const closed:string[]=[];
    const frame=(revision:string)=>({revision,location:null,update:'initial',width:320,height:240,image:'/9j/AAAA',diagnostics:[],text:'rendered'});
    let mode:'malformed'|'late-start'|'ok'|'late-sync'|'busy'='malformed';
    const allocations:string[]=[];
    vi.spyOn(globalThis,'fetch').mockImplementation(async(input,init)=>{
      const url=new URL(String(input)),revision=url.searchParams.get('revision')!;
      if(init?.method==='DELETE'){closed.push(url.pathname.split('/').at(-1)!);return Response.json({stopped:true});}
      if(url.pathname.endsWith('/sync')){
        if(mode==='busy') return Response.json({code:'busy'},{status:429});
        if(mode==='late-sync') await edit('export const change = 3;');
        return Response.json({frame:frame(revision)});
      }
      const id=randomUUID();allocations.push(id);
      if(mode==='late-start') await edit('export const change = 1;');
      return Response.json({id,expires:Date.now()+180000,frame:mode==='malformed'?null:frame(revision)});
    });
    const start=(path=target,revision=current)=>call('POST',path+'/live-preview',{revision});
    expect((await start()).statusCode).toBe(502);
    mode='late-start';
    expect((await start()).statusCode).toBe(409);
    expect(closed).toEqual(allocations);
    mode='ok';
    const frozen=await start(target+'/checkpoints/'+state.head,state.head);
    expect(frozen.statusCode,frozen.body).toBe(200);
    await call('DELETE',base+'/live-sessions/'+frozen.json().id);
    const previous=current;
    const live=await start();
    expect(live.statusCode,live.body).toBe(200);
    const session=base+'/live-sessions/'+live.json().id;
    await edit('export const change = 2;');
    mode='busy';
    expect((await call('POST',session+'/sync',{previous,revision:current})).statusCode).toBe(429);
    expect(closed).not.toContain(allocations.at(-1));
    mode='late-sync';
    const changed=await call('POST',session+'/sync',{previous,revision:current});
    expect(changed.statusCode,changed.body).toBe(409);
    expect(closed).toEqual(allocations);
    expect((await call('POST',session,{revision:previous,action:{action:'frame'}})).statusCode).toBe(404);
  } finally {vi.restoreAllMocks();await api.close();await rm(root,{recursive:true,force:true});}
});
