import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { OrganizationIntentPolicy as Policy } from '../../../packages/shared/src/intent-policy';
import { api } from './api';

export function OrganizationIntentPolicy({ endpoint, actor, owner }: { endpoint: string; actor: string; owner: boolean }) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const query = useQuery({ queryKey: ['org-intents', endpoint, actor], enabled: open, queryFn: () => api<Policy>(endpoint) });
  const policy = query.error ? undefined : query.data;
  return <section className="panel"><details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Organization Intent Contracts</summary>
    {open && query.isPending && <p role="status">Loading protected files…</p>}
    {(error || query.error) && <p role="alert">{error || query.error?.message}</p>}
    {policy && <>
      <p>These files must keep the same contents and Git mode in an integration candidate wherever they exist in stable.</p>
      {owner ? <form className="form" key={policy.version} onSubmit={event => {
        event.preventDefault();
        const value = new FormData(event.currentTarget).get('paths');
        const paths = String(value).split(/\r?\n/).map(path => path.trim()).filter(Boolean);
        if (!window.confirm('Update the protected paths for all organization projects?')) return;
        setSaving(true);
        setError('');
        void api(endpoint, 'PUT', { paths, version: policy.version, confirm: true }).then(() => query.refetch())
          .catch(issue => setError((issue as Error).message)).finally(() => setSaving(false));
      }}>
        <label>Protected paths, one per line<textarea name="paths" rows={4} maxLength={3860} defaultValue={policy.paths.join('\n')} /></label>
        <button disabled={saving}>Save organization Intent Contracts</button>
      </form> : policy.paths.length ? <ul>{policy.paths.map(path => <li key={path}><code>{path}</code></li>)}</ul> : <p>No protected paths.</p>}
    </>}
  </details></section>;
}
