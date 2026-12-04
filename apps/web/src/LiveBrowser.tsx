import { useEffect, useRef, useState } from 'react';
import { PipSourceEvidence } from './PipContext';
import { api } from './api';

type Source = { revision: string; path: string; tag: string; line: number; snippet: string };
type Frame = {
  source?: Source | null;
  revision: string;
  update: string;
  width: number;
  height: number;
  image: string;
  text: string;
  diagnostics: string[];
};
type Session = { id: string; expires: number; frame: Frame };
type Command = {
  action: string;
  x?: number;
  y?: number;
  text?: string;
  key?: string;
  dy?: number;
  width?: number;
  height?: number;
};
export function LiveBrowser({ url, revision, dailyLimit }: { url: string; revision: string; dailyLimit?: number }) {
  const [session, setSession] = useState<Session>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [text, setText] = useState(''),
    [inspect, setInspect] = useState(false),
    [source, setSource] = useState<Source | null | undefined>();
  const live = useRef<Session | undefined>(undefined),
    mounted = useRef(true);
  const control = url.split('/').slice(0, 3).join('/') + '/live-sessions/';
  const pending = useRef<Promise<void>>(Promise.resolve()),
    queued = useRef(0);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const s = live.current;
      live.current = undefined;
      if (s) void api(control + s.id, 'DELETE').catch(() => undefined);
    };
  }, [control]);
  const start = async () => {
    setError('');
    setBusy(true);
    try {
      const data = await api<Session>(url + '/live-preview', 'POST', { revision });
      if (!mounted.current) {
        await api(control + data.id, 'DELETE');
        return;
      }
      live.current = data;
      setSource(undefined);
      setSession(data);
    } catch (e) {
      if (mounted.current) setError((e as Error).message);
    } finally {
      if (mounted.current) setBusy(false);
    }
  };
  async function stop() {
    const s = live.current;
    live.current = undefined;
    setSession(undefined);
    if (!s) return true;
    setBusy(true);
    try {
      await api(control + s.id, 'DELETE');
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      if (mounted.current) setBusy(false);
    }
  }
  async function restart() {
    if (await stop() && mounted.current) await start();
  }
  function send(command: Command) {
    const target = live.current;
    if (!target || queued.current >= 4) return;
    queued.current++;
    pending.current = pending.current
      .then(async () => {
        if (live.current?.id !== target.id || !mounted.current) return;
        const previous = live.current.frame.revision;
        const frame =
          previous !== revision
            ? await api<Frame>(control + target.id + '/sync', 'POST', { previous, revision })
            : await api<Frame>(control + target.id, 'POST', { revision, action: command });
        if (live.current?.id === target.id && mounted.current) {
          if (previous !== revision) setSource(undefined);
          else if (command.action === 'inspect') {
            setSource(frame.source ?? null);
            setInspect(false);
          }
          const next = { ...target, frame };
          live.current = next;
          setSession(next);
        }
      })
      .catch((e: Error) => {
        if (live.current?.id !== target.id || !mounted.current) return;
        setError(e.message);
        live.current = undefined;
        setSession(undefined);
        void api(control + target.id, 'DELETE').catch(() => undefined);
      })
      .finally(() => {
        queued.current--;
      });
  }
  const action = useRef(send);
  useEffect(() => {
    action.current = send;
  });
  useEffect(() => {
    if (!session?.id) return;
    const timer = setInterval(() => {
      if (!document.hidden && !queued.current) action.current({ action: 'frame' });
    }, 1000);
    return () => clearInterval(timer);
  }, [session?.id]);
  return (
    <section className="live-browser">
      {dailyLimit && !session && <small>Up to {dailyLimit} interactive starts per UTC day, shared across this organization or standalone project. Reloading an open preview uses the same start.</small>}
      {dailyLimit === 0 && !session && <p>Interactive preview starts are unavailable under this organization's current allowance.</p>}
      {error && <p role="alert">{error}</p>}
      {!session ? (
        <button disabled={busy || dailyLimit === 0} onClick={() => void start()}>
          {busy ? 'Starting offline browser…' : 'Start interactive preview'}
        </button>
      ) : (
        <>
          <div className="actions">
            <strong>Isolated Chromium</strong>
            <code title={session.frame.revision}>{session.frame.revision.slice(0, 8)}</code>
            {session.frame.revision !== revision && <span role="status">Updating to {revision.slice(0, 8)}…</span>}
            {session.frame.update === 'vite-hmr'
              ? <span>Hot update</span>
              : session.frame.update === 'reload'
                ? <span>Reloaded commit</span>
                : ''}
            <button aria-pressed={inspect} onClick={() => setInspect(!inspect)}>
              Inspect source
            </button>
            <button onClick={() => send({ action: 'refresh' })}>Reload app</button>
            <button onClick={() => void restart()}>Restart live browser</button>
            <button onClick={() => void stop()}>Stop live browser</button>
          </div>
          <button
            className="remote-frame"
            aria-label="Interactive application viewport"
            onClick={(e) => {
              if (e.detail === 0) return;
              const box = e.currentTarget.getBoundingClientRect();
              send({
                action: inspect ? 'inspect' : 'click',
                x: Math.min(
                  session.frame.width - 1,
                  Math.max(0, Math.floor(((e.clientX - box.left) * session.frame.width) / box.width)),
                ),
                y: Math.min(
                  session.frame.height - 1,
                  Math.max(0, Math.floor(((e.clientY - box.top) * session.frame.height) / box.height)),
                ),
              });
            }}
            onKeyDown={(e) => {
              if (e.key === 'Tab' || e.ctrlKey || e.altKey || e.metaKey) return;
              if (e.key.length === 1) {
                e.preventDefault();
                send({ action: 'text', text: e.key });
              } else if (
                ['Enter', 'Backspace', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Escape'].includes(e.key)
              ) {
                e.preventDefault();
                send({ action: 'key', key: e.key });
              }
            }}
          >
            <img
              alt="Current application viewport"
              width={session.frame.width}
              height={session.frame.height}
              src={'data:image/jpeg;base64,' + session.frame.image}
            />
          </button>
          <div className="actions">
            <button onClick={() => send({ action: 'key', key: 'Tab' })}>Focus next app control</button>
            <button onClick={() => send({ action: 'key', key: 'Enter' })}>Activate focused control</button>
            <button onClick={() => send({ action: 'scroll', dy: 400 })}>Scroll down</button>
            <button onClick={() => send({ action: 'scroll', dy: -400 })}>Scroll up</button>
            <label>
              Live viewport
              <select
                defaultValue="960"
                onChange={(e) => send({ action: 'resize', width: Number(e.target.value), height: 600 })}
              >
                <option value="960">Desktop</option>
                <option value="768">Tablet</option>
                <option value="375">Phone</option>
              </select>
            </label>
          </div>
          <form
            className="actions"
            onSubmit={(e) => {
              e.preventDefault();
              if (text) {
                send({ action: 'text', text });
                setText('');
              }
            }}
          >
            <label>
              Text for focused app control
              <input value={text} maxLength={240} onChange={(e) => setText(e.target.value)} />
            </label>
            <button disabled={!text}>Send text</button>
          </form>
          {source === null && <p>No instrumented JSX location matched this element at this revision.</p>}
          {source && (
            <div>
              <strong>Instrumented JSX</strong>{' '}
              <code>
                {source.path}:{source.line}
              </code>{' '}
              · {source.revision.slice(0, 8)}
              <pre>{source.snippet}</pre>
              <PipSourceEvidence key={source.revision+source.path} project={url.split('/')[2]} revision={source.revision} path={source.path}/>
              {/^\/projects\/[^/]+\/states\/[^/]+$/.test(url) && source.revision === revision && (
                <a
                  href={
                    '#code?' +
                    new URLSearchParams({ project: url.split('/')[2], state: url.split('/')[4], file: source.path })
                  }
                >
                  Open source file
                </a>
              )}
            </div>
          )}
          <details>
            <summary>Application text and runtime diagnostics</summary>
            <pre>{session.frame.text}</pre>
            {session.frame.diagnostics.length ? (
              session.frame.diagnostics.map((m, i) => <p key={i}>{m}</p>)
            ) : (
              <p>No runtime messages observed.</p>
            )}
          </details>
        </>
      )}
    </section>
  );
}
