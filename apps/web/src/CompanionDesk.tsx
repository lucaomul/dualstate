import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Briefing, CompanionJob } from '../../../packages/shared/src/companion';
import type { PipAction, PipTask } from '../../../packages/shared/src/pip';
import type { Project, SourceFile } from '../../../packages/shared/src/index';
import { href } from './navigation';
import { MemoryNotebook } from './CompanionMemory';
import { api } from './api';
import {TaskNotifications,TaskOperations} from './CompanionOperations';
import type {CompanionTaskCatalog} from '../../../packages/shared/src/companion';

export const briefingKey = (project: string, actor: string) => ['pip-briefing', project, actor];
export function CompanionDesk({
  project,
  actor,
  signed,
  canEdit,
  go,
  activity,
  state,
  candidate,
  quiet,
  tasks,
}: {
  project: Project;
  actor: string;
  signed: boolean;
  canEdit: boolean;
  go: (action: PipAction) => void;
  activity: () => void;
  state?: string;
  candidate?: { report: string; revision: string };
  quiet: boolean;
  tasks: PipTask[];
}) {
  const [open, setOpen] = useState(false),
    [selected, select] = useState(state ?? ''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [voice, setVoice] = useState(false);
  const [scope,setScope]=useState('');
  useEffect(()=>setScope(''),[project.id]);
  const client = useQueryClient();
  const url = '/projects/' + project.id + '/pip',
    key = briefingKey(project.id, actor);
  const brief = useQuery({
    queryKey: key,
    queryFn: () => api<Briefing>(url + '/briefing'),
    enabled: open,
    refetchInterval: open ? 10_000 : false,
  });
  const jobs = useQuery({
    queryKey: ['pip-jobs', project.id, actor],
    queryFn: () => api<CompanionJob[]>(url + '/jobs'),
    enabled: open && canEdit,
    refetchInterval: open && canEdit ? 5000 : false,
  });
  const catalog=useQuery({queryKey:['pip-task-catalog',project.id,actor],queryFn:()=>api<CompanionTaskCatalog>(url+'/task-catalog'),enabled:open&&canEdit,refetchInterval:open&&canEdit?5000:false});
  const scoped=scope?{team:scope}:{};
  const scopeReady=!scope||!!catalog.data?.teams.some(team=>team.id===scope);
  const schedulable=(kind:string)=>scopeReady&&catalog.data?.tasks.some(task=>task.kind===kind&&task.canSchedule);
  const mentions = useQuery({
    queryKey: ['mentions', project.id, actor],
    enabled: open && signed,
    queryFn: () =>
      api<{ id: number; room: string; title: string; name: string; revision: string }[]>(
        '/projects/' + project.id + '/spaces/mentions',
      ),
  });
  const data = brief.error ? undefined : brief.data;
  const target =
    project.states.find((x) => !x.archived && x.id === selected) ?? project.states.find((x) => !x.archived);
  async function act(fn: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await fn();
      await client.invalidateQueries({ queryKey: key });
      if (canEdit) await jobs.refetch();
    } catch (issue) {
      setError((issue as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const [recorded, inspect] = useState<{ state: string; revision: string; path: string }>();
  const historical = useQuery({
    queryKey: ['pip-recorded-file', project.id, actor, recorded],
    enabled: open && !!recorded,
    queryFn: () =>
      api<SourceFile>(
        '/projects/' +
          project.id +
          '/states/' +
          recorded!.state +
          '/file-version?' +
          new URLSearchParams({ path: recorded!.path, revision: recorded!.revision }),
      ),
  });
  useEffect(() => {
    if (!voice || !open || quiet || data?.quiet) window.speechSynthesis?.cancel();
    return () => {
      if (voice) window.speechSynthesis?.cancel();
    };
  }, [voice, open, quiet, data?.quiet]);
  const voiceEngine = typeof window !== 'undefined' && window.speechSynthesis;
  const localVoice = voiceEngine ? voiceEngine.getVoices().find((v) => v.localService) : undefined;
  const reference = target && { state: target.id, revision: target.head };
  return (
    <details className="pip-desk" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Briefing &amp; memory</summary>
      {open && (
        <div className="stack">
          <h3>Since your last acknowledgment</h3>
          {(error || brief.error || jobs.error) && (
            <p role="alert">{error || brief.error?.message || jobs.error?.message}</p>
          )}
          {brief.isPending && <p role="status">Opening project briefing…</p>}
          {data && (
            <>
              {!data.events.length && !data.activity.length && <p>No unread observations or recorded activity.</p>}
              {data.events.map((item) => (
                <article className="pip-finding" key={item.id}>
                  <small>
                    {item.finding.severity} · Observed {new Date(item.observed).toLocaleString()}
                  </small>
                  <strong>{item.finding.conclusion}</strong>
                  {item.finding.evidence.map((e, i) => (
                    <small key={i}>
                      {e.label} · {e.paths?.join(', ')} {e.revision?.slice(0, 12)}
                      {e.state &&
                        e.revision &&
                        e.paths?.map((path) => (
                          <button key={path} onClick={() => inspect({ state: e.state!, revision: e.revision!, path })}>
                            Read {path} at this revision
                          </button>
                        ))}
                    </small>
                  ))}
                  <button onClick={() => go(item.finding.action)}>Open related work</button>
                </article>
              ))}
              {recorded && (
                <section aria-label="Recorded source file">
                  <strong>{recorded.path}</strong> · <code>{recorded.revision}</code>
                  {historical.error ? (
                    <p role="alert">{historical.error.message}</p>
                  ) : historical.isFetching ? (
                    <p>Opening recorded file…</p>
                  ) : (
                    <pre className="patch">{historical.data?.content}</pre>
                  )}
                  <button onClick={() => inspect(undefined)}>Close recorded file</button>
                </section>
              )}
              {data.activity.length > 0 && (
                <>
                  <ul className="pip-evidence">
                    {data.activity.map((a) => (
                      <li key={a.id}>
                        <strong>{a.actor}</strong> · {a.action.replaceAll('_', ' ')} {a.path}{' '}
                        <code>{a.revision?.slice(0, 8)}</code>
                      </li>
                    ))}
                  </ul>
                  <button onClick={activity}>Inspect project activity</button>
                </>
              )}
              {data.scheduled?.map(job => (
                <article key={job.id} className="pip-finding">
                  <strong>Scheduled result</strong><small>{job.detail}</small>
                  {job.report && <button onClick={() => go({ kind: 'report', report: job.report! })}>Open scheduled candidate</button>}
                  <button disabled={busy} onClick={() => void act(() => api(url + '/jobs/' + job.id + '/acknowledge', 'PUT'))}>Mark scheduled result read</button>
                </article>
              ))}
              {(data.activity.length > 0 || data.events.length > 0) && (
                <button
                  disabled={busy}
                  onClick={() => void act(() => api(url + '/briefing/acknowledge', 'PUT', data.through))}
                >
                  {data.more ? 'Mark page read and continue' : 'Mark briefing read'}
                </button>
              )}
              <details>
                <summary>Briefing notifications</summary>
                <TaskNotifications url={url} actor={actor} busy={busy} act={act}/>
                <form
                  className="form"
                  key={data.policy.start + ':' + data.policy.end}
                  onSubmit={(e) => {
                    e.preventDefault();
                    const f = new FormData(e.currentTarget);
                    void act(() =>
                      api(url + '/briefing/policy', 'PUT', {
                        ...data.policy,
                        start: Number(f.get('start')),
                        end: Number(f.get('end')),
                      }),
                    );
                  }}
                >
                  <label>
                    Quiet from (UTC hour)
                    <input type="number" min={0} max={23} name="start" defaultValue={data.policy.start} required />
                  </label>
                  <label>
                    Until (UTC hour)
                    <input type="number" min={0} max={23} name="end" defaultValue={data.policy.end} required />
                  </label>
                  <small>Set both hours equal to disable quiet hours.</small>
                  <button disabled={busy}>Save quiet hours</button>
                </form>
                <div className="actions">
                  <button
                    disabled={busy}
                    onClick={() =>
                      void act(() =>
                        api(url + '/briefing/policy', 'PUT', {
                          ...data.policy,
                          snooze: data.policy.snooze > Date.now() ? 0 : Date.now() + 3600_000,
                        }),
                      )
                    }
                  >
                    {data.policy.snooze > Date.now() ? 'End snooze' : 'Snooze for one hour'}
                  </button>
                </div>
                <label className="checkbox">
                  <input
                    type="checkbox"
                    disabled={!localVoice || quiet || data.quiet}
                    checked={voice}
                    onChange={(e) => setVoice(e.target.checked)}
                  />
                  Enable local narration this session
                </label>
                {localVoice && voice && !quiet && !data.quiet && (
                  <button
                    onClick={() => {
                      const speech = new SpeechSynthesisUtterance(
                        data.events.length +
                          ' unread findings and ' +
                          data.activity.length +
                          ' activity records. ' +
                          (data.events[0]?.finding.conclusion ?? ''),
                      );
                      speech.voice = localVoice;
                      window.speechSynthesis.speak(speech);
                    }}
                  >
                    Read briefing aloud
                  </button>
                )}
                {!localVoice && <small>This browser has no local narration voice available.</small>}
              </details>
            </>
          )}
          {!!tasks.length && (
            <details>
              <summary>My assigned work ({tasks.length})</summary>
              {tasks.map((t) => (
                <article key={t.id} className="pip-finding">
                  <strong>{t.title}</strong>
                  <code>{t.target}</code>
                  <button
                    onClick={() =>
                      go(t.state ? { kind: 'state', state: t.state, path: t.target } : { kind: 'coordination' })
                    }
                  >
                    Open assigned work
                  </button>
                </article>
              ))}
            </details>
          )}
          {signed && !mentions.error && !!mentions.data?.length && (
            <details>
              <summary>Project mentions</summary>
              {mentions.data.map((m) => (
                <p key={m.id}>
                  <a href={href({ page: 'Builder', project: project.id, room: m.room })}>
                    {m.name} mentioned you in {m.title}
                  </a>{' '}
                  · <code>{m.revision.slice(0, 8)}</code>
                </p>
              ))}
            </details>
          )}
          {signed && <MemoryNotebook title="My private memory" url="/pip/memories" actor={actor} write />}
          <MemoryNotebook
            title="Shared project memory"
            url={url + '/memories'}
            actor={actor}
            write={canEdit}
            reference={reference}
          />
          {canEdit && (
            <details>
              <summary>Scheduled analysis</summary>
              <div className="stack">
                {catalog.error&&<p role="alert">{catalog.error.message}</p>}
                <label>Task authorization scope<select value={scope} onChange={event=>setScope(event.target.value)}><option value="">Current project access</option>{catalog.data?.teams.map(team=><option key={team.id} value={team.id}>{team.name}</option>)}{!scopeReady&&<option value={scope}>Selected team no longer authorized</option>}</select></label>
                <small>Team-scoped tasks require this team’s current membership and contributor grant at execution time. Results remain private to you.</small>
                {target && (
                  <form
                    className="form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const delaySeconds = Number(new FormData(e.currentTarget).get('delay'));
                      void act(() =>
                        api(url + '/jobs', 'POST', { state: target.id, revision: target.head, delaySeconds,...scoped }),
                      );
                    }}
                  >
                    <label>
                      State to analyze
                      <select value={target.id} onChange={(e) => select(e.target.value)}>
                        {project.states
                          .filter((x) => !x.archived)
                          .map((x) => (
                            <option key={x.id} value={x.id}>
                              {x.name}
                            </option>
                          ))}
                      </select>
                    </label>
                    <label>
                      Run analysis
                      <select name="delay">
                        <option value={0}>As soon as available</option>
                        <option value={300}>In five minutes</option>
                        <option value={3600}>In one hour</option>
                      </select>
                    </label>
                    <small>Checks revision {target.head.slice(0, 12)} while the service is online.</small>
                    <button disabled={busy||!schedulable('analysis')}>Schedule analysis</button>
                  </form>
                )}
                {candidate && <form className="form" key={candidate.revision} onSubmit={event => {
                  event.preventDefault();
                  const delaySeconds = Number(new FormData(event.currentTarget).get('delay'));
                  const button = (event.nativeEvent as SubmitEvent).submitter;
                  const mode = button instanceof HTMLButtonElement && ['review','recurring'].includes(button.value) ? 'candidate-review' : 'candidate-check';
                  const recurrence = button instanceof HTMLButtonElement && button.value === 'recurring'
                    ? { occurrences: 3, intervalSeconds: 300 } : undefined;
                  void act(() => api(url + '/jobs/' + mode, 'POST', { ...candidate, delaySeconds, recurrence,...scoped }));
                }}>
                  <label>Queue isolated candidate checks
                    <select name="delay">
                      <option value={0}>As soon as available</option>
                      <option value={300}>In five minutes</option>
                      <option value={3600}>In one hour</option>
                    </select>
                  </label>
                  <small>Candidate revision {candidate.revision.slice(0, 12)}</small>
                  <button disabled={busy||!schedulable('candidate_check')}>Schedule candidate checks</button>
                  <button disabled={busy||!schedulable('candidate_review')} value="review">Schedule review summary</button>
                  <button disabled={busy||!schedulable('candidate_review')} value="recurring">Schedule three reviews five minutes apart</button>
                </form>}
                {!jobs.error &&
                  jobs.data?.map((job) => (
                    <article key={job.id} className="pip-finding">
                      <strong>
                        {job.status} · {job.kind === 'candidate_review' ? 'Candidate review summary' : job.report ? 'Candidate check request' : project.states.find((x) => x.id === job.state)?.name ?? 'Development state'}
                      </strong>
                      <code>{job.revision.slice(0, 12)}</code>
                      <small>{job.series && `Review ${job.occurrence} of ${job.occurrences} · `}{job.detail}</small>
                      {job.report && <button onClick={() => go({ kind: 'report', report: job.report! })}>Open candidate and checks</button>}
                      {job.analysis?.map((d, i) => (
                        <div key={i}>
                          <code>
                            {d.path}:{d.line}
                          </code>
                          <small>
                            TS{d.code} · {d.message}
                          </small>
                          {project.states.some((s) => s.id === job.state && s.head === job.revision) && (
                            <button onClick={() => go({ kind: 'state', state: job.state, path: d.path })}>
                              Open diagnostic file
                            </button>
                          )}
                        </div>
                      ))}
                      <TaskOperations job={job} url={url} actor={actor} busy={busy} act={act}/>
                      {['queued', 'paused'].includes(job.status) && (!job.series||job.seriesStatus!=='paused') && (
                        <button disabled={busy} onClick={() => void act(() => api(url + '/jobs/' + job.id, 'PATCH', { paused: job.status === 'queued' }))}>
                          {job.status === 'queued' ? 'Pause task' : 'Resume task'}
                        </button>
                      )}
                      {['queued', 'running', 'paused'].includes(job.status) && (
                        <button disabled={busy} onClick={() => void act(() => api(url + '/jobs/' + job.id, 'DELETE'))}>
                          {job.kind === 'candidate_review' ? 'Cancel scheduled review' : job.report ? 'Cancel scheduled candidate checks' : 'Cancel scheduled analysis'}
                        </button>
                      )}
                    </article>
                  ))}
              </div>
            </details>
          )}
        </div>
      )}
    </details>
  );
}
