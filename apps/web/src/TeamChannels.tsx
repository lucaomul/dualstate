import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api';

type Person = { actor: string; name: string };
type Team = { id: string; name: string };
type Message = { id: number; text: string; name: string; at: number; mention: string | null };
type ThreadSummary = { id: number; title: string; name: string; replies: number; mentioned: number };
type Thread = { root: Message & { title: string }; messages: Message[]; before: number | null };

export function TeamChannels({
  org,
  actor,
  teams,
  people,
  assignments,
}: {
  org: string;
  actor: string;
  teams: Team[];
  people: Person[];
  assignments: { team: string; actor: string }[];
}) {
  const [expanded, setExpanded] = useState(false);
  const [selected, setSelected] = useState('general');
  const joined = teams.filter((team) => assignments.some((row) => row.team === team.id && row.actor === actor));
  const allowed = selected === 'general' || joined.some((team) => team.id === selected);
  const members = people.filter(
    (p) => selected === 'general' || assignments.some((row) => row.team === selected && row.actor === p.actor),
  );
  return (
    <details className="panel" onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary>Organization and team channels</summary>
      {expanded && (
        <div className="stack">
          <label>
            Channel
            <select
              aria-label="Channel"
              value={allowed ? selected : ''}
              onChange={(event) => setSelected(event.target.value)}
            >
              {!allowed && (
                <option value="" disabled>
                  Channel unavailable
                </option>
              )}
              <option value="general">Everyone in this organization</option>
              {joined.map((team) => (
                <option key={team.id} value={team.id}>
                  {team.name}
                </option>
              ))}
            </select>
          </label>
          {allowed ? (
            <Channel
              key={org + ':' + selected + ':' + actor}
              base={'/organizations/' + org + '/channels/' + selected + '/threads'}
              actor={actor}
              people={members}
            />
          ) : (
            <p role="status">Your access to this channel changed.</p>
          )}
        </div>
      )}
    </details>
  );
}

function Channel({ base, actor, people }: { base: string; actor: string; people: Person[] }) {
  const client = useQueryClient();
  const [selected, select] = useState<number>();
  const [before, page] = useState<number>();
  const [older, pageReplies] = useState<number>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const key = ['channel', base, actor];
  const list = useQuery({
    queryKey: [...key, 'list', before],
    queryFn: () => api<{ threads: ThreadSummary[]; before: number | null }>(base + (before ? '?before=' + before : '')),
    refetchInterval: 4000,
    retry: false,
  });
  const conversation = useQuery({
    queryKey: [...key, 'thread', selected, older],
    enabled: !!selected && !list.error,
    retry: false,
    queryFn: () => api<Thread>(base + '/' + selected + (older ? '?before=' + older : '')),
    refetchInterval: 4000,
  });
  function open(id?: number) {
    select(id);
    pageReplies(undefined);
    setError('');
  }
  async function send(form: HTMLFormElement, post: { nonce: string; title?: string; text: string; mention?: string }) {
    setBusy(true);
    setError('');
    try {
      const row = await api<{ id: number }>(base + (selected ? '/' + selected : ''), 'POST', post);
      form.reset();
      if (!selected) open(row.id);
      pageReplies(undefined);
      await client.invalidateQueries({ queryKey: key });
    } catch (issue) {
      setError((issue as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (list.error) return <p role="alert">{list.error.message}</p>;
  if (list.isPending) return <p role="status">Loading channel…</p>;
  const thread = conversation.error ? undefined : conversation.data;
  const message = (item: Message) => (
    <article key={item.id} className="channel-message">
      <header><strong>{item.name}</strong>
      <time dateTime={new Date(item.at).toISOString()}>{new Date(item.at).toLocaleString()}</time></header>
      {item.mention && <small> · @{people.find((p) => p.actor === item.mention)?.name ?? 'Former member'}</small>}
      <p>{item.text}</p>
    </article>
  );
  return (
    <div className="stack">
      {selected ? (
        <>
          <button className="channel-back" onClick={() => open()}>Back to channel threads</button>
          {conversation.error ? (
            <p role="alert">{conversation.error.message}</p>
          ) : thread ? (
            <>
              <h3>{thread.root.title}</h3>
              {message(thread.root)}
              {thread.messages.map(message)}
              {thread.before && <button onClick={() => pageReplies(thread.before!)}>Earlier replies</button>}
              {older && <button onClick={() => pageReplies(undefined)}>Latest replies</button>}
            </>
          ) : (
            <p role="status">Opening thread…</p>
          )}
        </>
      ) : (
        <>
          {!list.data.threads.length && <p>No threads in this channel yet.</p>}
          {list.data.threads.map((t) => (
            <div key={t.id} className="actions">
              <button onClick={() => open(t.id)}>{t.title}</button>
              <small>
                {t.name} · {t.replies} {t.replies === 1 ? 'reply' : 'replies'}
                {t.mentioned ? ' · Mentioned you' : ''}
              </small>
            </div>
          ))}
          {list.data.before && <button onClick={() => page(list.data.before!)}>Older threads</button>}
          {before && <button onClick={() => page(undefined)}>Latest threads</button>}
        </>
      )}
      {error && <p role="alert">{error}</p>}
      {(!selected || thread) && (
        <ChannelComposer
          key={selected ?? 'new'}
          reply={!!selected}
          people={people.filter((p) => p.actor !== actor)}
          busy={busy}
          send={send}
        />
      )}
    </div>
  );
}

function ChannelComposer({
  reply,
  people,
  busy,
  send,
}: {
  reply: boolean;
  people: Person[];
  busy: boolean;
  send: (
    form: HTMLFormElement,
    post: { nonce: string; title?: string; text: string; mention?: string },
  ) => Promise<void>;
}) {
  const retryNonce = useRef<string | null>(null);
  return (
    <form
      className="form channel-composer"
      onChange={() => {
        retryNonce.current = null;
      }}
      onReset={() => {
        retryNonce.current = null;
      }}
      onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget,
          values = new FormData(form);
        const nonce = (retryNonce.current ??= crypto.randomUUID());
        void send(form, {
          nonce,
          text: String(values.get('text')),
          title: reply ? undefined : String(values.get('title')),
          mention: String(values.get('mention') || '') || undefined,
        });
      }}
    >
      <fieldset disabled={busy}>
        {!reply && (
          <label>
            Thread title
            <input name="title" required maxLength={80} />
          </label>
        )}
        <label>
          {reply ? 'Reply to thread' : 'Opening message'}
          <textarea name="text" required maxLength={4000} />
        </label>
        {people.length > 0 && (
          <label>
            Mention in this channel
            <select name="mention" defaultValue="">
              <option value="">No mention</option>
              {people.map((p) => (
                <option key={p.actor} value={p.actor}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <button className="primary">{reply ? 'Send reply' : 'Start thread'}</button>
      </fieldset>
    </form>
  );
}
