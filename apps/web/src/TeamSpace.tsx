import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { MemoryNotebook } from './CompanionMemory';
import { TeamChannels } from './TeamChannels';
import { GitHubDevice } from './GitHubDevice';
import { OrganizationBilling } from './OrganizationBilling';
import { OrganizationIntentPolicy } from './OrganizationIntentPolicy';
import { api } from './api';
import type { WorkspaceAccess } from '../../../packages/shared/src/index';
import type { OrganizationReviewPolicy } from '../../../packages/shared/src/review-policy';

type Named = { id: string; name: string };
interface Directory {
  manages: boolean;
  transfer: {id:string;sender:string;recipient:string;expires:number}|null;
  people: { actor: string; name: string; administrator: number }[];
  teams: Named[];
  projects: Named[];
  assignments: { actor: string; team: string }[];
  grants: { project: string; team: string; role: string }[];
  invitations: { id: string; expires: number }[];
}

export function TeamSpace({ access, open }: { access: WorkspaceAccess; open: (id: string) => void }) {
  const client = useQueryClient();
  const [selected, select] = useState(''),
    [teamId, selectTeam] = useState(''),
    [code, setCode] = useState('');
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [showPolicy, setShowPolicy] = useState(false);
  const list = useQuery({
    queryKey: ['organizations', access.actor.id],
    queryFn: () => api<(Named & { owner: string })[]>('/organizations'),
    enabled: access.membershipEnabled,
  });
  const org = list.data?.find((row) => row.id === selected) ?? list.data?.[0];
  const base = '/organizations/' + org?.id;
  const detail = useQuery({
    queryKey: ['directory', org?.id, access.actor.id],
    queryFn: () => api<Directory>(base),
    enabled: !!org,
    refetchInterval: 6000,
  });
  const data = list.error || detail.error ? undefined : detail.data;
  const team = data?.teams.find((row) => row.id === teamId) ?? data?.teams[0];
  const owner = org?.owner === access.actor.id;
  const policy = useQuery({ queryKey: ['org-review-policy', org?.id, access.actor.id],
    queryFn: () => api<OrganizationReviewPolicy>(base + '/review-policy'), enabled: Boolean(org && data && showPolicy) });
  async function act(work: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await work();
      await client.invalidateQueries();
    } catch (issue) {
      setError((issue as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function entry(label: string, button: string, submit: (value: string) => Promise<unknown>) {
    return (
      <form
        className="actions"
        onSubmit={(event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const value = String(new FormData(form).get('value')).trim();
          void act(async () => {
            await submit(value);
            form.reset();
          });
        }}
      >
        <label>
          {label}
          <input required name="value" maxLength={80} />
        </label>
        <button disabled={busy}>{button}</button>
      </form>
    );
  }
  if (!access.membershipEnabled) return <p>Configure workspace authentication to create or join an organization.</p>;
  return (
    <div className="stack">
      {(error || list.error || detail.error) && (
        <p role="alert">{error || list.error?.message || detail.error?.message}</p>
      )}
      <section className="panel">
        <h2>Your organizations</h2>
        {list.data?.length ? (
          <label>
            Organization
            <select
              value={org?.id}
              onChange={(event) => {
                select(event.target.value);
                selectTeam('');
                setCode('');
              }}
            >
              {list.data.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {entry('Organization name', 'Create organization', async (name) => {
          const row = await api<Named>('/organizations', 'POST', { name });
          select(row.id);
          setCode('');
        })}
        {entry('Invitation code', 'Join organization', async (code) => {
          const row = await api<{ org: string }>('/organizations/join', 'POST', { code });
          select(row.org);
          setCode('');
        })}
      </section>
      {org && data && (
        <>
          <TeamChannels key={org.id} org={org.id} actor={access.actor.id} teams={data.teams} assignments={data.assignments} people={data.people}/>
          {(owner || data.transfer) && <section className="panel"><details><summary>Organization ownership</summary>
            {data.transfer ? <div className="stack">
              <p>Ownership offered to {data.people.find(p=>p.actor===data.transfer?.recipient)?.name}. Expires {new Date(data.transfer.expires).toLocaleString()}.</p>
              <div className="actions">{data.transfer.recipient===access.actor.id && <button disabled={busy} onClick={()=>{
                if(window.confirm('Become the owner of this organization?')) void act(()=>api(base+'/ownership/'+data.transfer!.id+'/accept','POST',{confirm:true}));
              }}>Accept ownership</button>}
              <button disabled={busy} onClick={()=>void act(()=>api(base+'/ownership/'+data.transfer!.id,'DELETE'))}>Cancel ownership offer</button></div>
            </div> : data.people.length<2 ? <p>Invite a member before transferring ownership.</p> : <form className="form" onSubmit={e=>{
              e.preventDefault();
              const recipient=new FormData(e.currentTarget).get('recipient');
              if(window.confirm('Offer ownership? This member must accept within 24 hours.')) void act(()=>api(base+'/ownership','POST',{recipient}));
            }}>
              <label>New owner<select required name="recipient" defaultValue=""><option disabled value="">Choose a member</option>
                {data.people.filter(person=>person.actor!==access.actor.id).map(person=><option key={person.actor} value={person.actor}>{person.name}</option>)}
              </select></label><button disabled={busy}>Offer ownership</button>
            </form>}
          </details></section>}
          {owner && <OrganizationGitHub key={org.id} base={base} imported={() => client.invalidateQueries()} />}
          <OrganizationBilling key={org.id} endpoint={base + '/billing'} actor={access.actor.id} />
          <OrganizationIntentPolicy key={'intent:' + org.id} endpoint={base + '/intent-policy'} actor={access.actor.id} owner={owner} />
          <section className="panel"><details onToggle={event => setShowPolicy(event.currentTarget.open)}>
            <summary>Organization review policy</summary>
            {showPolicy && policy.isPending && <p role="status">Loading review policy…</p>}
            {policy.error && <p role="alert">{policy.error.message}</p>}
            {policy.data && !policy.error && <>
              <p>{policy.data.requirePeerReview || policy.data.workspaceRequiresPeerReview
                ? 'A second active maintainer must review candidates for these projects.'
                : 'An existing maintainer can approve a candidate after required checks.'}</p>
              {policy.data.workspaceRequiresPeerReview && <p>The workspace requires independent review for all projects.</p>}
              {owner && !policy.data.workspaceRequiresPeerReview && <button disabled={busy} onClick={() => {
                const current = policy.data!;
                const requirePeerReview = !current.requirePeerReview;
                if (window.confirm(requirePeerReview ? 'Require independent review for all organization projects?'
                  : 'Turn off the organization’s independent review requirement?')) void act(() =>
                  api(base + '/review-policy', 'PUT', { version: current.version, requirePeerReview, confirm: true }));
              }}>{policy.data.requirePeerReview ? 'Turn off organization peer review' : 'Require organization peer review'}</button>}
            </>}
          </details></section>
          <section className="panel">
            <h2>{org.name} members</h2>
            {data.people.map((person) => (
              <div className="actions" key={person.actor}>
                <strong>{person.name}</strong>
                {person.actor === org.owner
                  ? 'Owner'
                  : data.manages &&
                    (!person.administrator || owner) && (
                      <button
                        disabled={busy}
                        onClick={() => {
                          if (window.confirm('Remove this member and their team access?'))
                            void act(() => api(base + '/members/' + encodeURIComponent(person.actor), 'DELETE'));
                        }}
                      >
                        Remove {person.name}
                      </button>
                    )}
                {person.administrator === 1 && <span>Organization admin</span>}
                {owner && person.actor !== org.owner && (
                  <button
                    disabled={busy}
                    onClick={() => {
                      const enabled = !person.administrator;
                      if (
                        window.confirm(
                          enabled
                            ? 'Allow this member to manage teams, invitations and project access?'
                            : 'Remove this member’s organization administrator role?',
                        )
                      )
                        void act(() =>
                          api(base + '/members/' + encodeURIComponent(person.actor) + '/administrator', 'PUT', {
                            enabled,
                          }),
                        );
                    }}
                  >
                    {person.administrator ? 'Remove admin role' : 'Make organization admin'}
                  </button>
                )}
              </div>
            ))}
            {data.manages && (
              <>
                <button
                  disabled={busy}
                  onClick={() =>
                    void act(async () => {
                      setCode((await api<{ code: string }>(base + '/invitations', 'POST')).code);
                    })
                  }
                >
                  Create invitation
                </button>
                {code && (
                  <label>
                    Share once · expires in 24 hours
                    <input readOnly value={code} onFocus={(e) => e.target.select()} />
                  </label>
                )}
                {data.invitations.map((inv) => (
                  <div key={inv.id}>
                    Invitation ending {inv.id.slice(-6)} · expires {new Date(inv.expires).toLocaleString()}{' '}
                    <button
                      disabled={busy}
                      onClick={() =>
                        void act(async () => {
                          await api(base + '/invitations/' + inv.id, 'DELETE');
                          setCode('');
                        })
                      }
                    >
                      Revoke
                    </button>
                  </div>
                ))}
              </>
            )}
          </section>
          <section className="panel">
            <h2>Teams</h2>
            {data.manages &&
              entry('Team name', 'Create team', async (name) =>
                selectTeam((await api<Named>(base + '/teams', 'POST', { name })).id),
              )}
            {team && (
              <>
                <label>
                  Selected team
                  <select value={team.id} onChange={(e) => selectTeam(e.target.value)}>
                    {data.teams.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </label>
                {data.assignments.some(a=>a.team===team.id&&a.actor===access.actor.id) && <MemoryNotebook key={team.id} title="Shared team memory" url={base+'/teams/'+team.id+'/pip/memories'} actor={access.actor.id} write/>}
                {data.people.map((person) => (
                  <label key={person.actor} className="checkbox">
                    <input
                      type="checkbox"
                      disabled={!data.manages || busy}
                      checked={data.assignments.some((a) => a.team === team.id && a.actor === person.actor)}
                      onChange={(e) =>
                        void act(() =>
                          api(base + '/teams/' + team.id + '/members', 'PUT', {
                            actor: person.actor,
                            enabled: e.target.checked,
                          }),
                        )
                      }
                    />
                    {person.name}
                  </label>
                ))}
              </>
            )}
          </section>
          <section className="panel">
            <h2>Organization projects</h2>
            {data.manages &&
              entry('Project name', 'Create organization project', (name) => api(base + '/projects', 'POST', { name }))}
            {!data.projects.length && <p>No projects available to you here.</p>}
            {data.projects.map((project) => (
              <div className="actions" key={project.id}>
                <strong>{project.name}</strong>
                {(access.admin || access.roles[project.id]) && (
                  <button onClick={() => open(project.id)}>Open project</button>
                )}
                {team && data.manages && (
                  <label>
                    {team.name} access
                    <select
                      disabled={busy}
                      value={data.grants.find((g) => g.team === team.id && g.project === project.id)?.role ?? ''}
                      onChange={(e) =>
                        void act(() =>
                          api(base + '/teams/' + team.id + '/projects/' + project.id, 'PUT', {
                            role: e.target.value || null,
                          }),
                        )
                      }
                    >
                      <option value="">No access</option>
                      {['reader', 'contributor', 'maintainer'].map((role) => (
                        <option key={role}>{role}</option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
            ))}
          </section>
        </>
      )}
    </div>
  );
}

function OrganizationGitHub({ base, imported }: { base: string; imported: () => Promise<void> }) {
  type Repository = { id: number; name: string; defaultBranch: string };
  const source = base + '/github';
  const [page, setPage] = useState(1),
    [branchPage, setBranchPage] = useState(1);
  const [chosen, select] = useState(0),
    [branch, selectBranch] = useState('');
  const [busy, setBusy] = useState(false),
    [notice, setNotice] = useState('');
  const connection = useQuery({
    queryKey: [source],
    queryFn: () =>
      api<{
        connected: boolean;
        accessBlocked?:boolean;
        selfService: boolean;
        binding: 'self_service' | 'operator' | null;
        account: string | null;
        installUrl: string | null;
      }>(source),
    refetchInterval:15000,
  });
  const repos = useQuery({
    queryKey: [source, 'repositories', page],
    enabled: connection.data?.connected === true,
    queryFn: () => api<{ items: Repository[]; more: boolean }>(source + '/repositories?page=' + page),
  });
  const repo = repos.data?.items.find((r) => r.id === chosen) ?? repos.data?.items[0];
  const branches = useQuery({
    queryKey: [source, 'branches', repo?.id, branchPage],
    enabled: connection.data?.connected===true&&!!repo,
    queryFn: () =>
      api<{ items: { name: string }[]; more: boolean }>(
        source + '/repositories/' + repo?.id + '/branches?page=' + branchPage,
      ),
  });
  const selected =
    branches.data?.items.find((b) => b.name === branch)?.name ??
    branches.data?.items.find((b) => b.name === repo?.defaultBranch)?.name ??
    branches.data?.items[0]?.name;
  return (
    <section className="panel">
      <h2>Organization GitHub installation</h2>
      {[connection.error, repos.error, branches.error].map(
        (e, i) =>
          e && (
            <p key={i} role="alert">
              {e.message}
            </p>
          ),
      )}
      {connection.data?.accessBlocked&&<div><p>GitHub installation access was revoked. Restore access at GitHub, then verify it again. Linked repositories keep their own access checks.</p><button type="button" disabled={busy} onClick={async()=>{setBusy(true);try{await api(source+'/revalidate','POST');await imported();}catch(issue){setNotice((issue as Error).message);}finally{setBusy(false);}}}>Verify restored installation access</button></div>}
      {connection.data?.connected === false && !connection.data.selfService && !connection.data.binding && (
        <p>Ask your workspace operator to bind this organization to a GitHub App installation.</p>
      )}
      {connection.data?.selfService && !connection.data.binding && connection.data.installUrl && (
        <GitHubDevice source={source} installUrl={connection.data.installUrl} changed={imported} />
      )}
      {connection.data?.binding === 'self_service' && (
        <p>
          {connection.data.account}{' '}
          <button
            disabled={busy}
            onClick={async () => {
              if (
                !window.confirm(
                  'Disconnect this organization from its GitHub installation? Local source stays in DualState.',
                )
              )
                return;
              setBusy(true);
              try {
                await api(source + '/binding', 'DELETE');
                await imported();
              } catch (e) {
                setNotice((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            Disconnect installation
          </button>
        </p>
      )}
      {connection.data?.connected && (
        <form
          className="form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!repo || !selected) return;
            setBusy(true);
            setNotice('');
            try {
              await api(source + '/import', 'POST', {
                repository: repo.id,
                name: repo.name.split('/').pop(),
                branch: selected,
              });
              await imported();
              setNotice('Imported. Grant a team access under Organization projects.');
            } catch (e) {
              setNotice((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          {repos.isPending ? (
            <p>Loading authorized repositories…</p>
          ) : (
            <label>
              Authorized repository
              <select
                value={repo?.id ?? ''}
                onChange={(e) => {
                  select(Number(e.target.value));
                  setBranchPage(1);
                  selectBranch('');
                }}
              >
                {repos.data?.items.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {(page > 1 || repos.data?.more) && (
            <div className="actions">
              <button
                type="button"
                disabled={page === 1}
                onClick={() => {
                  setPage(page - 1);
                  setBranchPage(1);
                }}
              >
                Previous repositories
              </button>
              <button
                type="button"
                disabled={!repos.data?.more}
                onClick={() => {
                  setPage(page + 1);
                  setBranchPage(1);
                }}
              >
                More repositories
              </button>
            </div>
          )}
          {repo && (
            <label>
              Repository branch
              <select value={selected ?? ''} onChange={(e) => selectBranch(e.target.value)}>
                {branches.data?.items.map((b) => (
                  <option key={b.name}>{b.name}</option>
                ))}
              </select>
            </label>
          )}
          {(branchPage > 1 || branches.data?.more) && (
            <div className="actions">
              <button type="button" disabled={branchPage === 1} onClick={() => setBranchPage(branchPage - 1)}>
                Previous branches
              </button>
              <button type="button" disabled={!branches.data?.more} onClick={() => setBranchPage(branchPage + 1)}>
                More branches
              </button>
            </div>
          )}
          <button disabled={busy || !selected || !!repos.error || !!branches.error}>
            {busy ? 'Importing repository…' : 'Import selected branch'}
          </button>
        </form>
      )}
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}
