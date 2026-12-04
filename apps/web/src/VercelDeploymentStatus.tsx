import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { DeploymentStatus } from '../../../packages/shared/src/deployment-status';
import { api } from './api';

export function VercelDeploymentStatus({ project, endpoint, revision, identity }: {
  project: string; endpoint: string; revision: string; identity?: string;
}) {
  const [open, setOpen] = useState(false);
  const capabilities = useQuery({ queryKey: ['vercel-capabilities', project, identity],
    queryFn: () => api<{ configured: boolean }>('/projects/' + project + '/vercel/capabilities'), staleTime: 60_000 });
  const result = useQuery({ queryKey: ['vercel-deployments', endpoint, revision, identity],
    queryFn: () => api<DeploymentStatus>(endpoint + '/vercel/deployments?revision=' + revision),
    enabled: open && capabilities.data?.configured === true, retry: false });
  if (!capabilities.data?.configured || capabilities.error) return null;
  const data = result.error ? undefined : result.data;
  return <section className="panel"><details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Vercel deployments</summary>
    {open && <div className="stack">
      <p>Source revision <code>{revision}</code></p>
      {result.isPending && <p role="status">Checking deployments…</p>}
      {result.error && <p role="alert">{result.error.message}</p>}
      {data && <>
        {!data.deployments.length ? <p>No deployments were found for this revision.</p> :
          <ul className="file-list">{data.deployments.map(deployment => <li key={deployment.id}>
            <strong>{deployment.state === 'ready' ? 'Build ready' : deployment.state}</strong>
            {' · '}{deployment.environment ?? 'Preview'} · <time dateTime={deployment.createdAt}>{new Date(deployment.createdAt).toLocaleString()}</time>
            {deployment.url && <> · <a href={deployment.url} target="_blank" rel="noreferrer">Open deployment</a></>}
          </li>)}</ul>}
        {data.truncated && <p>Vercel has more results for this revision.</p>}
        {data.observedAt && <p>Observed <time dateTime={data.observedAt}>{new Date(data.observedAt).toLocaleTimeString()}</time></p>}
      </>}
      <button disabled={result.isFetching} onClick={() => void result.refetch()}>Refresh deployments</button>
    </div>}
  </details></section>;
}
