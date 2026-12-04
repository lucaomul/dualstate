import {useState} from 'react';
import {useQuery} from '@tanstack/react-query';
import type {CompanionJob,CompanionNotificationPolicy} from '../../../packages/shared/src/companion';
import {api} from './api';
export function TaskNotifications({url,actor,busy,act}:{url:string;actor:string;busy:boolean;act:(fn:()=>Promise<unknown>)=>Promise<void>}){
  const policy=useQuery({queryKey:['pip-notifications',url,actor],queryFn:()=>api<CompanionNotificationPolicy>(url+'/notifications')});
  return <details><summary>Scheduled result notifications</summary>
    <p>These private inbox choices hold muted results for later. Pause or cancel tasks separately to stop work. Quiet hours and snooze still apply.</p>
    {policy.error&&<p role="alert">{policy.error.message}</p>}
    {policy.data&&<form key={policy.data.version} className="form" onSubmit={event=>{event.preventDefault();const form=new FormData(event.currentTarget);void act(async()=>{try{return await api(url+'/notifications','PUT',{version:policy.data!.version,enabledKinds:form.getAll('kind')});}finally{await policy.refetch();}});}}>
      {(['analysis','candidate_check','candidate_review'] as const).map(kind=><label key={kind} className="checkbox"><input name="kind" type="checkbox" value={kind} defaultChecked={policy.data!.enabledKinds.includes(kind)}/>{kind.replaceAll('_',' ')} results</label>)}
      <button disabled={busy}>Save result notifications</button>
    </form>}
  </details>;
}
export function TaskOperations({job,url,actor,busy,act}:{job:CompanionJob;url:string;actor:string;busy:boolean;act:(fn:()=>Promise<unknown>)=>Promise<void>}){
  const [open,setOpen]=useState(false);
  const history=useQuery({queryKey:['pip-job-history',url,actor,job.id,job.updated],enabled:open,queryFn:()=>api<{at:number;status:string}[]>(url+'/jobs/'+job.id+'/history')});
  const pending=['queued','running','paused'].includes(job.status);
  return <>
    <small>{job.team?'Team '+job.team:'Project scope'} · {job.attempts}/3 attempts{job.authorizationExpires&&' · Authorization until '+new Date(job.authorizationExpires).toLocaleString()}</small>
    {['failed','cancelled'].includes(job.status)&&job.attempts<3&&(!job.series||job.seriesStatus==='active')&&<button disabled={busy} onClick={()=>void act(()=>api(url+'/jobs/'+job.id+'/retry','POST',{revision:job.revision,confirm:true}))}>Retry this revision</button>}
    {job.series&&pending&&<div className="actions">
      <button disabled={busy} onClick={()=>void act(()=>api(url+'/jobs/series/'+job.series,'POST',{revision:job.revision,action:job.seriesStatus==='paused'?'resume':'pause',confirm:true}))}>{job.seriesStatus==='paused'?'Resume remaining series':'Pause remaining series'}</button>
      <button disabled={busy} onClick={()=>void act(()=>api(url+'/jobs/series/'+job.series,'POST',{revision:job.revision,action:'cancel',confirm:true}))}>Cancel remaining series</button>
    </div>}
    <details onToggle={event=>setOpen(event.currentTarget.open)}><summary>Task execution history</summary>
      {history.error?<p role="alert">{history.error.message}</p>:history.data?.map((row,index)=><p key={index}>{new Date(row.at).toLocaleString()} · {row.status.replaceAll('_',' ')}</p>)}
    </details>
  </>;
}
