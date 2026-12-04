import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { BuilderControls, BuilderToolReceipt } from '../../../packages/shared/src/builder';
import { api } from './api';

export function BuilderOptions({provider,state,controls}:{provider:string;state:string;controls?:BuilderControls}) {
  const [paths,setPaths]=useState('');
  const files=useQuery({queryKey:['agent-source-paths',state],queryFn:()=>api<string[]>(state+'/files')});
  const caps=useQuery({queryKey:['builder-control-capabilities',provider],queryFn:()=>api<{controls:{temperature:{maximum:number};reasoningEffort?:string[]}}>('/builder/providers/'+provider+'/capabilities')});
  return <details>
    <summary>Model controls and read-only skills</summary>
    {caps.error&&<p role="alert">{caps.error.message}</p>}
    <label>Maximum output tokens (optional)<input name="maximumTokens" type="number" min={128} max={8192} placeholder="2048" defaultValue={controls?.maxOutputTokens}/></label>
    <label>Temperature (optional)<input name="temperature" type="number" min={0} max={caps.data?.controls.temperature.maximum??1} step="any" defaultValue={controls?.temperature}/></label>
    {caps.data?.controls.reasoningEffort&&<label>Reasoning effort (optional)<select name="reasoningEffort" defaultValue={controls?.reasoningEffort??''}>
      <option value="">Provider default</option>{caps.data.controls.reasoningEffort.map(value=><option key={value}>{value}</option>)}
    </select></label>}
    <p>Available controls vary by model; the provider may reject an unsupported option.</p>
    <fieldset>
      <legend>Explicit read-only permission for this request</legend>
      <label className="checkbox"><input name="allowTools" type="checkbox"/>Allow the selected read actions on these paths for this request</label>
      <label>Choose a source path<select value="" onChange={event=>{if(event.target.value)setPaths(value=>[...new Set([...value.split('\n').filter(Boolean),event.target.value])].slice(0,12).join('\n'));}}>
        <option value="">Add an available path</option>{files.data?.map(path=><option key={path}>{path}</option>)}
      </select></label>
      {files.error&&<p role="alert">{files.error.message}</p>}
      <label>Allowed tool paths, one per line<textarea name="toolPaths" rows={3} maxLength={2900} value={paths} onChange={event=>setPaths(event.target.value)}/></label>
      {[['read_source','Read selected files'],['list_selected_paths','List selected paths'],['read_source_range','Read selected line ranges'],['search_source','Search selected files']].map(([value,label],i)=><label className="checkbox" key={value}>
        <input type="checkbox" name="toolSkills" value={value} defaultChecked={i<2}/>{label}
      </label>)}
      <label>Maximum tool calls<input name="toolCalls" type="number" min={1} max={8} defaultValue={4}/></label>
      <p>Up to twelve selected paths, five minutes, and eight read calls. A moved revision, revoked access, cancellation or restart ends permission. Retrying requires a fresh grant. Tools cannot modify files, run commands or publish changes.</p>
    </fieldset>
  </details>;
}

export function BuilderToolHistory({endpoint}:{endpoint:string}) {
  const [opened,setOpened]=useState(false);
  const history=useQuery({queryKey:['builder-tool-history',endpoint],enabled:opened,queryFn:()=>api<{receipts:BuilderToolReceipt[];retentionDays:number}>(endpoint),refetchInterval:opened?2000:false});
  return <details onToggle={event=>setOpened(event.currentTarget.open)}><summary>Read-only tool execution history</summary>
    {history.error&&<p role="alert">{history.error.message}</p>}
    {history.data?.receipts.length===0&&<p>No retained execution records. Results expire after thirty days or the shared record cap.</p>}
    {history.data?.receipts.map(receipt=><article key={receipt.id}>
      <strong>{receipt.name}</strong> · {receipt.status} · <code>{receipt.revision.slice(0,8)}</code>
      {receipt.error&&<p>Execution stopped: {receipt.error}</p>}
      <details><summary>Granted read and result</summary><pre>{JSON.stringify({arguments:receipt.arguments,result:receipt.result},null,2)}</pre></details>
      {receipt.sha256&&<p>Result digest <code>{receipt.sha256}</code></p>}
    </article>)}
  </details>;
}
