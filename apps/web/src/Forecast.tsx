import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Project, ForecastCombination } from '../../../packages/shared/src/index';
import { api } from './api';
import { href } from './navigation';

export function Forecast({ project, canEdit }: { project: Project; canEdit: boolean }) {
  const [open, setOpen] = useState(false),
    [selected, select] = useState<string[]>([]),
    [busy, setBusy] = useState(false),
    [message, notify] = useState('');
  const endpoint = '/projects/' + project.id + '/forecasts';
  const recent = useQuery({
    queryKey: ['forecast', project.id],
    queryFn: () => api<ForecastCombination[]>(endpoint),
    enabled: open,
    refetchInterval: open ? 10000 : false,
  });
  const options = project.states.filter((row) => !row.archived),
    inputs = selected.map((id) => options.find((row) => row.id === id)).filter((s) => !!s);
  async function simulate() {
    setBusy(true);
    notify('');
    try {
      const data = await api<{ reused: boolean }>(endpoint, 'POST', {
        stable: project.stable,
        states: inputs.map((s) => ({ id: s.id, head: s.head })),
      });
      await recent.refetch();
      notify(data.reused ? 'Opened the existing forecast for these revisions.' : 'Combined the selected revisions.');
    } catch (issue) {
      notify((issue as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="panel" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Compatibility forecast</summary>
      {open && (
        <div className="stack">
          {canEdit && (
            <fieldset>
              <legend>Select two to four states in merge order</legend>
              {options.map((s) => (
                <label key={s.id} className="checkbox">
                  <input
                    type="checkbox"
                    checked={selected.includes(s.id)}
                    disabled={busy || (!selected.includes(s.id) && inputs.length >= 4)}
                    onChange={(e) =>
                      select(
                        e.target.checked ? [...inputs.map((s) => s.id), s.id] : selected.filter((id) => id !== s.id),
                      )
                    }
                  />
                  {s.name} · <code>{s.head.slice(0, 8)}</code>
                </label>
              ))}
              {inputs.length > 0 && <p>{inputs.map((s) => s.name).join(' → ')}</p>}
              <button disabled={busy || inputs.length < 2} onClick={() => void simulate()}>
                {busy ? 'Building forecast…' : 'Simulate combination'}
              </button>
            </fieldset>
          )}
          {message && <p role="status">{message}</p>}
          {recent.error && <p role="alert">{recent.error.message}</p>}
          {!recent.error &&
            recent.data?.map((r) => {
              const stale =
                r.stable !== project.stable ||
                r.states.some((s) => !options.some((o) => o.id === s.id && o.head === s.head));
              return (
                <article className="pip-finding" key={r.report}>
                  <strong>
                    {r.states.map((s) => project.states.find((x) => x.id === s.id)?.name ?? s.id).join(' + ')}
                  </strong>
                  <small>
                    {r.approved ? 'Integrated' : stale ? 'Inputs changed' : 'Current inputs'} ·{' '}
                    {r.conflicts.length
                      ? r.conflicts.length + ' Git conflict paths'
                      : 'Git candidate ' + r.candidate?.slice(0, 10)}
                  </small>
                  <small>
                    {r.diagnostics === null ? 'Compiler evidence unavailable' : r.diagnostics + ' compiler diagnostics'}{' '}
                    · Checks {r.checks.check?.status ?? (r.checks.configured ? 'not requested' : 'unavailable')}
                  </small>
                  <a href={href({ page: 'Integration Sandbox', project: project.id, report: r.report })}>
                    Review this combination
                  </a>
                </article>
              );
            })}
          {recent.data?.length === 0 && <p>No combinations have been simulated yet.</p>}
        </div>
      )}
    </details>
  );
}
