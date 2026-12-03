import { lazy, Suspense } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { HistoricalCheckpoint, State } from '../../../packages/shared/src/index';
import { api } from './api';
import { href } from './navigation';
const ApplicationPreview = lazy(() => import('./ApplicationPreview'));
export function Checkpoint({
  project,
  state,
  revision,
  close,
}: {
  project: string;
  state: State;
  revision: string;
  close: () => void;
}) {
  const url = '/projects/' + project + '/states/' + state.id,
    base = url + '/checkpoints/' + revision;
  const details = useQuery({
    queryKey: ['checkpoint', project, state.id, revision],
    queryFn: () => api<HistoricalCheckpoint>(base),
  });
  const d = details.error ? undefined : details.data;
  return (
    <section className="stack" aria-label="Historical checkpoint">
      <header className="actions">
        <strong>Checkpoint · {state.name}</strong>
        <button onClick={close}>Close checkpoint</button>
      </header>
      {details.isPending && <p>Loading revision evidence…</p>}
      {details.error && <p role="alert">{details.error.message}</p>}
      {d && (
        <>
          <strong>{d.subject}</strong>
          <code>{d.revision}</code>
          <small>
            {new Date(d.at).toLocaleString()} ·{' '}
            {d.analysis ? d.analysis.diagnostics + ' recorded diagnostics' : 'No retained analysis'} · Checks{' '}
            {d.checks.check?.status ?? 'not recorded'}
          </small>
          <details>
            <summary>Changed paths at this commit</summary>
            <ul>
              {d.changed.map((path) => (
                <li key={path}>
                  <code>{path}</code>
                </li>
              ))}
            </ul>
          </details>
          {d.reports.map((r) => (
            <a key={r.id} href={href({ project, page: 'Integration Sandbox', report: r.id })}>
              Inspect {r.approved ? 'approved' : 'recorded'} candidate {r.id.slice(0, 8)}
            </a>
          ))}
          <Suspense fallback={<p>Opening checkpoint preview…</p>}>
            <ApplicationPreview
              current={{ label: 'Historical checkpoint', url: base, revision }}
              alternatives={[{ label: 'Current state', url, revision: state.head }]}
            />
          </Suspense>
        </>
      )}
    </section>
  );
}
