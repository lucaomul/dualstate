import {PublicationEvidencePanel, SharedPublicationPanel} from './PublicationEvidence';
import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useState } from 'react';
import { GitBranch, RefreshCw } from 'lucide-react';
import type { GitHubBranch, GitHubComparison, GitHubPage, GitHubPublication, GitHubPublicationStatus, GitHubRepository, Integration, Project, State } from '../../../packages/shared/src/index';
import { api } from './api';
import { ConfirmDialog } from './ConfirmDialog';

const Editor = lazy(() => import('./Editor'));

function useGitHubStatus(enabled = true) {
  return useQuery({ queryKey: ['github-status'], enabled, queryFn: () => api<{ configured: boolean; publish: boolean }>('/github/status') });
}

export function GitHubImport({ imported }: { imported: (project: Project) => Promise<void> }) {
  const status = useGitHubStatus();
  const [opened, setOpened] = useState(false);
  const [page, setPage] = useState(1);
  const [branchPage, setBranchPage] = useState(1);
  const [selected, setSelected] = useState<GitHubRepository>();
  const [branch, setBranch] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const repositories = useQuery({
    queryKey: ['github-repositories', page], enabled: opened && status.data?.configured,
    queryFn: () => api<GitHubPage<GitHubRepository>>('/github/repositories?page=' + page), retry: false,
  });
  const branches = useQuery({
    queryKey: ['github-branches', selected?.id, branchPage], enabled: Boolean(selected),
    queryFn: () => api<GitHubPage<GitHubBranch>>('/github/repositories/' + selected!.id + '/branches?page=' + branchPage), retry: false,
  });
  const currentBranch = branch || branches.data?.items.find(item => item.name === selected?.defaultBranch)?.name || branches.data?.items[0]?.name;
  return <section className="panel github-panel">
    <header><h2>GitHub App</h2><span className="badge">Read access</span></header>
    {status.isPending && <p role="status">Checking GitHub configuration…</p>}
    {status.error && <p className="notice error" role="alert">{status.error.message}</p>}
    {status.data && !status.data.configured && <p className="muted">Ask your workspace operator to install the DualState GitHub App on selected repositories. The public URL import is available on this page.</p>}
    {status.data?.configured && <>
      {!opened && <><p className="muted">Choose a public or private repository granted to this workspace’s GitHub App.</p>
        <button onClick={() => setOpened(true)}><GitBranch size={16} /> Choose GitHub repository</button></>}
      {opened && <form className="form" onSubmit={async event => {
        event.preventDefault();
        if (!selected || !currentBranch || busy) return;
        const name = new FormData(event.currentTarget).get('name');
        setError(''); setBusy(true);
        try { await imported(await api<Project>('/import/github', 'POST', { name, repository: selected.id, branch: currentBranch })); }
        catch (failure) { setError((failure as Error).message); }
        finally { setBusy(false); }
      }}>
        {repositories.isPending && <p role="status">Loading repositories…</p>}
        {repositories.error && <div><p role="alert" className="notice error">{repositories.error.message}</p><button type="button" onClick={() => void repositories.refetch()}>Retry repositories</button></div>}
        {repositories.data && <label>Repository<select disabled={busy} value={selected?.id ?? ''} required onChange={event => {
          setSelected(repositories.data.items.find(item => String(item.id) === event.target.value));
          setBranchPage(1); setBranch(''); setError('');
        }}><option value="">Choose a repository</option>
          {repositories.data.items.map(repo => <option key={repo.id} value={repo.id}>{repo.name}{repo.private ? ' (private)' : ''}</option>)}
        </select></label>}
        {repositories.data?.items.length === 0 && <p className="muted">No repositories are available on this page. Check the installation’s repository access.</p>}
        {(page > 1 || repositories.data?.more) && <div className="actions">
          <button type="button" disabled={busy || page === 1} onClick={() => { setSelected(undefined); setPage(page - 1); }}>Previous repositories</button>
          <button type="button" disabled={busy || !repositories.data?.more || page === 100} onClick={() => { setSelected(undefined); setPage(page + 1); }}>Next repositories</button>
        </div>}
        {selected && <>
          {branches.isPending && <p role="status">Loading branches…</p>}
          {branches.error && <div><p role="alert" className="notice error">{branches.error.message}</p><button type="button" onClick={() => void branches.refetch()}>Retry branches</button></div>}
          {branches.data && <label>GitHub branch<select disabled={busy} value={currentBranch ?? ''} required onChange={event => setBranch(event.target.value)}>
            {branches.data.items.length === 0 && <option value="">No branches</option>}
            {branches.data.items.map(item => <option key={item.name} value={item.name}>{item.name}</option>)}
          </select></label>}
          {(branchPage > 1 || branches.data?.more) && <div className="actions">
            <button type="button" disabled={busy || branchPage === 1} onClick={() => { setBranch(''); setBranchPage(branchPage - 1); }}>Previous branches</button>
            <button type="button" disabled={busy || !branches.data?.more || branchPage === 100} onClick={() => { setBranch(''); setBranchPage(branchPage + 1); }}>Next branches</button>
          </div>}
          <label>Local project name<input key={selected.id} name="name" disabled={busy} defaultValue={selected.name.split('/')[1]} maxLength={80} required /></label>
          {selected.private && <p className="muted">Project members you invite in DualState can read this imported private snapshot. Manage membership in Settings.</p>}
          <button className="primary" disabled={busy || !currentBranch}>{busy ? 'Importing repository…' : 'Import selected branch'}</button>
        </>}
        {error && <p className="notice error" role="alert">{error}</p>}
      </form>}
    </>}
  </section>;
}

export function GitHubProject({ project, owner, changed, open, theme, accessBlocked }: {
  project: Project; owner: string; theme: string; changed: () => Promise<unknown>; open: (state: State) => void; accessBlocked?: boolean;
}) {
  const url = '/projects/' + project.id + '/github';
  const [comparison, setComparison] = useState<GitHubComparison>();
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [disconnect, setDisconnect] = useState(false);
  const [file, setFile] = useState('');
  const fileDiff = useQuery({ queryKey: ['github-file', url, comparison?.stable, comparison?.revision, file],
    enabled: Boolean(comparison && file && !accessBlocked), retry: false,
    queryFn: () => api<{ left: string | null; right: string | null }>(url + '/file?' + new URLSearchParams({
      stable: comparison!.stable, fetched: comparison!.revision, path: file,
    })),
  });
  async function act(label: string, run: () => Promise<void>) {
    setBusy(label); setError('');
    try { await run(); }
    catch (failure) { setError((failure as Error).message); }
    finally { setBusy(''); }
  }
  return <section className="panel github-panel">
    <header><h2>GitHub synchronization</h2><span className="badge">{accessBlocked ? 'Access blocked' : 'Read access'}</span></header>
    <p className="muted">Fetch the latest commit on <code>{project.origin?.branch}</code> and compare it with local stable. Open a separate state to inspect the upstream source.</p>
    <div className="actions">
      {accessBlocked && <button disabled={!!busy} onClick={() => void act('Verifying GitHub repository access…', async () => {
        await api(url + '/revalidate-access', 'POST');
        setComparison(undefined);
        await changed();
      })}>Revalidate repository access</button>}
      <button disabled={!!busy || accessBlocked} onClick={() => void act('Fetching from GitHub…', async () => {
        setComparison(undefined); setFile(''); setComparison(await api<GitHubComparison>(url + '/fetch', 'POST'));
      })}><RefreshCw size={15} /> Fetch and compare</button>
      <button disabled={!!busy} aria-expanded={disconnect} onClick={() => setDisconnect(!disconnect)}>Disconnect</button>
    </div>
    {disconnect && <div className="notice">
      <p>Disconnect this project from GitHub? The imported code and local development states will remain available.</p>
      <div className="actions"><button disabled={!!busy} onClick={() => void act('Disconnecting GitHub…', async () => {
        await api(url, 'DELETE'); await changed();
      })}>Confirm disconnect</button><button disabled={!!busy} onClick={() => setDisconnect(false)}>Cancel</button></div>
    </div>}
    {busy && <p role="status">{busy}</p>}
    {error && <p className="notice error" role="alert">{error}</p>}
    {comparison && !accessBlocked && <div className="stack">
      <p>Local stable <code>{comparison.stable.slice(0, 8)}</code> · Fetched <code>{comparison.revision.slice(0, 8)}</code></p>
      <p className="muted">{comparison.previous !== comparison.revision ? 'The remote commit changed since the last fetch.' : 'The remote commit matches the last recorded revision.'} {comparison.changes.length
        ? comparison.changes.length === 1 ? 'One file differs from local stable.' : comparison.changes.length + ' files differ from local stable.'
        : 'The fetched files match local stable.'}</p>
      {!comparison.commonBase && <p className="notice">The bounded Git fetch found no common base with stable. You can inspect the fetched source in a separate state.</p>}
      {comparison.changes.length > 0 && <details><summary>Changed files</summary>
        <label>Compare GitHub file<select value={file} onChange={event => setFile(event.target.value)}>
          <option value="">Choose a changed file</option>
          {comparison.changes.map(change => <option key={change.path} value={change.path}>{change.path}</option>)}
        </select></label>
        {file && fileDiff.isPending && <p role="status">Loading GitHub file comparison…</p>}
        {fileDiff.error && <p className="notice error" role="alert">{fileDiff.error.message}</p>}
        {fileDiff.data && <div className="comparison-editor" aria-label="GitHub file comparison">
          <p>Local stable {fileDiff.data.left === null ? '· File absent' : ''} / GitHub revision {fileDiff.data.right === null ? '· File absent' : ''}</p>
          <Suspense fallback={<p role="status">Loading diff editor…</p>}>
            <Editor path={file} value={fileDiff.data.right ?? ''} original={fileDiff.data.left ?? ''} compare readOnly theme={theme} onChange={() => {}} />
          </Suspense>
        </div>}
      </details>}
      <details><summary>Recent GitHub commits</summary><ul className="file-list">{comparison.commits.map(commit =>
        <li key={commit.revision}><code>{commit.revision.slice(0, 8)}</code>
          <span>{commit.subject}</span> <time dateTime={commit.at}>{commit.at.slice(0, 10)}</time></li>)}</ul></details>
      <form className="form" onSubmit={event => {
        event.preventDefault();
        const name = new FormData(event.currentTarget).get('name');
        void act('Opening the fetched revision…', async () => {
          const state = await api<State>(url + '/state', 'POST', { revision: comparison.revision, name, owner });
          await changed(); open(state);
        });
      }}>
        <label>Development state name<input name="name" required maxLength={80} defaultValue="GitHub update" /></label>
        <button className="primary" disabled={!!busy}>Open fetched revision</button>
      </form>
    </div>}
  </section>;
}

export function GitHubPublish({ project, integration, admin, publish, changed }: {
  project: Project; integration: Integration; admin: boolean; publish:boolean; changed: () => Promise<unknown>;
}) {

  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [pendingPublication, setPendingPublication] = useState<GitHubPublication>();
  const [observed, setObserved] = useState<GitHubPublicationStatus>();
  const recorded = integration.publication ?? pendingPublication;
  const endpoint = '/projects/' + project.id + '/github/integrations/' + integration.id;
  const shared='/projects/'+project.id+'/integrations/'+integration.id+'/shared-publication-evidence';
  if (recorded) return <section className="resolution-review" aria-label="GitHub publication">
    <h3>GitHub pull request</h3>
    <p>{observed ? 'GitHub status' : 'Recorded status'} · {observed?.state ?? recorded.state} · <code>{recorded.revision.slice(0, 8)}</code></p>
    {observed && <p className="muted">Checked <time dateTime={observed.observedAt}>{new Date(observed.observedAt).toLocaleString()}</time></p>}
    <div className="actions">
      <a className="link" href={observed?.url ?? recorded.url} target="_blank" rel="noreferrer">Open pull request #{recorded.number} on GitHub</a>
      {admin && project.github && <button disabled={busy} onClick={() => {
        setBusy(true); setError(''); setObserved(undefined);
        void api<GitHubPublicationStatus>(endpoint + '/publication-status').then(setObserved)
          .catch((failure: Error) => setError(failure.message)).finally(() => setBusy(false));
      }}>{busy ? 'Checking GitHub status…' : 'Refresh GitHub status'}</button>}
    </div>
    <SharedPublicationPanel path={shared}/>
    {admin && project.github && <PublicationEvidencePanel key={endpoint+recorded.revision} endpoint={endpoint} revision={recorded.revision} shared={shared}/>}
    {error && <p className="notice error" role="alert">{error}</p>}
  </section>;
  if (!project.github || !admin || !integration.approved || !integration.candidate) return null;
  const revision = integration.candidate;
  return <section className="resolution-review" aria-label="GitHub publication">
    <h3>GitHub pull request</h3>
    {publish
      ? <><p className="muted">Publish the approved revision on a new branch and open a pull request against <code>{project.origin?.branch}</code>.</p>
        <button disabled={busy || project.stable !== revision} onClick={() => setConfirm(true)}>
          {busy ? 'Publishing candidate…' : 'Publish GitHub pull request'}
        </button>
        {project.stable !== revision && <p className="muted">Local stable advanced. Review a new candidate before publishing.</p>}</>
      : <p className="muted">Publishing is disabled for this installation.</p>}
    {error && <p className="notice error" role="alert">{error}</p>}
    {confirm && <ConfirmDialog title="Publish this candidate to GitHub?" confirmLabel="Create pull request"
      close={() => setConfirm(false)} confirm={() => {
        setConfirm(false); setBusy(true); setError('');
        void api<GitHubPublication>(endpoint + '/publish', 'POST',
          { candidate: revision }).then(async result => {
          setPendingPublication(result); await changed();
        }).catch((failure: Error) => setError(failure.message)).finally(() => setBusy(false));
      }}>
      <p>GitHub will receive commit <code>{revision.slice(0, 8)}</code> on a new review branch. The PR body includes source revisions and approval-time check status. GitHub’s checks, reviews and branch protection apply.</p>
    </ConfirmDialog>}
  </section>;
}
