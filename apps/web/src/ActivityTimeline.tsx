import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ActivityAction, ProjectActivity, State } from '../../../packages/shared/src/index';
import { api } from './api';

const labels: Record<ActivityAction, string> = {
  state_created: 'created a development state', file_saved: 'committed a file', file_changed: 'renamed or removed a file',
  analysis_queued: 'requested impact analysis', candidate_built: 'prepared an integration candidate',
  checks_queued: 'requested isolated checks', checks_finished: 'reported an isolated check outcome', candidate_approved: 'approved an integration', resolution_discussed: 'left a resolution note',
};

export function ActivityTimeline({ project, states, compact = false }: { project: string; states: State[]; compact?: boolean }) {
  const [pages, setPages] = useState<number[]>([]);
  const before = pages.at(-1);
  const items = useQuery({ queryKey: ['timeline', project, before],
    queryFn: () => api<ProjectActivity[]>('/projects/' + project + '/activity' + (before ? '?before=' + before : '')),
    refetchInterval: before ? false : 10_000 });
  return <>
    {items.isPending && <p role="status">Loading recent activity…</p>}
    {items.error && <p role="alert" className="notice error">{items.error.message}</p>}
    {items.data?.length === 0 && <p className="muted">Project actions will appear here as your team works.</p>}
    <ol className="timeline">{items.data?.slice(0, compact ? 4 : undefined).map(item => <li key={item.id}>
      <time dateTime={item.at}>{new Date(item.at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</time>
      <div><p><strong>{item.actor}</strong> {labels[item.action]}.</p>
        <small>{states.find(state => state.id === item.state)?.name}{item.path && <> · <code>{item.path}</code></>}
          {item.revision && <> · <code>{item.revision.slice(0, 8)}</code></>}</small></div>
    </li>)}</ol>
    {!compact && (before || items.data?.length === 25) && <div className="actions">
      {before && <button onClick={() => setPages(pages.slice(0, -1))}>Newer activity</button>}
      {items.data?.length === 25 && <button onClick={() => setPages([...pages, items.data!.at(-1)!.id])}>Older activity</button>}
    </div>}
  </>;
}
