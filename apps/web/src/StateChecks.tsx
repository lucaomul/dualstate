import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { CandidateCheckStatus } from '../../../packages/shared/src/index';
import { api } from './api';
import { CandidateChecks } from './CandidateChecks';

export function StateChecks({ url, revision, writable }: { url: string; revision: string; writable: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const endpoint = url + '/checks';
  const checks = useQuery({ queryKey: ['state-checks', url, revision], queryFn: () => api<CandidateCheckStatus>(endpoint),
    refetchInterval: query => ['queued', 'running'].includes(query.state.data?.check?.status ?? '') ? 1_500 : 10_000 });
  async function change(method: 'POST' | 'DELETE') {
    setBusy(true); setError('');
    try { await api(endpoint, method, { revision }); await checks.refetch(); }
    catch (issue) { setError(issue instanceof Error ? issue.message : 'State check request failed'); }
    finally { setBusy(false); }
  }
  return <section className="state-check-panel">
    <p>Checks use committed files from <code>{revision.slice(0, 8)}</code>. Commit any draft updates before testing them.</p>
    <CandidateChecks state data={checks.data} loading={checks.isPending} error={error || checks.error?.message}
      disabled={!writable || busy} cancelDisabled={!writable || busy} run={() => void change('POST')} cancel={() => void change('DELETE')} />
  </section>;
}
