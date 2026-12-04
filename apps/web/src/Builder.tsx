import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Project, SourceFile, WorkspaceAccess } from '../../../packages/shared/src/index';
import { api } from './api';
import { BuilderStream } from './BuilderStream';
import { insertProposalDraft } from './drafts';

type Room = { id: string; title: string; kind: 'discussion' | 'assistant' | 'direct'; recipient: string | null; owner: string; state: string; revision: string };
type Message = {
  id: number;
  role: string;
  name: string;
  text: string;
  status: string;
  path: string | null;
  revision: string;
};
export function Builder({
  project,
  access,
  open,
  initial,
  roomLink,
}: {
  roomLink?: string;
  initial?: { room: string; request: string; path: string; revision: string; draft?: boolean };
  project: Project;
  access: WorkspaceAccess;
  open: (state: string, path: string, split?: boolean) => void;
}) {
  const client = useQueryClient();
  const base = '/projects/' + project.id + '/spaces';
  const [selected, select] = useState(roomLink ?? initial?.room ?? ''),
    [provider, setProvider] = useState('openai'),
    [model, setModel] = useState('');
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const writable = access.admin || ['contributor', 'maintainer'].includes(access.roles[project.id]);
  const rooms = useQuery({
    queryKey: ['spaces', project.id, access.actor.id],
    queryFn: () => api<Room[]>(base),
    enabled: access.membershipEnabled,
    refetchInterval: 5000,
  });
  const [audience, setAudience] = useState('discussion');
  const [cursor, pageHistory] = useState<{ room: string; before: number }>();
  const roomId = selected || rooms.data?.[0]?.id;
  const endpoint = base + '/' + roomId;
  const before = roomId && cursor?.room === roomId ? cursor.before : undefined;
  const thread = useQuery({
    queryKey: ['thread', project.id, roomId, access.actor.id, before],
    enabled: !!roomId,
    queryFn: () =>
      api<{ room: Room; messages: Message[]; before: number | null; active: boolean }>(
        endpoint + (before ? '?before=' + before : ''),
      ),
    refetchInterval: (q) => (q.state.data?.active ? 1500 : 3500),
  });
  const room = thread.data?.room ?? rooms.data?.find((r) => r.id === roomId);
  const fix = room && initial?.room === room.id ? initial : undefined;
  const mentions = useQuery({
    queryKey: ['mentions', project.id, access.actor.id],
    enabled: access.membershipEnabled,
    queryFn: () =>
      api<{ id: number; room: string; title: string; name: string; revision: string; text: string }[]>(
        base + '/mentions',
      ),
    refetchInterval: 5000,
  });
  const people = useQuery({
    queryKey: ['space-people', project.id, access.actor.id],
    enabled: access.membershipEnabled && writable,
    queryFn: () => api<{ id: string; name: string; handle?:string|null }[]>(base + '/people'),
    refetchInterval: 15000,
  });
  const providers = useQuery({
    queryKey: ['provider-keys', access.actor.id],
    queryFn: () => api<{ enabled: boolean; connected: string[] }>('/builder/providers'),
    enabled: access.membershipEnabled,
  });
  const usage = useQuery({
    queryKey: ['builder-usage', access.actor.id],
    enabled: access.membershipEnabled && room?.kind === 'assistant',
    queryFn: () =>
      api<{
        day: string;
        maximum: number;
        used: number;
        rows: { provider: string; status: string; requests: number; inputBytes: number; outputBytes: number }[];
      }>('/builder/usage'),
    refetchInterval: 15000,
  });
  const connected = providers.data?.connected.includes(provider) ?? false;
  const models = useQuery({
    queryKey: ['models', access.actor.id, provider],
    enabled: connected,
    queryFn: () => api<string[]>('/builder/providers/' + provider + '/models'),
    staleTime: 60000,
    retry: false,
  });
  const running = thread.data?.active;
  async function act(work: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await work();
      await client.invalidateQueries();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (!access.membershipEnabled) return <p>Sign in to open project conversations.</p>;
  if (rooms.error || thread.error) return <p role="alert">{rooms.error?.message || thread.error?.message}</p>;
  return (
    <div className="stack builder-workspace">
      {[error, models.error?.message, providers.error?.message].filter(Boolean).map((text, index) => (
        <p key={index} role="alert">
          {text}
        </p>
      ))}
      <section className="panel">
        <h2>Project conversations</h2>
        {!mentions.error && !!mentions.data?.length && (
          <details>
            <summary>Mentions for you ({mentions.data.length})</summary>
            {mentions.data.map((m) => (
              <p key={m.id}>
                <button onClick={() => select(m.room)}>{m.title}</button> {m.name} ·{' '}
                <code>{m.revision.slice(0, 8)}</code> · {m.text.slice(0, 140)}
              </p>
            ))}
          </details>
        )}
        {rooms.data?.length ? (
          <label>
            Conversation
            <select aria-label="Conversation" value={room?.id} onChange={(e) => select(e.target.value)}>
              {room && !rooms.data.some((r) => r.id === room.id) && <option value={room.id}>{room.title}</option>}
              {rooms.data.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.title} · {r.kind === 'assistant' ? 'Private assistant' : r.kind === 'direct' ? 'Direct message' : 'Team discussion'}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <p>No conversations yet.</p>
        )}
        {writable && (
          <form
            className="form"
            onSubmit={(e) => {
              e.preventDefault();
              const form = e.currentTarget,
                fields = new FormData(form);
              const state = project.states.find((s) => s.id === fields.get('state'));
              if (state)
                void act(async () => {
                  select(
                    (
                      await api<Room>(base, 'POST', {
                        title: fields.get('title'),
                        kind: fields.get('kind'),
                        recipient: fields.get('recipient') || undefined,
                        state: state.id,
                        revision: state.head,
                      })
                    ).id,
                  );
                  form.reset();
                  setAudience('discussion');
                });
            }}
          >
            <label>
              Conversation title
              <input name="title" required maxLength={100} />
            </label>
            <label>
              Audience
              <select name="kind" value={audience} onChange={(e) => setAudience(e.target.value)}>
                <option value="discussion">Project members</option>
                <option value="assistant">Private assistant</option>
                {people.data?.some((p) => p.id === access.actor.id) && people.data.some((p) => p.id !== access.actor.id) && (
                  <option value="direct">One project member</option>
                )}
              </select>
            </label>
            {audience === 'direct' && (
              <label>Send privately to
                <select name="recipient" defaultValue="" required>
                  <option value="" disabled>Choose a project member</option>
                  {people.data?.filter((p) => p.id !== access.actor.id).map((p) => <option key={p.id} value={p.id}>{p.name}{p.handle ? ' @'+p.handle : ''}</option>)}
                </select>
              </label>
            )}
            <label>
              Development state
              <select name="state">
                {project.states
                  .filter((s) => !s.archived)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
              </select>
            </label>
            {project.states.some((s) => !s.archived) ? (
              <button disabled={busy}>Start conversation</button>
            ) : (
              <p>Create a development state in Workspace to start a conversation.</p>
            )}
          </form>
        )}
      </section>
      {room?.kind === 'assistant' && (
        <section className="panel">
          <h2>Personal provider</h2>
          {usage.error && <p role="alert">{usage.error.message}</p>}
          {usage.data && (
            <details>
              <summary>
                My daily request limit · {usage.data.used}/{usage.data.maximum} used
              </summary>
              <form
                key={usage.data.maximum}
                onSubmit={(e) => {
                  e.preventDefault();
                  const n = Number(new FormData(e.currentTarget).get('limit'));
                  void act(() => api('/builder/usage', 'PUT', { maximum: n }));
                }}
                className="form"
              >
                <label>
                  Maximum requests per UTC day
                  <input type="number" name="limit" min={0} max={100} required defaultValue={usage.data.maximum} />
                </label>
                <small>
                  Each started model request counts once, including failures and cancellations. Zero pauses model
                  requests. Billing is handled by your provider.
                </small>
                <button disabled={busy}>Save request limit</button>
              </form>
              {usage.data.rows.map((r) => (
                <p key={r.provider + r.status}>
                  {r.provider} · {r.status} · {r.requests} requests · {r.inputBytes} input bytes · {r.outputBytes}{' '}
                  output bytes
                </p>
              ))}
            </details>
          )}

          {!providers.data?.enabled ? (
            <p>The operator must configure the encrypted credential vault before connecting a provider.</p>
          ) : (
            <>
              <label>
                Provider
                <select
                  value={provider}
                  onChange={(e) => {
                    setProvider(e.target.value);
                    setModel('');
                  }}
                >
                  <option value="openai">OpenAI</option>
                  <option value="openrouter">OpenRouter</option>
                  <option value="anthropic">Anthropic</option>
                  <option value="gemini">Google Gemini</option>
                </select>
              </label>
              {connected ? (
                <>
                  <label>
                    Provider model
                    <select value={model || models.data?.[0] || ''} onChange={(e) => setModel(e.target.value)}>
                      {models.data?.map((m) => (
                        <option key={m}>{m}</option>
                      ))}
                    </select>
                  </label>
                  <button
                    disabled={busy}
                    onClick={() => void act(() => api('/builder/providers/' + provider, 'DELETE'))}
                  >
                    Disconnect provider
                  </button>
                </>
              ) : (
                <form
                  className="actions"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const form = e.currentTarget,
                      key = new FormData(form).get('key');
                    form.reset();
                    void act(() => api('/builder/providers/' + provider, 'PUT', { key }));
                  }}
                >
                  <label>
                    Personal API key
                    <input name="key" type="password" autoComplete="off" required />
                  </label>
                  <button disabled={busy}>Connect provider</button>
                </form>
              )}
            </>
          )}
        </section>
      )}
      {room && (
        <section key={room.id} className="panel">
          <h2>{room.title}</h2>
          {room.kind === 'direct' && <p>Direct conversation · only the two participants can open this thread.</p>}
          <p>
            {project.states.find((s) => s.id === room.state)?.name} · opened at <code>{room.revision.slice(0, 8)}</code>
          </p>
          {(before || thread.data?.before) && (
            <div className="actions">
              {thread.data?.before && (
                <button onClick={() => pageHistory({ room: room.id, before: thread.data.before! })}>
                  Earlier messages
                </button>
              )}
              {before && <button onClick={() => pageHistory(undefined)}>Latest messages</button>}
            </div>
          )}
          <div className="builder-transcript" aria-label="Conversation history">
            {thread.data?.messages.map((m) => (
              <article key={m.id} data-role={m.role}>
                <strong>{m.name}</strong> · {m.status} · <code>{m.revision.slice(0, 8)}</code>
                {m.path && (
                  <p>
                    <code>{m.path}</code>
                  </p>
                )}
                {m.status === 'streaming' ? (
                  <BuilderStream key={m.id} endpoint={endpoint} fallback={m.text} />
                ) : (
                  <pre className="patch">{m.text}</pre>
                )}
                {m.status === 'draft' && m.path && writable && (
                  <button
                    disabled={busy}
                    onClick={() =>
                      void act(async () => {
                        const path = m.path!,
                          state = '/projects/' + project.id + '/states/' + room.state;
                        const file = await api<SourceFile>(state + '/file?path=' + encodeURIComponent(path));
                        if (file.revision !== m.revision)
                          throw new Error('The state advanced. Request a fresh proposal.');
                        const scope = access.actor.id === 'workspace-admin' ? state : access.actor.id + ':' + state;
                        await insertProposalDraft(scope, path, {
                          original: file.content,
                          text: m.text,
                          revision: m.revision,
                          newFile: false,
                          proposal: true,
                        });
                        open(room.state, path, true);
                      })
                    }
                  >
                    Review draft in Code Studio
                  </button>
                )}
              </article>
            ))}
          </div>
          {writable && (
            <form
              className="form"
              onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget,
                  fields = new FormData(form);
                void act(async () => {
                  await api(endpoint + '/messages', 'POST', {
                    text: fields.get('text'),
                    path: fields.get('path') || undefined,
                    provider: room.kind === 'assistant' ? provider : undefined,
                    model: room.kind === 'assistant' ? model || models.data?.[0] : undefined,
                    draft: fields.has('draft'),
                    includeImpact: fields.has('impact'),
                    mention: fields.get('mention') || undefined,
                    expectedRevision: fix?.revision,
                  });
                  form.reset();
                  pageHistory(undefined);
                });
              }}
            >
              <label>
                {room.kind === 'assistant' ? 'Request' : 'Message'}
                <textarea name="text" defaultValue={fix?.request} required maxLength={4000} />
              </label>
              <label>
                Source path (optional)
                <input name="path" defaultValue={fix?.path} maxLength={240} />
              </label>
              {room.kind === 'discussion' && !!people.data?.length && (
                <label>
                  Mention a project member
                  <select name="mention" defaultValue="">
                    <option value="">No mention</option>
                    {people.data.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}{p.handle ? ' @'+p.handle : ''}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {room.kind === 'assistant' && (
                <label className="checkbox">
                  <input type="checkbox" name="impact" />
                  Share a bounded sample of this revision’s static analysis
                </label>
              )}
              {room.kind === 'assistant' && (
                <>
                  <label className="checkbox">
                    <input type="checkbox" name="draft" defaultChecked={fix?.draft ?? Boolean(fix)} />
                    Propose replacement for the selected file
                  </label>
                  <p>Sending shares the request, recent conversation and selected file contents with {provider}.</p>
                </>
              )}
              <button disabled={busy || running || (room.kind === 'assistant' && (!connected || !models.data?.length))}>
                {room.kind === 'assistant' ? 'Send to provider' : 'Post message'}
              </button>
            </form>
          )}
          {running && (
            <button disabled={busy} onClick={() => void act(() => api(endpoint + '/cancel', 'POST'))}>
              Cancel response
            </button>
          )}
        </section>
      )}
    </div>
  );
}
