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
        const fields = new FormData(event.currentTarget);
        const paths = String(fields.get('paths')).split(/\r?\n/).map(path => path.trim()).filter(Boolean);
        const tests = (policy.tests ?? []).filter((_, index) => !fields.getAll('removeTest').includes(String(index)));
        const file = String(fields.get('testFile') ?? '').trim();
        const name = String(fields.get('testName') ?? '').trim();
        const whenChanged = String(fields.get('whenChanged') ?? '').trim();
        if (file || name || whenChanged) {
          if (!file || !name) { setError('Enter both a test file and its exact test name.'); return; }
          tests.push({ file, name, ...(whenChanged && { whenChanged }) });
        }
        if (!window.confirm('Update Intent Contracts for all organization projects?')) return;
        setSaving(true);
        setError('');
        void api(endpoint, 'PUT', { paths, tests, version: policy.version, confirm: true }).then(() => query.refetch())
          .catch(issue => setError((issue as Error).message)).finally(() => setSaving(false));
      }}>
        <label>Protected paths, one per line<textarea name="paths" rows={4} maxLength={3860} defaultValue={policy.paths.join('\n')} /></label>
        <details>
          <summary>Required tests for this organization</summary>
          {(policy.tests ?? []).map((test, index) => <label key={index}>
            <input name="removeTest" type="checkbox" value={index} /> Remove {test.file} · {test.name}
          </label>)}
          <label>Organization test file<input name="testFile" maxLength={240} placeholder="tests/session.test.mjs" /></label>
          <label>Organization test name<input name="testName" maxLength={180} /></label>
          <label>Apply when this file changes (optional)<input name="whenChanged" maxLength={240} /></label>
        </details>
        <button disabled={saving}>Save organization Intent Contracts</button>
      </form> : policy.paths.length ? <ul>{policy.paths.map(path => <li key={path}><code>{path}</code></li>)}</ul> : <p>No protected paths.</p>}
      {!owner && policy.tests?.length ? <ul aria-label="Organization test requirements">
        {policy.tests.map((test, index) => <li key={index}><code>{test.file}</code> · {test.name}
          {test.whenChanged && <> · when <code>{test.whenChanged}</code> changes</>}</li>)}
      </ul> : null}
    </>}
  </details></section>;
}
