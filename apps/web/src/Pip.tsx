import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, ListTodo, X } from 'lucide-react';
import type { FormEvent } from 'react';
import type { Project } from '../../../packages/shared/src/index';
import type { PipAction, PipExpression, PipFinding, PipSnapshot, PipTask } from '../../../packages/shared/src/pip';
import { api } from './api';
import { commandFindings, parsePipCommand, pipCommands, pipDialogue, pipMood, selectPipIssue } from './pip-dialogue';
import type { PipCommand } from './pip-dialogue';

const assets = import.meta.glob('./assets/pip/*.webp', { eager: true, import: 'default', query: '?url' }) as Record<string, string>;
const preferencesKey = 'dualstate-pip-preferences';
const activityNames = {
  state_created: 'created a development state', file_saved: 'committed a file', file_changed: 'changed a file path',
  analysis_queued: 'requested analysis', candidate_built: 'prepared a candidate', checks_queued: 'requested checks',
  checks_finished: 'received a check result', candidate_approved: 'approved an integration', resolution_discussed: 'left a resolution note',
};
type Preferences = { quiet: boolean; personality: boolean; reduced: boolean };
function preferences(): Preferences {
  try {
    const saved = JSON.parse(localStorage.getItem(preferencesKey) ?? '{}');
    return { quiet: saved.quiet === true, personality: saved.personality !== false, reduced: saved.reduced === true };
  } catch { return { quiet: false, personality: true, reduced: false }; }
}

function Character({ expression, reduced }: { expression: PipExpression; reduced: boolean }) {
  const [unavailable, setUnavailable] = useState(false);
  const source = assets['./assets/pip/' + expression + '.webp'] ?? assets['./assets/pip/idle.webp'];
  if (!source || unavailable) return <span className="pip-text-avatar" aria-hidden="true">Pip</span>;
  return <img className="pip-character" src={source} alt="" data-expression={expression}
    data-reduced={reduced} width={64} height={64} onError={() => setUnavailable(true)} />;
}

type Props = { project: Project; actor: string; report?: string; state?: string; coordinator: boolean; proactive?: boolean;
  canEdit: boolean; openAction: (action: PipAction) => void; openActivity: () => void };
export default function Pip({ project, actor, report, coordinator, proactive = false, canEdit, openAction, openActivity, state }: Props) {
  const client = useQueryClient();
  const url = '/projects/' + project.id + '/pip';
  const queryKey = ['pip', project.id, actor];
  const trigger = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const notified = useRef(new Set<string>());
  const lastAlert = useRef(0);
  const [alert, setAlert] = useState<{ id: string; text: string }>();
  const [prefs, setPrefs] = useState(preferences);
  const [expanded, setExpanded] = useState(false);
  const [command, setCommand] = useState<PipCommand>('problems');
  const [input, setInput] = useState('');
  const [unknown, setUnknown] = useState(false);
  const [error, setError] = useState('');
  const [pending, setPending] = useState('');
  const [editing, setEditing] = useState<PipTask>();
  const [followUp, setFollowUp] = useState('');
  const activityKey = 'pip-activity:' + actor + ':' + project.id;
  const [seen] = useState(() => Number(localStorage.getItem(activityKey) ?? 0));
  const observing = expanded || coordinator || proactive;
  const snapshot = useQuery({ queryKey, queryFn: () => api<PipSnapshot>(url), enabled: observing,
    refetchInterval: expanded || coordinator ? 15_000 : proactive ? 60_000 : false,
    refetchOnWindowFocus: false, staleTime: 8_000 });
  const all = observing ? snapshot.data?.findings ?? [] : [];
  const current = all.filter(item => item.disposition !== 'dismissed');
  const contextual = report ? current.filter(item => item.action.kind === 'report' && item.action.report === report) : current;
  const issue = selectPipIssue(contextual);
  const mood = pipMood(issue, { loading: observing && snapshot.isPending, examining: expanded && command !== 'problems',
    integrated: contextual.some(item => item.rule === 'integrated') });
  const alertId = issue?.severity === 'blocker' && !issue.disposition ? issue.id : undefined;
  const alertMessage = alertId && issue ? pipDialogue(issue, prefs.personality).text : '';
  const alertCooldown = alertId && issue ? pipDialogue(issue, prefs.personality).cooldown : 0;
  const visible = commandFindings(command, all, report);
  const recent = snapshot.data?.activity ?? [];
  const activeMilestone = snapshot.data?.milestones.find(item => item.status === 'active');
  useEffect(() => {
    if (expanded) heading.current?.focus();
  }, [expanded]);
  useEffect(() => {
    if (prefs.quiet || expanded || coordinator || !alertId || notified.current.has(alertId)) return;
    if (Date.now() - lastAlert.current < alertCooldown) return;
    lastAlert.current = Date.now();
    notified.current.add(alertId);
    // Defer this noncritical UI notification until the current render commits.
    const show = window.setTimeout(() => setAlert({ id: alertId, text: alertMessage }), 0);
    const hide = window.setTimeout(() => setAlert(undefined), 6_000);
    return () => { window.clearTimeout(show); window.clearTimeout(hide); };
  }, [alertId, alertMessage, alertCooldown, expanded, coordinator, prefs.quiet]);

  function savePrefs(next: Preferences) {
    setPrefs(next);
    if (next.quiet) setAlert(undefined);
    localStorage.setItem(preferencesKey, JSON.stringify(next));
  }
  function select(next: PipCommand) {
    setCommand(next); setUnknown(false);
    if (next === 'changes' && recent[0]) localStorage.setItem(activityKey, String(Math.max(seen, recent[0].id)));
  }
  function close() { setExpanded(false); setAlert(undefined); requestAnimationFrame(() => trigger.current?.focus()); }
  function go(action: PipAction) {
    if (!coordinator) close();
    openAction(action);
  }
  async function mutate(label: string, operation: () => Promise<unknown>) {
    setPending(label); setError('');
    try { await operation(); await client.invalidateQueries({ queryKey }); }
    catch (issue) { setError(issue instanceof Error ? issue.message : 'Pip could not complete the request.'); }
    finally { setPending(''); }
  }
  async function saveTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const fields = { title: values.get('title'), target: values.get('target'), state: values.get('state') || undefined,
      assignee: values.get('assignee') || undefined, status: values.get('status'), milestone: values.get('milestone') || undefined,
      dependsOn: values.get('dependsOn') || undefined, criteria: values.get('criteria') || undefined,
      decision: values.get('decision') || undefined, pullRequest: values.get('pullRequest') || undefined };
    await mutate('Saving work item…', async () => {
      await api(url + '/tasks' + (editing ? '/' + editing.id : ''), editing ? 'PUT' : 'POST',
        editing ? { ...fields, updatedAt: editing.updatedAt } : fields);
      setEditing(undefined); setFollowUp(''); form.reset();
    });
  }
  function findingCard(item: PipFinding) {
    const dialogue = pipDialogue(item, prefs.personality);
    return <li className="pip-finding" key={item.id}>
      <div className="actions"><span className={'badge ' + (item.severity === 'blocker' || item.severity === 'warning' ? 'warning' : '')}>{item.severity}</span>
        {item.disposition && <small>{item.disposition}</small>}</div>
      <p><strong>{dialogue.text}</strong></p>
      <details>
        <summary>Show evidence</summary>
        {dialogue.text !== item.conclusion && <p>{item.conclusion}</p>}
        <p>{item.recommendation}</p>
        <ul className="pip-evidence">{item.evidence.map(evidence => <li key={evidence.source + ':' + evidence.entity}>
          <strong>{evidence.label}</strong> · {evidence.source}{evidence.revision && <> · <code title={evidence.revision}>{evidence.revision.slice(0, 8)}</code></>}
          {(evidence.symbols ?? evidence.paths)?.map(path => <code key={path}>{path}</code>)}
        </li>)}</ul>
        <small>{item.ruleId} · v{item.version} · evidence observed at {new Date(item.evidence[0].observedAt).toLocaleTimeString()}</small>
      </details>
      <div className="actions"><button onClick={() => go(item.action)}>
        {item.action.kind === 'comparison' ? 'Compare changes' : item.action.kind === 'report' ? 'Open integration report' : 'Open Coordinator'} <ArrowUpRight size={13} />
      </button>
        {!item.disposition && <button disabled={!!pending} onClick={() => void mutate('Acknowledging…',
          () => api(url + '/findings/' + item.id, 'PUT', { disposition: 'acknowledged' }))}>Acknowledge</button>}
        {item.severity !== 'blocker' && !item.disposition && <button disabled={!!pending} onClick={() => void mutate('Dismissing…',
          () => api(url + '/findings/' + item.id, 'PUT', { disposition: 'dismissed' }))}>Dismiss</button>}
        {coordinator && canEdit && item.action.kind === 'comparison' && <button onClick={() => {
          const value = item.evidence[0].paths?.[0] ?? '';
          setEditing(undefined); setFollowUp(value); setCommand('working');
        }}>Create follow-up</button>}
      </div>
    </li>;
  }
  const taskForm = coordinator && canEdit && <form className="form pip-task-form" key={editing?.id + ':' + editing?.updatedAt + ':' + followUp}
    onSubmit={saveTask}>
    <h3>{editing ? 'Edit work item' : 'New work item'}</h3>
    <label>Work item title<input name="title" defaultValue={editing?.title} maxLength={140} required /></label>
    <label>Implementation path<input name="target" defaultValue={editing?.target ?? followUp} placeholder="src/auth.ts" maxLength={240} required /></label>
    <label>Development state<select name="state" defaultValue={editing?.state ?? state ?? ''}>
      <option value="">No state</option>{project.states.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
    <label>Assignee<select name="assignee" defaultValue={editing?.assignee ?? ''}><option value="">Unassigned</option>
      {snapshot.data?.people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label>
    <label>Work status<select name="status" defaultValue={editing?.status ?? 'open'}><option value="open">Open</option>
      <option value="in_progress">In progress</option><option value="done">Done</option></select></label>
    <label>Milestone<select name="milestone" defaultValue={editing ? editing.milestone ?? '' : activeMilestone?.id ?? ''}>
      <option value="">No milestone</option>{snapshot.data?.milestones.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>
    <details><summary>Work item details</summary><div className="form">
      <label>Depends on<select name="dependsOn" defaultValue={editing?.dependsOn ?? ''}>
        <option value="">No dependency</option>{snapshot.data?.tasks.filter(item => item.id !== editing?.id)
          .map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>
      <label>Completion criteria<textarea name="criteria" rows={2} maxLength={800} defaultValue={editing?.criteria} /></label>
      <label>Decision<textarea name="decision" rows={2} maxLength={800} defaultValue={editing?.decision} /></label>
      <label>GitHub pull request URL<input type="url" name="pullRequest" maxLength={220} defaultValue={editing?.pullRequest} /></label>
    </div></details>
    <div className="actions"><button className="primary" disabled={!!pending}>Save work item</button>{editing &&
      <button type="button" onClick={() => setEditing(undefined)}>Cancel edit</button>}</div>
  </form>;
  const panel = <section className={coordinator ? 'panel pip-coordinator' : 'pip-panel'} aria-label={coordinator ? 'Project coordination' : 'Pip companion'}
    onKeyDown={event => { if (!coordinator && event.key === 'Escape') { event.stopPropagation(); close(); } }}>
    <header className="pip-heading"><Character key={issue?.id} expression={mood} reduced={prefs.reduced} />
      <div><h2 ref={heading} tabIndex={-1}>{coordinator ? 'Pip Coordinator' : 'Pip'}</h2><small>{project.name}</small></div>
      {!coordinator && <button className="icon" aria-label="Close Pip" onClick={close}><X size={17} /></button>}</header>
    <form className="pip-command actions" onSubmit={event => {
      event.preventDefault();
      const parsed = parsePipCommand(input);
      if (parsed) { select(parsed); setInput(''); } else setUnknown(true);
    }}>
      <label>Ask Pip<input value={input} onChange={event => setInput(event.target.value)} placeholder="Show overlapping work" maxLength={150} /></label>
      <button>Ask</button>
    </form>
    {unknown && <p role="status">I don’t know that command yet. Try one below.</p>}
    <details className="pip-commands" open={coordinator || undefined}><summary>Suggested commands</summary>
      <div className="actions">{pipCommands.filter(item => !input || item.label.toLowerCase().includes(input.toLowerCase()) || unknown)
        .map(item => <button key={item.id} onClick={() => { select(item.id); setInput(''); }} aria-pressed={command === item.id}>{item.label}</button>)}</div>
    </details>
    {snapshot.isPending && <p role="status">Checking project evidence…</p>}
    {(error || snapshot.error) && <p role="alert" className="notice error">{error || snapshot.error?.message}</p>}
    {pending && <p role="status">{pending}</p>}
    {snapshot.data && <p className="muted">{snapshot.data.coverage.currentReports}/{snapshot.data.coverage.changedStates} changed states have current analysis.
      {' '}{snapshot.data.coverage.checksConfigured ? 'Check findings use recorded results.' : 'Isolated checks are unavailable.'}</p>}
    {command === 'working' ? <>
      {coordinator && <details>
        <summary>Milestones</summary>
        <div className="stack">
          {activeMilestone ? <div className="actions"><strong>{activeMilestone.title}</strong>
            {canEdit && <button disabled={!!pending} onClick={() => void mutate('Completing milestone…',
              () => api(url + '/milestones/' + activeMilestone.id + '/complete', 'POST'))}>Complete milestone</button>}</div>
            : <p className="muted">No active milestone.</p>}
          {canEdit && !activeMilestone && <form className="actions" onSubmit={event => {
            event.preventDefault();
            const form = event.currentTarget;
            const title = new FormData(form).get('title');
            void mutate('Starting milestone…', async () => { await api(url + '/milestones', 'POST', { title }); form.reset(); });
          }}><label>Milestone title<input name="title" maxLength={80} required /></label><button disabled={!!pending}>Start milestone</button></form>}
          {snapshot.data?.milestones.filter(item => item.status === 'completed').map(item =>
            <small key={item.id}>{item.title} · Completed</small>)}
        </div>
      </details>}
      {coordinator ? taskForm : <button onClick={() => go({ kind: 'coordination' })}><ListTodo size={16} /> Open Coordinator</button>}
      <ul className="pip-findings">{snapshot.data?.tasks.map(task => <li className="pip-finding" key={task.id}>
        <strong>{task.title}</strong><code>{task.target}</code>
        <small>{task.status.replace('_', ' ')} · {snapshot.data.people.find(person => person.id === task.assignee)?.name ?? 'Unassigned'}
          {task.state && ' · ' + (project.states.find(item => item.id === task.state)?.name ?? 'State unavailable')}</small>
        {task.milestone && <small>{snapshot.data.milestones.find(item => item.id === task.milestone)?.title}</small>}
        {task.dependsOn && <small>Depends on {snapshot.data.tasks.find(item => item.id === task.dependsOn)?.title ?? 'another work item'}</small>}
        {task.criteria && <p>{task.criteria}</p>}{task.decision && <p>{task.decision}</p>}
        {task.pullRequest && <a className="link" href={task.pullRequest} target="_blank" rel="noreferrer">Open GitHub pull request</a>}
        {coordinator && canEdit && <button onClick={() => setEditing(task)}>Edit work item</button>}
      </li>)}</ul>
      {snapshot.data?.tasks.length === 0 && <p className="muted">No work items yet.</p>}
    </> : command === 'changes' ? <>
      <p>{seen ? 'Recent project activity since your last activity view.' : 'Recent recorded project activity.'}</p>
      <ul className="pip-evidence">{recent.filter(item => item.id > seen).map(item =>
        <li key={item.id}><strong>{item.actor}</strong> {activityNames[item.action]} {item.revision && <code>{item.revision.slice(0, 8)}</code>}</li>)}</ul>
      <button onClick={() => { if (!coordinator) close(); openActivity(); }}>Open project activity</button>
    </> : <>
      {coordinator && <button onClick={() => select('working')}><ListTodo size={16} /> Manage work items</button>}
      {snapshot.data && visible.length === 0 && <p className="muted">No recorded findings match this view.</p>}
      <ul className="pip-findings">{visible.slice(0, coordinator ? 150 : 8).map(findingCard)}</ul>
    </>}
    <details><summary>Pip history</summary><ul className="pip-evidence">
      {snapshot.data?.history.map(item => <li key={item.id}>
        <strong>{snapshot.data.people.find(person => person.id === item.actor)?.name ?? 'Former project member'}</strong>
        {' · '}{item.action.replaceAll('_', ' ')} · <time dateTime={item.at}>{new Date(item.at).toLocaleString()}</time>
      </li>)}
      {snapshot.data?.history.length === 0 && <li>No recorded Pip actions yet.</li>}
    </ul></details>
    <details><summary>Pip preferences</summary><div className="stack">
      <label className="checkbox"><input type="checkbox" checked={prefs.quiet} onChange={event => savePrefs({ ...prefs, quiet: event.target.checked })} /> Quiet mode</label>
      <label className="checkbox"><input type="checkbox" checked={prefs.personality} onChange={event => savePrefs({ ...prefs, personality: event.target.checked })} /> Personality</label>
      <label className="checkbox"><input type="checkbox" checked={prefs.reduced} onChange={event => savePrefs({ ...prefs, reduced: event.target.checked })} /> Reduce character motion</label>
    </div></details>
  </section>;
  if (coordinator) return panel;
  return <div className="pip-overlay">
    {expanded ? panel : <>
      {alert && alert.id === alertId && !prefs.quiet && <p className="pip-bubble" role="status">{alert.text}</p>}
      <button ref={trigger} className="pip-launcher" aria-label="Open Pip" aria-expanded={false} onClick={() => { setExpanded(true); setAlert(undefined); }}>
        <Character expression={mood} reduced={prefs.reduced} />
        {issue && !prefs.quiet && <span className="pip-dot" aria-label="Project needs attention" />}
      </button>
    </>}
  </div>;
}
