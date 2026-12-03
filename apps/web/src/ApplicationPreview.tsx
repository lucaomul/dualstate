import type { CSSProperties } from 'react';
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Maximize2, Monitor, RefreshCw, X } from 'lucide-react';
import type { ApplicationPreview as Preview, PreviewRuntimeAvailability } from '../../../packages/shared/src/index';
import { LiveBrowser } from './LiveBrowser';
import { api } from './api';

export interface PreviewTarget { label: string; url: string; revision: string; branch?: string; owner?: string }
const viewports = { desktop: 1280, tablet: 768, phone: 375 } as const;
type Viewport = keyof typeof viewports;

function PreviewFrame({ target, entry, viewport, expanded = false }: { target: PreviewTarget; entry: string; viewport: Viewport; expanded?: boolean }) {
  const [renderReact,setRenderReact]=useState(false);
  const report = useQuery({ queryKey: ['application-preview', target.url, target.revision, entry],
    queryFn: () => api<Preview>(target.url + '/application-preview?entry=' + encodeURIComponent(entry) + '&revision=' + encodeURIComponent(target.revision)),
    staleTime: Infinity });
  const runtime = useQuery({ queryKey: ['preview-runtime', target.url, target.revision],
    queryFn: () => api<PreviewRuntimeAvailability>(target.url + '/application-preview/runtime?revision=' + encodeURIComponent(target.revision)),
    staleTime: Infinity, retry: false });
  const component=useQuery({queryKey:['react-render',target.url,target.revision,runtime.data?.canRenderReact],enabled:renderReact&&!!runtime.data,retry:false,
    queryFn:()=> runtime.data?.canRenderReact ? api<{document:string;entry:string;revision:string}>(target.url+'/react-preview','POST',{revision:target.revision})
    : api<{document:string;entry:string;revision:string}>(target.url+'/react-preview?revision='+target.revision),staleTime:Infinity});
  return <section className={'preview-frame' + (expanded ? ' expanded' : '')} aria-label={target.label + ' preview'}>
    <header><strong>{target.label}</strong><code title={target.revision}>{target.revision.slice(0, 8)}</code>
      <button aria-label={'Refresh ' + target.label + ' preview'} disabled={renderReact ? component.isFetching : report.isFetching} onClick={() => void (renderReact ? component.refetch() : report.refetch())}><RefreshCw size={15} /></button></header>
    {runtime.data?.liveBrowser && <LiveBrowser key={target.url} url={target.url} revision={target.revision}/>}
    {(target.branch || target.owner) && <p className="preview-meta muted">{[target.branch, target.owner].filter(Boolean).join(' · ')}</p>}
    {runtime.data?.reactRendererConfigured && <div className="actions"><button aria-pressed={renderReact} onClick={()=>setRenderReact(!renderReact)}>{renderReact?'Show static HTML':runtime.data.canRenderReact?'Render React component':'View shared React output'}</button>
      </div>}
    {renderReact && (component.isFetching ? <p role="status">{runtime.data?.canRenderReact?'Rendering in the isolated worker…':'Loading shared output…'}</p> : component.error ? <p role="alert">{component.error.message}</p> :
      component.data && <><p>{component.data.entry} · server-rendered at {component.data.revision.slice(0,8)}</p><div className="preview-viewport" tabIndex={0} role="region" aria-label={target.label+' React viewport'}><iframe sandbox="" referrerPolicy="no-referrer" style={{'--viewport-width':viewports[viewport]+'px'} as CSSProperties} title={target.label+' React output'} srcDoc={component.data.document}/></div></>)}
    {!runtime.data?.reactRendererConfigured && runtime.data?.status === 'worker_unavailable' && <p className="notice">{runtime.data.framework} detected. Live execution requires an isolated preview worker.{!runtime.data.lockfile && ' No root npm lockfile was found.'}</p>}
    {!renderReact && report.isPending && <p role="status">Preparing static preview…</p>}
    {!renderReact && report.error && <p role="alert" className="notice error">{report.error.message}</p>}
    {!renderReact && report.data && <>
      <div className="preview-viewport" tabIndex={0} role="region" aria-label={target.label + ' ' + viewport + ' viewport'}>
        <iframe title={target.label + ' application output'} sandbox="" referrerPolicy="no-referrer"
          style={{ '--viewport-width': viewports[viewport] + 'px' } as CSSProperties} srcDoc={report.data.document} />
      </div>
      {report.data.limitations.length > 0 && <details><summary>Preview limitations</summary><ul>
        {report.data.limitations.map(item => <li key={item}>{item}</li>)}
      </ul></details>}
    </>}
  </section>;
}

export default function ApplicationPreview({ current, alternatives = [] }: { current: PreviewTarget; alternatives?: PreviewTarget[] }) {
  const [entry, setEntry] = useState('index.html');
  const [viewport, setViewport] = useState<Viewport>('desktop');
  const [compare, setCompare] = useState('');
  const [expanded, setExpanded] = useState(false);
  const expandedDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (expanded) expandedDialog.current?.showModal();
  }, [expanded]);
  const comparison = alternatives.find(target => target.url === compare);
  const content = <div className={'preview-frames' + (comparison ? ' comparison' : '')}>
    <PreviewFrame target={current} entry={entry} viewport={viewport} expanded={expanded} />{comparison && <PreviewFrame target={comparison} entry={entry} viewport={viewport} expanded={expanded} />}
  </div>;
  return <div className="application-preview">
    <div className="preview-toolbar">
      <div><h2><Monitor size={16} /> Application preview</h2><small>Static HTML, CSS and images · refreshes after commits</small></div>
      <button onClick={() => setExpanded(!expanded)}><Maximize2 size={15} />{expanded ? 'Collapse preview' : 'Expand preview'}</button>
    </div>
    <div className="actions preview-options">
      <label>Viewport<select value={viewport} onChange={event => setViewport(event.target.value as Viewport)}>
        <option value="desktop">Desktop · 1280 px</option><option value="tablet">Tablet · 768 px</option>
        <option value="phone">Phone · 375 px</option>
      </select></label>
      <form className="actions" onSubmit={event => {
        event.preventDefault(); setEntry(String(new FormData(event.currentTarget).get('entry')));
      }}><label>HTML entry<input name="entry" defaultValue={entry} required maxLength={240} /></label><button>Open HTML</button></form>
      {alternatives.length > 0 && <label>Compare with<select value={compare} onChange={event => setCompare(event.target.value)}>
        <option value="">Single preview</option>
        {alternatives.map(target => <option key={target.url} value={target.url}>{target.label}</option>)}
      </select></label>}
    </div>
    {expanded ? <dialog className="preview-overlay" aria-label="Expanded application preview"
      ref={expandedDialog} onClose={() => setExpanded(false)}>
      <button onClick={() => expandedDialog.current?.close()}><X size={16} /> Close expanded preview</button>{content}
    </dialog> : content}
  </div>;
}
