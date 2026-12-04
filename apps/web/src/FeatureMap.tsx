import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Project, RepositoryProfile, SourceFile, WorkspaceAccess } from '../../../packages/shared/src/index';
import type { PipAction } from '../../../packages/shared/src/pip';
import type { FeatureDirectory, FeatureRadar } from '../../../packages/shared/src/feature-map';
import { api } from './api';

export default function FeatureMap({
  project,
  access,
  coordinator,
  compare,
  openSource,
  startBuilder,
}: {
  project: Project;
  access: WorkspaceAccess;
  coordinator: () => void;
  compare: (action: Extract<PipAction, {kind: 'comparison'}>) => void;
  openSource: (state: string, path: string) => void;
  startBuilder: (context: {name: string; state: string; revision: string; path: string}) => Promise<void>;
}) {
  const root = '/projects/' + project.id,
    client = useQueryClient();
  const [expanded, expand] = useState(false),
    [selected, select] = useState('stable'),
    [paths, choose] = useState<string[]>([]);
  const [inspecting, inspect] = useState(false);
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(''),
    [error, setError] = useState('');
  const states = project.states.filter((s) => !s.archived);
  const source = states.find((s) => s.id === selected),
    state = source?.id ?? 'stable',
    revision = source?.head ?? project.stable;
  const role = access.roles[project.id],
    manage = access.admin || role === 'maintainer',
    edit = manage || role === 'contributor';
  const directory = useQuery({
    queryKey: ['confirmed-features', project.id, access.actor.id],
    queryFn: () => api<FeatureDirectory>(root + '/features'),
    enabled: expanded,
    refetchInterval: expanded ? 6000 : false,
  });
  const radar = useQuery({
    queryKey: ['pip', 'feature-radar', project.id, access.actor.id, states.map(s => s.head)],
    queryFn: () => api<FeatureRadar>(root + '/features/radar'),
    enabled: expanded && Boolean(directory.data?.features.length),
    refetchInterval: expanded ? 15000 : false,
  });
  const profile = useQuery({
    queryKey: ['feature-signals', project.id, access.actor.id, state, revision],
    queryFn: () => api<RepositoryProfile>(root + '/states/' + state + '/repository-profile?revision=' + revision),
    enabled: expanded && edit && inspecting,
    staleTime: Infinity,
  });
  const people = useQuery({
    queryKey: ['space-people', project.id, access.actor.id],
    queryFn: () => api<{ id: string; name: string }[]>(root + '/spaces/people'),
    enabled: expanded && access.membershipEnabled,
  });
  const assignees = useQuery({
    queryKey: ['feature-assignees', project.id, access.actor.id],
    queryFn: () => api<{ id: string; name: string }[]>(root + '/features/assignees'),
    enabled: expanded && manage && access.membershipEnabled,
    refetchInterval: expanded ? 15000 : false,
  });
  const targets = assignees.data?.filter(person => person.id !== access.actor.id) ?? [];
  async function act(work: () => Promise<void>) {
    setBusy(true);
    setMessage('');
    setError('');
    try {
      await work();
      await client.invalidateQueries({ queryKey: ['confirmed-features', project.id] });
      await client.invalidateQueries({ queryKey: ['pip', 'feature-radar', project.id] });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const knownPaths = paths.filter((path) => profile.data?.signals.some((s) => s.path === path));
  return (
    <section className="panel">
      <details onToggle={(e) => expand(e.currentTarget.open)}>
        <summary>Feature map and work ownership</summary>
        {expanded && (
          <div className="stack">
            {directory.isPending && <p role="status">Loading project features…</p>}
            {directory.data?.features.length === 0 && (
              <p>No features confirmed yet. A contributor can name a feature and link its source evidence.</p>
            )}
            {directory.data?.features.map((f) => (
              <article className="panel" key={f.id}>
                <h3>{f.name}</h3>
                <details>
                  <summary>Confirmed source · {f.revision.slice(0, 8)}</summary>
                  <p>
                    Recorded {new Date(f.confirmedAt).toLocaleDateString()} from{' '}
                    {project.states.find((s) => s.id === f.state)?.name ??
                      (f.state === 'stable' ? 'stable' : 'historical state')}
                    .
                  </p>
                  <ul>
                    {f.evidence.map((s) => (
                      <li key={s.path}>
                        <EvidenceFile base={root+'/states/'+f.state} revision={f.revision} path={s.path} kind={s.kind}/>
                      </li>
                    ))}
                  </ul>
                  {manage && (
                    <form
                      key={f.version}
                      className="actions"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const name = new FormData(e.currentTarget).get('name');
                        void act(async () => {
                          await api(root + '/features/' + f.id, 'PATCH', { name, version: f.version });
                          setMessage('Feature renamed.');
                        });
                      }}
                    >
                      <label>
                        Feature name
                        <input name="name" defaultValue={f.name} required maxLength={80} />
                      </label>
                      <button disabled={busy}>Rename feature</button>
                    </form>
                  )}
                </details>
                {f.work.length ? (
                  <>
                    <ul>
                      {f.work.map((w) => {
                        const target = states.find(state => state.id === w.state);
                        return <li key={w.id}>
                          {people.data?.find((p) => p.id === w.assignee)?.name ??
                            (w.assignee === access.actor.id ? access.actor.name : 'Project member')}{' '}
                          · {states.find((s) => s.id === w.state)?.name ?? 'Historical state'} ·{' '}
                          {w.status.replace('_', ' ')}
                          {w.claimedRevision && <> · <code title={w.claimedRevision}>{w.claimedRevision.slice(0, 8)}</code></>}
                          {target && <div className="actions">
                            <button onClick={() => openSource(target.id, w.target)}>Open in Code Studio</button>
                            {edit && access.membershipEnabled && w.assignee === access.actor.id && w.status !== 'done' &&
                              <button disabled={busy} onClick={() => void act(() => startBuilder({
                                name: f.name, state: target.id, revision: target.head, path: w.target,
                              }))}>Start private Builder conversation</button>}
                          </div>}
                        </li>;
                      })}
                    </ul>
                    <button onClick={coordinator}>Open Coordinator</button>
                  </>
                ) : (
                  <p>No work claimed.</p>
                )}
                <details>
                  <summary>State Radar</summary>
                  {radar.error ? <p role="alert">{radar.error.message}</p> : radar.data ? <>
                    <p>Current static reports for {radar.data.coverage.currentReports} of {radar.data.coverage.changedStates} changed states.</p>
                    {!radar.data.features[f.id]?.length && <p>No matching cross-state findings in current evidence.</p>}
                    {radar.data.features[f.id]?.map(finding => {
                      const action = finding.action;
                      if (action.kind !== 'comparison') return null;
                      const current = finding.evidence.every(item =>
                        states.some(state => state.id === item.state && state.head === item.revision));
                      return <div key={finding.id}>
                        <p>{finding.conclusion}</p>
                        <ul>
                          {finding.evidence.map(item => <li key={item.entity}>
                            {item.label} · <code>{item.revision?.slice(0, 8)}</code>
                            {item.paths?.map(path => <div key={path}><code>{path}</code></div>)}
                          </li>)}
                        </ul>
                        <button disabled={!current} onClick={() => compare(action)}>Compare current states</button>
                        {!current && <small>State revisions changed. Refresh project evidence before comparing.</small>}
                      </div>;
                    })}
                  </> : <p role="status">Loading cross-state evidence…</p>}
                </details>
                {edit && states.length > 0 && (
                  <form
                    className="actions"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const form = new FormData(e.currentTarget);
                      const target = states.find((s) => s.id === form.get('state'));
                      if (!target) return;
                      const assignee = form.get('assignee') || undefined;
                      void act(async () => {
                        await api(root + '/features/' + f.id + '/work', 'POST', {
                          state: target.id,
                          revision: target.head,
                          path: form.get('path'),
                          version: f.version, assignee,
                        });
                        setMessage(assignee ? 'Work assigned in Coordinator.' : 'Work linked to your state and Coordinator.');
                      });
                    }}
                  >
                    <label>
                      {manage ? 'Target development state' : 'My development state'}
                      <select name="state" required defaultValue="">
                        <option disabled value="">
                          Choose state
                        </option>
                        {states.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Work target
                      <select name="path">
                        {f.evidence.map((s) => (
                          <option key={s.path}>{s.path}</option>
                        ))}
                      </select>
                    </label>
                    {manage && targets.length > 0 && (
                      <label>Assign work to
                        <select name="assignee" defaultValue="">
                          <option value="">Myself</option>
                          {targets.map(person => <option value={person.id} key={person.id}>{person.name}</option>)}
                        </select>
                      </label>
                    )}
                    <button disabled={busy}>{manage ? 'Save work assignment' : 'Claim work in this state'}</button>
                  </form>
                )}
              </article>
            ))}
            {edit && (
              <details onToggle={(e) => inspect(e.currentTarget.open)}>
                <summary>Confirm a feature from source</summary>
                <label>
                  Evidence state
                  <select
                    value={state}
                    onChange={(e) => {
                      select(e.target.value);
                      choose([]);
                    }}
                  >
                    <option value="stable">Stable</option>
                    {states.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
                {profile.isPending && <p role="status">Inspecting revision {revision.slice(0, 8)}…</p>}
                {profile.data &&
                  (profile.data.signals.length ? (
                    <form
                      className="form"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const form = e.currentTarget,
                          name = new FormData(form).get('name');
                        void act(async () => {
                          await api(root + '/features', 'POST', { state, revision, name, paths: knownPaths });
                          form.reset();
                          choose([]);
                          setMessage('Feature confirmed with source evidence.');
                        });
                      }}
                    >
                      <fieldset>
                        <legend>Source evidence at {revision.slice(0, 8)} · choose up to eight</legend>
                        <div style={{ maxHeight: '14rem', overflowY: 'auto' }}>
                          {profile.data.signals.map((s) => (
                            <label className="checkbox" key={s.path}>
                              <input
                                type="checkbox"
                                checked={knownPaths.includes(s.path)}
                                disabled={busy || (!knownPaths.includes(s.path) && knownPaths.length >= 8)}
                                onChange={(e) =>
                                  choose(
                                    e.target.checked
                                      ? [...knownPaths, s.path]
                                      : knownPaths.filter((p) => p !== s.path),
                                  )
                                }
                              />
                              <span>
                                {s.path} · {s.kind}
                              </span>
                            </label>
                          ))}
                        </div>
                      </fieldset>
                      {!!profile.data.signalsOmitted && <p>{profile.data.signalsOmitted} more signals exceed the discovery limit.</p>}
                      <label>
                        Confirmed feature name
                        <input name="name" required maxLength={80} />
                      </label>
                      <button disabled={busy || !knownPaths.length}>Confirm feature</button>
                    </form>
                  ) : (
                    <p>
                      No supported entry points, routes, tests or configuration files were discovered at this
                      revision.
                    </p>
                  ))}
              </details>
            )}
            {(error || directory.error || profile.error || people.error || assignees.error) && (
              <p role="alert">
                {error || directory.error?.message || profile.error?.message || people.error?.message || assignees.error?.message}
              </p>
            )}
            {message && <p role="status">{message}</p>}
          </div>
        )}
      </details>
    </section>
  );
}

function EvidenceFile({base,revision,path,kind}:{base:string; revision:string; path:string;kind:string}){
  const [show,setShow]=useState(false);
  const result=useQuery({queryKey:['feature-source',base,revision,path],enabled:show,
    queryFn:()=>api<SourceFile>(base+'/file-version?'+new URLSearchParams({revision,path})),staleTime:Infinity});
  return <><button className="link" aria-expanded={show} onClick={()=>setShow(!show)}>{path}</button> · {kind}
    {show && (result.error ? <p role="alert">{result.error.message}</p> : result.data ?
      <><pre className="source-preview" style={{maxHeight:'18rem',overflow:'auto'}}>{result.data.content.slice(0,16000)}</pre>
        {result.data.content.length>16000 && <small>Showing the first 16,000 characters.</small>}</>
      : <p role="status">Reading the confirmed revision…</p>)}</>;
}
