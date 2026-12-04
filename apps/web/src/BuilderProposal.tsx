import { lazy, Suspense, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { BuilderProposalReview } from '../../../packages/shared/src/builder.ts';
import { api } from './api';

const Editor = lazy(() => import('./Editor'));

export function BuilderProposal({ endpoint, revision, theme, busy, writable, act, open }: {
  endpoint: string;
  revision: string;
  theme: string;
  busy: boolean;
  writable: boolean;
  act: (work: () => Promise<unknown>) => Promise<void>;
  open: (state: string, path: string, split: boolean) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [selected, setSelected] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const review = useQuery({ queryKey: ['builder-proposal', endpoint, revision], queryFn: () => api<BuilderProposalReview>(endpoint),
    enabled: expanded, refetchOnWindowFocus: true });
  const result = review.data;
  const file = result?.files.find(file => file.path === selected);
  const receipt = result?.receipt;
  return <section className="stack">
    <button aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>Review multi-file proposal</button>
    {expanded && review.isPending && <p role="status">Loading proposed changes…</p>}
    {expanded && review.error && <p role="alert">{review.error.message}</p>}
    {expanded && result && <>
      <p>{result.files.length} file changes · Base <code>{result.revision}</code></p>
      {receipt && <p role="status">Applied in commit <code>{receipt.revision}</code></p>}
      {!receipt && result.stale && <p role="status">The state has advanced or is archived. Request a fresh proposal to apply changes.</p>}
      <ul aria-label="Proposed files">
        {result.files.map(item => <li key={item.path}>
          <button aria-pressed={selected === item.path} onClick={() => setSelected(item.path)}>
            {item.kind} <code>{item.path}{item.to && ' → ' + item.to}</code>
          </button>
        </li>)}
      </ul>
      {file && <Suspense fallback={<p role="status">Loading diff…</p>}>
        <Editor key={file.path} path={file.to ?? file.path} value={file.after ?? ''} original={file.before ?? ''}
          compare readOnly theme={theme} onChange={() => {}} />
      </Suspense>}
      {receipt && <button onClick={() => {
        const first = result.files.find(entry => entry.after !== null);
        open(result.state, first?.to ?? first?.path ?? '', true);
      }}>Open updated Code Studio and preview</button>}
      {writable && result.status === 'draft' && !result.stale && <>
        <label className="checkbox"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />
          I reviewed the changes and want to commit them together.</label>
        <button className="primary" disabled={busy || !confirmed} onClick={() => void act(async () => {
          await api(endpoint + '/apply', 'POST', { revision, confirm: true });
          setConfirmed(false);
        })}>Apply all changes</button>
      </>}
    </>}
  </section>;
}
