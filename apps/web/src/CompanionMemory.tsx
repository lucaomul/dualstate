import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { CompanionMemory } from '../../../packages/shared/src/companion';
import { api } from './api';

type Row = CompanionMemory & { editable: boolean };
export function MemoryNotebook({
  url,
  actor,
  title,
  write,
  reference,
}: {
  url: string;
  actor: string;
  title: string;
  write: boolean;
  reference?: { state: string; revision: string };
}) {
  const [open, setOpen] = useState(false),
    [editing, edit] = useState<Row>(),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const query = useQuery({
    queryKey: ['pip-memory', url, actor],
    queryFn: () => api<Row[]>(url),
    enabled: open,
    refetchInterval: open ? 15_000 : false,
  });
  async function act(work: () => Promise<unknown>) {
    setError('');
    setBusy(true);
    try {
      await work();
      edit(undefined);
      await query.refetch();
    } catch (issue) {
      setError((issue as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{title}</summary>
      {open && (
        <div className="stack pip-notebook">
          {query.isLoading && <p role="status">Opening notebook…</p>}
          {(error || query.error) && <p role="alert">{error || query.error?.message}</p>}
          {!query.error && query.data && (
            <>
              {!query.data.length && <small>No saved notes.</small>}
              {query.data.map((row) => (
                <article key={row.id} className="pip-finding">
                  <strong>
                    {row.pinned ? 'Pinned · ' : ''}
                    {row.note}
                  </strong>
                  <small>
                    Recorded by a user · {row.source} · Expires {new Date(row.expires).toLocaleDateString()}
                  </small>
                  {row.revision && <code title={row.revision}>{row.revision.slice(0, 12)}</code>}
                  {row.editable && (
                    <div className="actions">
                      <button onClick={() => edit(row)}>Edit note</button>
                      <button
                        disabled={busy}
                        onClick={() => {
                          if (window.confirm('Delete this saved note?'))
                            void act(() => api(url + '/' + row.id, 'DELETE', { version: row.version }));
                        }}
                      >
                        Delete note
                      </button>
                    </div>
                  )}
                </article>
              ))}
              {write && (
                <form
                  className="form"
                  key={editing?.id ?? 'new'}
                  onSubmit={(e) => {
                    e.preventDefault();
                    const form = e.currentTarget,
                      values = new FormData(form);
                    void act(async () => {
                      await api(url + (editing ? '/' + editing.id : ''), editing ? 'PUT' : 'POST', {
                        note: values.get('note'),
                        source: values.get('source'),
                        days: Number(values.get('days')),
                        pinned: values.has('pinned'),
                        ...(editing
                          ? { version: editing.version, revision: editing.revision }
                          : values.has('link')
                            ? reference
                            : {}),
                      });
                      form.reset();
                    });
                  }}
                >
                  <label>
                    Memory note
                    <textarea
                      required
                      maxLength={600}
                      name="note"
                      defaultValue={editing?.note}
                      placeholder="What should Pip remember?"
                    />
                  </label>
                  <label>
                    Source or decision reference
                    <input
                      required
                      maxLength={180}
                      name="source"
                      defaultValue={editing?.source}
                      placeholder="For example, the December API review"
                    />
                  </label>
                  <label>
                    Keep after saving
                    <select name="days" defaultValue={30}>
                      <option value={7}>7 days</option>
                      <option value={30}>30 days</option>
                      <option value={90}>90 days</option>
                    </select>
                  </label>
                  <label className="checkbox">
                    <input type="checkbox" name="pinned" defaultChecked={editing?.pinned} />
                    Pin to top
                  </label>
                  {!editing && reference && (
                    <label className="checkbox">
                      <input type="checkbox" name="link" />
                      Link current revision {reference.revision.slice(0, 8)}
                    </label>
                  )}
                  <div className="actions">
                    <button disabled={busy}>{editing ? 'Update memory' : 'Save memory'}</button>
                    {editing && (
                      <button type="button" onClick={() => edit(undefined)}>
                        Cancel edit
                      </button>
                    )}
                  </div>
                </form>
              )}
            </>
          )}
        </div>
      )}
    </details>
  );
}
