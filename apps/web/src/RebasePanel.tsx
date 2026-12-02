import { GitBranch, GitFork } from 'lucide-react';
import { useState } from 'react';
import type { RebasePreview, State } from '../../../packages/shared/src/index';
import { api } from './api';
import { ConflictReview } from './ConflictReview';

export function RebasePanel({ endpoint, state, stable, copied }: {
  endpoint: string; state: State; stable: string; copied: (state: State) => Promise<void>;
}) {
  const [preview, setPreview] = useState<RebasePreview>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [name, setName] = useState((state.name + ' · rebased').slice(0, 80));
  const short = (revision: string) => revision.slice(0, 8);
  const sideLabels = { base: 'Common base', candidate: 'Rebased state so far', incoming: 'Source commit' };

  async function run(work: () => Promise<void>) {
    setBusy(true); setError('');
    try { await work(); } catch (issue) { setError(issue instanceof Error ? issue.message : 'Rebase operation failed'); }
    finally { setBusy(false); }
  }

  return <section className="rebase-panel">
    <div><GitBranch size={16} /><p>Stable moved from <code>{short(state.base)}</code> to <code>{short(stable)}</code>.</p>
      <button disabled={busy} onClick={() => void run(async () => setPreview(await api<RebasePreview>(endpoint + '/rebase', 'POST')))}>
        {busy && !preview ? 'Building preview…' : 'Preview rebase'}</button></div>
    {error && <p className="notice error" role="alert">{error}</p>}
    {preview?.conflicts.length ? <>
      <p className="notice" role="status">Git stopped at {preview.conflicts.length} conflicting {preview.conflicts.length === 1 ? 'file' : 'files'}. The source state is unchanged.</p>
      {preview.stoppedAt && preview.details.length === preview.conflicts.length
        ? <ConflictReview key={preview.id} report={{ conflicts: preview.conflicts, conflictDetails: preview.details }}
          disabled={busy} labels={sideLabels} action="Continue rebase" submit={edits => {
            void run(async () => setPreview(await api<RebasePreview>(endpoint + '/rebase/resolve', 'POST', { preview: preview.id, edits })));
          }} />
        : <ul className="file-list">{preview.conflicts.map(path => <li key={path}><code>{path}</code></li>)}</ul>}

    </> : preview?.candidate && <form className="actions" onSubmit={event => {
      event.preventDefault();
      void run(async () => {
        const created = await api<State>(endpoint + '/rebase/copy', 'POST', { preview: preview.id, owner: state.owner, name });
        await copied(created);
      });
    }}>
      <label>Rebased state name<input required value={name} onChange={event => setName(event.target.value)} maxLength={80} /></label>
      <button type="submit" className="primary" disabled={busy}><GitFork size={15} /> Create rebased copy</button>
      <p className="muted">{preview.changes.length} changed files after replay. The original state will remain available.</p>
    </form>}
  </section>;
}
