import {useState} from 'react';
import {useQuery} from '@tanstack/react-query';
import type {ProjectIntentPolicyView} from '../../../packages/shared/src/intent-policy';
import {api} from './api';
export function ProjectIntentPolicy({base,actor,write,changed}:{base:string;actor:string;write:boolean;changed:()=>Promise<unknown>}){
 const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const query=useQuery({queryKey:['project-intent-policy',base,actor],enabled:open,queryFn:()=>api<ProjectIntentPolicyView>(base+'/intent-policy')});
 const history=useQuery({queryKey:['project-intent-history',base,actor,query.data?.version],enabled:open&&write,queryFn:()=>api<{version:number;at:number;actor:{name:string}}[]>(base+'/intent-policy/history')});
 return <details onToggle={event=>setOpen(event.currentTarget.open)}><summary>Project Intent Contracts</summary>
  <p>Every applicable workspace, organization, project and candidate requirement is enforced together. Changing this project cannot remove inherited requirements. File-preservation contracts and peer-review/check gates still apply.</p>
  {(error||query.error)&&<p role="alert">{error||query.error?.message}</p>}
  {query.data&&<>
   <p>Project policy version {query.data.version}</p>
   {query.data.inherited.map(policy=><section key={policy.scope}><strong>{policy.scope} policy · version {policy.version}</strong><pre className="patch">{JSON.stringify(policy.requirements,null,2)}</pre></section>)}
   {write?<form key={query.data.version} className="form" onSubmit={event=>{
    event.preventDefault();const raw=String(new FormData(event.currentTarget).get('requirements'));
    if(!window.confirm('Replace this project’s requirements for future approvals? Inherited requirements remain enforced.'))return;
    setBusy(true);setError('');void (async()=>{try{await api(base+'/intent-policy','PUT',{version:query.data!.version,requirements:JSON.parse(raw),confirm:true});await changed();}catch(issue){setError((issue as Error).message);}finally{await query.refetch();setBusy(false);}})();
   }}>
    <label>Project requirements (JSON)<textarea name="requirements" rows={8} maxLength={20000} defaultValue={JSON.stringify(query.data.requirements,null,2)}/></label>
    <small>Up to 16 exact rules: case, suite, dependency, no_dependency or export; each has file and name, with optional whenChanged/whenAffected. Example: {JSON.stringify([{kind:'export',file:'src/api.ts',name:'Session'}])}</small>
    <button disabled={busy}>Save project Intent Contracts</button>
   </form>:<pre className="patch">{JSON.stringify(query.data.requirements,null,2)}</pre>}
   {history.error&&<p role="alert">{history.error.message}</p>}
   {!!history.data?.length&&<details><summary>Project policy history</summary>{history.data.map(row=><p key={row.version}>Version {row.version} · {row.actor.name} · {new Date(row.at).toLocaleString()}</p>)}</details>}
  </>}
 </details>;
}
