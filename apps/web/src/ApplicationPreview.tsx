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
  const [mode, setMode] = useState<'static' | 'react' | 'saved'>('static');
  const [historical, setHistorical] = useState('');
  const projectUrl = target.url.split('/').slice(0, 3).join('/');
  const historyUrl = projectUrl + '/react-preview/saved';
  const history = useQuery({ queryKey: ['retained-renders', projectUrl], retry: false,
    queryFn: () => api<{ renders: { revision: string; expires: number }[] }>(historyUrl) });
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const renderReact = mode !== 'static';
  const report = useQuery({ queryKey: ['application-preview', target.url, target.revision, entry],
    queryFn: () => api<Preview>(target.url + '/application-preview?entry=' + encodeURIComponent(entry) + '&revision=' + encodeURIComponent(target.revision)),
    staleTime: Infinity });
  const runtime = useQuery({ queryKey: ['preview-runtime', target.url, target.revision],
    queryFn: () => api<PreviewRuntimeAvailability>(target.url + '/application-preview/runtime?revision=' + encodeURIComponent(target.revision)),
    staleTime: 30_000, retry: false, placeholderData: previous => previous });
  const available = runtime.isPlaceholderData ? undefined : runtime.data;
  type ReactOutput = { document: string; entry: string; revision: string; expires?: number };
  const reactUrl = target.url + '/react-preview';
  const component = useQuery({
    queryKey: ['react-render', target.url, target.revision, available?.canRenderReact, mode, historical, mode === 'saved' && available?.savedRenderExpires],
    enabled: renderReact && !!available,
    retry: false,
    staleTime: mode === 'saved' ? 0 : Infinity,
    queryFn: () => {
      if (mode === 'saved' && historical) return api<ReactOutput>(historyUrl + '/' + historical);
      if (mode === 'saved') return api<ReactOutput>(reactUrl + '/saved?revision=' + target.revision);
      if (available?.canRenderReact) return api<ReactOutput>(reactUrl, 'POST', { revision: target.revision });
      return api<ReactOutput>(reactUrl + '?revision=' + target.revision);
    },
  });
  const selectedHistory = mode === 'saved' && historical;
  const displayedRevision = selectedHistory || target.revision;
  const expires = mode === 'saved' ? component.data?.expires : undefined;
  useEffect(() => {
    if (!expires) return;
    const timer = window.setTimeout(() => {
      setMode('static');
      setMessage('Saved render expired.');
    }, Math.max(0, expires - Date.now()));
    return () => clearTimeout(timer);
  }, [expires]);
  async function retain(method: 'POST' | 'DELETE') {
    if (method === 'DELETE' && !window.confirm('Remove this saved render for everyone in this project?')) return;
    setSaving(true);
    setMessage('');
    try {
      if (method === 'DELETE' && selectedHistory) await api(historyUrl + '/' + selectedHistory, method);
      else await api(reactUrl + '/saved', method, { revision: target.revision });
      if (method === 'DELETE') setMode('static');
      await Promise.all([runtime.refetch(), history.refetch()]);
      setMessage(method === 'DELETE' ? 'Saved render removed.' : 'Render saved.');
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setSaving(false);
    }
  }
  return <section className={'preview-frame' + (expanded ? ' expanded' : '')} aria-label={target.label + ' preview'}>
    <header><strong>{target.label}</strong><code title={displayedRevision}>{displayedRevision.slice(0, 8)}</code>
      <button aria-label={'Refresh ' + target.label + ' preview'} disabled={renderReact ? component.isFetching : report.isFetching} onClick={() => void (renderReact ? component.refetch() : report.refetch())}><RefreshCw size={15} /></button></header>
    {runtime.data?.liveBrowser && <LiveBrowser key={target.url} url={target.url} revision={target.revision} dailyLimit={runtime.data.liveStartsPerDay}/>}
    {(target.branch || target.owner) && <p className="preview-meta muted">{[target.branch, target.owner].filter(Boolean).join(' · ')}</p>}
    <div className="actions">
      {!!history.data?.renders.length && <label>Retained project revisions<select value={mode === 'saved' ? historical : ''} onChange={event => {
        setHistorical(event.target.value); setMode(event.target.value ? 'saved' : 'static');
      }}><option value="">Select a saved revision</option>{history.data.renders.map(row =>
        <option key={row.revision} value={row.revision}>{row.revision.slice(0, 12)} · expires {new Date(row.expires).toLocaleString()}</option>
      )}</select></label>}
      {available?.reactRendererConfigured && <button aria-pressed={mode === 'react'}
        onClick={() => setMode(mode === 'react' ? 'static' : 'react')}>
        {mode === 'react' ? 'Show static HTML' : available.canRenderReact ? 'Render React component' : 'View shared React output'}
      </button>}
      {available?.savedRenderExpires && <>
        <button aria-pressed={mode === 'saved' && !historical} onClick={() => { setHistorical(''); setMode(mode === 'saved' && !historical ? 'static' : 'saved'); }}>
          {mode === 'saved' && !historical ? 'Close saved render' : 'View saved render'} · expires {new Date(available.savedRenderExpires).toLocaleDateString()}
        </button>
      </>}
      {(available?.savedRenderExpires || selectedHistory) && available?.canRemoveSavedRender &&
        <button disabled={saving} onClick={() => void retain('DELETE')}>Remove saved render</button>}
      {mode === 'react' && component.data && available?.canRenderReact && <button disabled={saving} onClick={() => void retain('POST')}>
        {available.savedRenderExpires ? 'Renew saved render' : 'Save this render for seven days'}
      </button>}
    </div>
    {message && <p role="status">{message}</p>}
    {renderReact && (component.isFetching ? <p role="status">{mode === 'saved' ? 'Loading saved render…' : available?.canRenderReact ? 'Rendering in the isolated worker…' : 'Loading shared output…'}</p> : component.error ? <p role="alert">{component.error.message}</p> :
      component.data && (!expires || expires > Date.now()) && <><p>{component.data.entry} · server-rendered at {component.data.revision.slice(0,8)}</p><div className="preview-viewport" tabIndex={0} role="region" aria-label={target.label+' React viewport'}><iframe sandbox="" referrerPolicy="no-referrer" style={{'--viewport-width':viewports[viewport]+'px'} as CSSProperties} title={target.label+' React output'} srcDoc={component.data.document}/></div></>)}
    {!available?.reactRendererConfigured && available?.status === 'worker_unavailable' && <p className="notice">{available.framework} detected. Live execution requires an isolated preview worker.{!available.lockfile && ' No root npm lockfile was found.'}</p>}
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

export default function ApplicationPreview({ current, alternatives = [], initialComparison = '' }: {
  current: PreviewTarget; alternatives?: PreviewTarget[]; initialComparison?: string;
}) {
  const [entry, setEntry] = useState('index.html');
  const [viewport, setViewport] = useState<Viewport>('desktop');
  const [compare, setCompare] = useState(initialComparison);
  const [expanded, setExpanded] = useState(false);
  const expandedDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (expanded) expandedDialog.current?.showModal();
  }, [expanded]);
  const comparison = alternatives.find(target => target.url === compare);
  const content = <div className={'preview-frames' + (comparison ? ' comparison' : '')}>
    <PreviewFrame key={current.url} target={current} entry={entry} viewport={viewport} expanded={expanded} />{comparison && <PreviewFrame key={comparison.url} target={comparison} entry={entry} viewport={viewport} expanded={expanded} />}
  </div>;
  return <div className="application-preview">
    <div className="preview-toolbar">
      <div><h2><Monitor size={16} /> Application preview</h2><small>Committed output · interactive runtime when available</small></div>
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
