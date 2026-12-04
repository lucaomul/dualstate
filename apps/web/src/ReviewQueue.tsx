import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Project } from '../../../packages/shared/src/index';
import type { ReviewQueueItem, ReviewQueuePage, ReviewQueueValidation, ReviewQueueView } from '../../../packages/shared/src/review-queue';
import { api } from './api';

const validationLabels: Record<ReviewQueueValidation, string> = {
  no_candidate: 'Checks need a candidate',
  unavailable: 'Isolated checks unavailable',
  not_requested: 'Isolated checks not requested for this revision',
  queued: 'Isolated checks queued',
  running: 'Isolated checks running',
  passed: 'Isolated checks passed for this revision',
  failed: 'Isolated checks failed',
  error: 'Isolated checks could not complete',
  cancelled: 'Isolated checks cancelled',
};

export function ReviewQueue({project, identity, open}: {
  project: Project; identity: number; open: (id: string, conflicts: boolean) => void;
}) {
  const [view, setView] = useState<ReviewQueueView>('open');
  const [cursors, setCursors] = useState<string[]>([]);
  const before = cursors.at(-1);
  const results = useQuery({
    queryKey: ['integrations', identity, project.id, 'queue', view, before ?? null],
    queryFn: () => api<ReviewQueuePage>('/projects/' + project.id + '/review-queue?view=' + view +
      (before ? '&before=' + encodeURIComponent(before) : '')),
    refetchInterval: 15000,
  });
  function select(next: ReviewQueueView) {
    setView(next);
    setCursors([]);
  }
  function label(item: ReviewQueueItem) {
    if (view === 'integrated') return 'Integrated into local stable';
    if (item.stable !== project.stable || item.states.some(ref => !project.states.some(s => s.id === ref.id && !s.archived && s.head === ref.head)))
      return 'Inputs changed · prepare a fresh candidate';
    if (item.conflicts) return 'Conflicts to resolve';
    if (item.changesRequested) return 'Maintainer requested changes';
    if (item.diagnostics) return 'Compiler diagnostics to review';
    return 'Candidate to review';
  }
  const next = results.data?.next;
  return <section className="stack" aria-label="Integration review queue">
    <div className="actions">
      <button aria-pressed={view === 'open'} onClick={() => select('open')}>Pending reviews</button>
      <button aria-pressed={view === 'integrated'} onClick={() => select('integrated')}>Integrated history</button>
    </div>
    {results.isPending && <p role="status">Loading reviews…</p>}
    {results.error && <p role="alert">{results.error.message}</p>}
    {!results.error && results.data && <>
      {!results.data.items.length && <p className="muted">{view === 'open' ? 'No pending reviews' : 'No integrated candidates'} on this page.</p>}
      {results.data.items.map(item => <div className="review-summary" key={item.id}>
        <div><strong>{label(item)}</strong><small>{item.states.map(ref => project.states.find(s => s.id === ref.id)?.name ?? ref.head.slice(0,8)).join(' · ')}</small>
          <small>{item.candidate ? 'Candidate ' + item.candidate.slice(0,8) : 'Base ' + item.stable.slice(0,8)}</small>
          {item.validation && <small>{validationLabels[item.validation]}</small>}
          {Boolean(item.blockingTestIntents) && <small>{item.blockingTestIntents} required tests need passing evidence</small>}
        </div>
        <button onClick={() => open(item.id, item.conflicts > 0)}>Open review</button>
      </div>)}
    </>}
    <div className="actions">
      {!!cursors.length && <button onClick={() => setCursors(prev => prev.slice(0,-1))}>Newer reviews</button>}
      {next && !results.error && <button onClick={() => setCursors([...cursors, next])}>Older reviews</button>}
    </div>
  </section>;
}
