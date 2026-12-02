import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Maximize2, Monitor, RefreshCw, X } from 'lucide-react';
import type { ApplicationPreview as Preview } from '../../../packages/shared/src/index';
import { api } from './api';

export interface PreviewTarget { label: string; url: string; revision: string }
function PreviewFrame({ target, entry, expanded = false }: { target: PreviewTarget; entry: string; expanded?: boolean }) {
  const report = useQuery({ queryKey: ['application-preview', target.url, target.revision, entry],
    queryFn: () => api<Preview>(target.url + '/application-preview?entry=' + encodeURIComponent(entry)),
    staleTime: Infinity });
  return <section className={'preview-frame' + (expanded ? ' expanded' : '')} aria-label={target.label + ' preview'}>
    <header><strong>{target.label}</strong><code>{report.data?.revision.slice(0, 8) ?? target.revision.slice(0, 8)}</code>
      <button aria-label={'Refresh ' + target.label + ' preview'} disabled={report.isFetching} onClick={() => void report.refetch()}><RefreshCw size={15} /></button></header>
    {report.isPending && <p role="status">Preparing static preview…</p>}
    {report.error && <p role="alert" className="notice error">{report.error.message}</p>}
    {report.data && <>
      <iframe title={target.label + ' application output'} sandbox="" referrerPolicy="no-referrer" srcDoc={report.data.document} />
      {report.data.limitations.length > 0 && <details><summary>Preview limitations</summary><ul>
        {report.data.limitations.map(item => <li key={item}>{item}</li>)}
      </ul></details>}
    </>}
  </section>;
}

export default function ApplicationPreview({ current, alternatives = [] }: { current: PreviewTarget; alternatives?: PreviewTarget[] }) {
  const [entry, setEntry] = useState('index.html');
  const [compare, setCompare] = useState('');
  const [expanded, setExpanded] = useState(false);
  const expandedDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (expanded) expandedDialog.current?.showModal();
  }, [expanded]);
  const comparison = alternatives.find(target => target.url === compare);
  const content = <div className={'preview-frames' + (comparison ? ' comparison' : '')}>
    <PreviewFrame target={current} entry={entry} expanded={expanded} />{comparison && <PreviewFrame target={comparison} entry={entry} expanded={expanded} />}
  </div>;
  return <div className="application-preview">
    <div className="preview-toolbar">
      <div><h2><Monitor size={16} /> Application preview</h2><small>Committed HTML, CSS and images · updates after file commits</small></div>
      <button onClick={() => setExpanded(!expanded)}><Maximize2 size={15} />{expanded ? 'Collapse preview' : 'Expand preview'}</button>
    </div>
    <div className="actions preview-options">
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
