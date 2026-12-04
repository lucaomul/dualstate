import { useQuery } from '@tanstack/react-query';
import type { OperationsStatus } from '../../../packages/shared/src/index';
import { api } from './api';

const readinessLabels = {
  draining: 'Workspace is shutting down',
  storage_unavailable: 'Storage could not be checked',
  low_disk: 'Free disk space is below the configured limit',
  database_unavailable: 'Workspace database could not be read',
  runner_stale: 'The configured check runner has stopped reporting',
};

export function OperationsPanel() {
  const snapshot = useQuery({ queryKey: ['operations'], queryFn: () => api<OperationsStatus>('/operations'),
    refetchInterval: 30_000 });
  if (snapshot.isPending) return <p role="status">Loading workspace operations…</p>;
  if (snapshot.error) return <p className="notice error" role="alert">{snapshot.error.message}</p>;
  const data = snapshot.data;
  if (!data) return null;
  const free = data.freeBytes === null ? 'Unavailable'
    : new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(data.freeBytes / (1024 ** 3)) + ' GiB';
  const pending = (counts: Record<string, number>) => (counts.queued ?? 0) + (counts.running ?? 0);
  return <div className="operations-panel">
    {data.readiness && <p role="status">{data.readiness.status === 'ready' ? 'Workspace ready'
      : 'Workspace not ready · ' + data.readiness.reasons.map(reason => readinessLabels[reason]).join(' · ')}</p>}
    <dl><div><dt>Projects</dt><dd>{data.projects}</dd></div><div><dt>States</dt><dd>{data.states}</dd></div>
      <div><dt>Disk free</dt><dd>{free}</dd></div>
      <div><dt>Pending analyses</dt><dd>{pending(data.analysisJobs)}</dd></div>
      <div><dt>Pending candidate checks</dt><dd>{pending(data.candidateChecks)}</dd></div>
      <div><dt>Server errors since startup</dt><dd>{data.responses.serverError}</dd></div></dl>
    <p className="muted">{data.checkProfileConfigured ? 'Isolated check profile configured' : 'Isolated check profile unavailable'}</p>
    {data.runnerLastSeen && <p className="muted">Last runner activity <time dateTime={data.runnerLastSeen}>
      {new Date(data.runnerLastSeen).toLocaleString()}</time></p>}
    <button disabled={snapshot.isFetching} onClick={() => void snapshot.refetch()}>Refresh workspace status</button>
  </div>;
}
