import { BuilderOptions, BuilderToolHistory } from './BuilderOptions';
import type { BuilderUsageRecord } from '../../../packages/shared/src/builder';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Project, SourceFile, WorkspaceAccess } from '../../../packages/shared/src/index';
import type { BuilderAttempt, BuilderFailure, BuilderControls } from '../../../packages/shared/src/builder';
import { api } from './api';
import { BuilderStream } from './BuilderStream';
import { insertProposalDraft } from './drafts';
import { BuilderProposal } from './BuilderProposal';

const failures: Record<BuilderFailure, string> = {
  rate_limited: 'The provider rate-limited this request. Wait before retrying.',
  provider: 'The provider request did not complete.',
  invalid_proposal: 'The provider did not return valid changes for the selected paths.',
  timeout: 'The provider request timed out.',
  tool_permission: 'Tool access is unavailable. Check membership and explicitly grant the selected reads again.',
  tool_arguments: 'The provider requested invalid tool arguments. Review the selected paths before retrying.',
  stale_revision: 'The source revision changed. Review the current state and issue a fresh grant.',
  tool_limit: 'The approved tool-call budget was exhausted. Choose a smaller request or grant a bounded retry.',
  context_limit: 'The selected context or tool result is too large. Request fewer files or a line range.',
  interrupted: 'The service restarted before the request finished.',
};

type Room = { id: string; title: string; kind: 'discussion' | 'assistant' | 'direct'; recipient: string | null; owner: string; state: string; revision: string };
type Message = {
  id: number;
  role: string;
  name: string;
  text: string;
  status: string;
  path: string | null;
  revision: string;
  attempt?: BuilderAttempt;
};
export function Builder({
  project,
  access,
  open,
  initial,
  roomLink,
  theme,
}: {
  roomLink?: string;
  initial?: { room: string; request: string; path: string; revision: string; draft?: boolean };
  project: Project;
  access: WorkspaceAccess;
  theme: string;
  open: (state: string, path: string, split?: boolean) => void;
}) {
  const client = useQueryClient();
  const base = '/projects/' + project.id + '/spaces';
  const [selected, select] = useState(roomLink ?? initial?.room ?? ''),
    [provider, setProvider] = useState('openai'),
    [model, setModel] = useState('');
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState<{ room: string; response: number; request: string; path?: string; revision: string;
    draft: boolean; includeImpact: boolean; changePaths?: string[];controls?:BuilderControls }>();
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
  const activeRetry = room && retry?.room === room.id ? retry : undefined;
  const prepared = activeRetry ?? fix;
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
        history?: BuilderUsageRecord[];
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
  const selectedModel = model || models.data?.[0];
  const canSend = connected && !!selectedModel && models.data?.includes(selectedModel);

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
              {usage.data.history?.map(record => <p key={record.id}>
                {record.day} · {record.provider} · {record.status} · {record.usage ?
                  `${record.usage.inputTokens} input tokens · ${record.usage.outputTokens} output tokens (${record.usage.source})` : 'Provider token counts unavailable'}
              </p>)}
            </details>
          )}

          {!providers.data?.enabled ? (
            <p>The operator must configure the encrypted credential vault before connecting a provider.</p>
          ) : (
            <>
              <label>
                Provider
                <select
                  aria-label="Provider"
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
                  <option value="xai">xAI</option>
                </select>
              </label>
              {connected ? (
                <>
                  <label>
                    Provider model
                    <select value={selectedModel || ''} onChange={(e) => setModel(e.target.value)}>
                      {model && models.data && !models.data.includes(model) && <option value={model} disabled>{model} · unavailable</option>}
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
                {m.attempt && <p>{m.attempt.model} · {m.attempt.changePaths ? 'Multi-file proposal' : m.attempt.draft ? 'Replacement proposal' : 'Review request'}</p>}
                {m.attempt?.controls&&<p>Model controls: {JSON.stringify(m.attempt.controls)}</p>}
                {!!m.attempt?.skills?.length&&<BuilderToolHistory endpoint={endpoint+'/messages/'+m.id+'/tools'}/>}
                {m.attempt?.failure && <p role="status">{failures[m.attempt.failure]}</p>}
                {m.path && (
                  <p>
                    <code>{m.path}</code>
                  </p>
                )}
                {m.status === 'streaming' ? (
                  <BuilderStream key={m.id} endpoint={endpoint} fallback={m.text} />
                ) : (!m.attempt?.changePaths || !['draft', 'rejected', 'applied', 'failed'].includes(m.status)) && (
                  <pre className="patch">{m.text}</pre>
                )}
                {room.kind === 'assistant' && writable && m.attempt?.retryText && (
                  <button disabled={busy || running} onClick={() => {
                    const attempt = m.attempt;
                    if (!attempt?.retryText) return;
                    setProvider(m.name);
                    setModel(attempt.model);
                    setRetry({ room: room.id, response: m.id, request: attempt.retryText, path: m.path ?? undefined,
                      revision: m.revision, draft: attempt.draft, includeImpact: attempt.includeImpact, changePaths: attempt.changePaths, controls:attempt.controls });
                  }}>Prepare retry</button>
                )}
                {room.kind === 'assistant' && writable && (m.status === 'draft' || m.status === 'rejected') && (
                  <button disabled={busy} onClick={() => void act(() =>
                    api(endpoint + '/proposals/' + m.id + '/disposition', 'POST',
                      { status: m.status === 'draft' ? 'rejected' : 'draft' }))}>
                    {m.status === 'draft' ? 'Reject proposal' : 'Restore proposal'}
                  </button>
                )}
                {m.attempt?.changePaths && ['draft', 'rejected', 'applied'].includes(m.status) &&
                  <BuilderProposal endpoint={endpoint + '/proposals/' + m.id} revision={m.revision} theme={theme}
                    busy={busy} writable={writable} act={act} open={open} />}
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
              key={activeRetry?.response ?? room.id}
              className="form"
              onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget,
                  fields = new FormData(form);
                void act(async () => {
                  const changePaths = String(fields.get('changePaths') ?? '').split(/\r?\n/).map(path => path.trim()).filter(Boolean);
                  const controls:BuilderControls={
                    ...(fields.get('maximumTokens')?{maxOutputTokens:Number(fields.get('maximumTokens'))}:{}),
                    ...(fields.get('temperature')?{temperature:Number(fields.get('temperature'))}:{}),
                    ...(fields.get('reasoningEffort')?{reasoningEffort:String(fields.get('reasoningEffort')) as BuilderControls['reasoningEffort']}:{})};
                  let toolGrant:string|undefined, expectedRevision=prepared?.revision;
                  const agentState='/projects/'+project.id+'/states/'+room.state+'/agent-tools';
                  if(room.kind==='assistant'&&fields.has('allowTools')) {
                    const paths=String(fields.get('toolPaths')??'').split(/\r?\n/).map(p=>p.trim()).filter(Boolean);
                    if(!paths.length)throw new Error('Select source paths before allowing read-only tools.');
                    const current=await api<Project>('/projects/'+project.id);
                    expectedRevision=expectedRevision??current.states.find(s=>s.id===room.state)?.head;
                    if(!expectedRevision)throw new Error('The development state is unavailable.');
                    toolGrant=(await api<{token:string}>(agentState+'/grants','POST',{revision:expectedRevision,paths,tools:fields.getAll('toolSkills'),calls:Number(fields.get('toolCalls')??4),confirm:true})).token;
                  }
                  try {await api(endpoint + '/messages', 'POST', {
                    toolGrant,controls:Object.keys(controls).length?controls:undefined,
                    text: fields.get('text'),
                    path: fields.get('path') || undefined,
                    provider: room.kind === 'assistant' ? provider : undefined,
                    model: room.kind === 'assistant' ? selectedModel : undefined,
                    draft: fields.has('draft'),
                    changePaths: changePaths.length ? changePaths : undefined,
                    includeImpact: fields.has('impact'),
                    mention: fields.get('mention') || undefined,
                    expectedRevision,
                  });}catch(issue){if(toolGrant)await api(agentState+'/revoke','POST',{token:toolGrant}).catch(()=>undefined);throw issue;}
                  form.reset();
                  setRetry(undefined);
                  pageHistory(undefined);
                });
              }}
            >
              {activeRetry && <div className="actions">
                <p>Retry using source revision <code>{activeRetry.revision.slice(0, 8)}</code>.</p>
                <button type="button" onClick={() => setRetry(undefined)}>Clear retry</button>
              </div>}
              <label>
                {room.kind === 'assistant' ? 'Request' : 'Message'}
                <textarea name="text" defaultValue={prepared?.request} required maxLength={4000} />
              </label>
              <label>
                Source path (optional)
                <input name="path" defaultValue={prepared?.path} maxLength={240} />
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
              {room.kind==='assistant'&&<BuilderOptions key={activeRetry?.response??room.id} provider={provider} state={'/projects/'+project.id+'/states/'+room.state} controls={activeRetry?.controls}/>}
              {room.kind === 'assistant' && (
                <label className="checkbox">
                  <input type="checkbox" name="impact" defaultChecked={activeRetry?.includeImpact} />
                  Share a bounded sample of this revision’s static analysis
                </label>
              )}
              {room.kind === 'assistant' && (
                <>
                  <label className="checkbox">
                    <input type="checkbox" name="draft" defaultChecked={prepared?.draft ?? Boolean(fix)} />
                    Propose replacement for the selected file
                  </label>
                  <label>
                    Multi-file proposal paths (optional)
                    <textarea name="changePaths" rows={3} maxLength={1940} defaultValue={activeRetry?.changePaths?.join('\n')} />
                  </label>
                  <p>For a multi-file proposal, enter one path per line, including new files and rename destinations. Leave the single-file path and replacement option empty.</p>
                  <p>Sending shares the request, recent conversation and selected existing file contents with {provider}.</p>
                </>
              )}
              <button disabled={busy || running || (room.kind === 'assistant' && !canSend)}>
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
