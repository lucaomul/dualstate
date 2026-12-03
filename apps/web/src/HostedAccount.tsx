import { useEffect, useRef, useState } from 'react';
import { AuthClient } from '@supabase/auth-js';

export interface HostedAuthConfig {
  issuer: string;
  key: string;
  providers: ('github' | 'google')[];
}
// Email callbacks often open in a new tab. Share only short-lived PKCE challenges
// between tabs; access and refresh tokens remain in the originating tab's session.
function browserAuthStorage(storageKey: string) {
  function isVerifier(key: string) {
    return key.startsWith(storageKey + '-') && key.endsWith('-code-verifier');
  }
  function getItem(key: string): string | null {
    if (!isVerifier(key)) return sessionStorage.getItem(key);
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    try {
      const row = JSON.parse(raw);
      if (typeof row.value === 'string' && typeof row.expires === 'number' && row.expires > Date.now()) return row.value;
    } catch { /* discard invalid or expired verifier storage */ }
    localStorage.removeItem(key);
    return null;
  }
  for (const key of Object.keys(localStorage)) if (isVerifier(key)) getItem(key);
  return {
    getItem,
    setItem(key: string, value: string) {
      if (isVerifier(key)) localStorage.setItem(key, JSON.stringify({ value, expires: Date.now() + 3_600_000 }));
      else sessionStorage.setItem(key, value);
    },
    removeItem(key: string) {
      (isVerifier(key) ? localStorage : sessionStorage).removeItem(key);
    },
  };
}

export default function HostedAccount({
  config,
  visible,
  onSession,
}: {
  config: HostedAuthConfig;
  visible: boolean;
  onSession: (token: string, changed: boolean) => void;
}) {
  const [client, setClient] = useState<InstanceType<typeof AuthClient>>(),
    [email, setEmail] = useState(''),
    [signed, setSigned] = useState(''),
    [recovery, setRecovery] = useState(false),
    [busy, setBusy] = useState(false),
    [status, setStatus] = useState(''),
    [failure, setFailure] = useState('');
  const notify = useRef(onSession);
  useEffect(() => {
    notify.current = onSession;
  }, [onSession]);
  useEffect(() => {
    let active = true;
    const storageKey = 'dualstate-auth:' + new URL(config.issuer).host;
    const instance = new AuthClient({
      url: config.issuer,
      headers: { apikey: config.key },
      storage: browserAuthStorage(storageKey),
      storageKey,
      flowType: 'pkce',
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: true,
    });
    const { data } = instance.onAuthStateChange((event, session) => {
      if (!active) return;
      const previous = sessionStorage.getItem('dualstate-auth-subject');
      const subject = session?.user.id ?? '';
      if (session && (previous !== subject || sessionStorage.getItem('dualstate-token') !== session.access_token)) {
        sessionStorage.setItem('dualstate-auth-subject', subject);
        notify.current(session.access_token, previous !== subject);
      } else if (!session && previous) {
        sessionStorage.removeItem('dualstate-auth-subject');
        notify.current('', true);
      }
      setSigned(session?.user.email ?? (session ? 'Signed in' : ''));
      if (event === 'PASSWORD_RECOVERY') setRecovery(true);
      if (!session) setRecovery(false);
    });
    setClient(instance);
    return () => {
      active = false;
      data.subscription.unsubscribe();
      void instance.dispose();
    };
  }, [config]);
  const callback = window.location.origin + window.location.pathname;
  async function run(action: () => Promise<{ error: { message: string } | null }>, ok: string) {
    setBusy(true);
    setStatus('');
    setFailure('');
    try {
      const response = await action();
      if (response.error) throw new Error(response.error.message);
      setStatus(ok);
    } catch (issue) {
      setFailure((issue as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (!visible && !recovery) return null;
  return (
    <section className="panel" aria-label="Account sign-in">
      <h2>{signed ? 'Your account' : 'Sign in to DualState'}</h2>
      {status && <p role="status">{status}</p>}
      {failure && <p role="alert">{failure}</p>}
      {client &&
        (signed ? (
          <div className="stack">
            <strong>{signed}</strong>
            {recovery && (
              <form
                className="form"
                onSubmit={(e) => {
                  e.preventDefault();
                  const form = e.currentTarget,
                    password = String(new FormData(form).get('password'));
                  void run(async () => {
                    const result = await client.updateUser({ password });
                    if (!result.error) {
                      setRecovery(false);
                      form.reset();
                    }
                    return result;
                  }, 'Password updated.');
                }}
              >
                <label>
                  New password
                  <input type="password" autoComplete="new-password" name="password" minLength={8} required />
                </label>
                <button disabled={busy}>Update password</button>
              </form>
            )}
            <button
              disabled={busy}
              onClick={() => void run(() => client.signOut({ scope: 'local' }), 'Signed out of this session.')}
            >
              Sign out
            </button>
          </div>
        ) : (
          <>
            <form
              className="form"
              onSubmit={(e) => {
                e.preventDefault();
                void run(
                  () => client.signInWithOtp({ email, options: { emailRedirectTo: callback } }),
                  'Check your email for a sign-in link.',
                );
              }}
            >
              <label>
                Email address
                <input
                  type="email"
                  autoComplete="email"
                  required
                  maxLength={254}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </label>
              <button className="primary" disabled={busy}>
                Email me a sign-in link
              </button>
            </form>
            <details>
              <summary>Password sign-in and recovery</summary>
              <form
                className="form"
                onSubmit={(e) => {
                  e.preventDefault();
                  const form = e.currentTarget,
                    password = String(new FormData(form).get('password'));
                  const create = (e.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'signup';
                  void run(
                    async () => {
                      const result = create
                        ? await client.signUp({ email, password, options: { emailRedirectTo: callback } })
                        : await client.signInWithPassword({ email, password });
                      if (!result.error) form.reset();
                      return result;
                    },
                    create ? 'Check your email if confirmation is required.' : 'Signed in.',
                  );
                }}
              >
                <label>
                  Password
                  <input type="password" autoComplete="current-password" name="password" required />
                </label>
                <div className="actions">
                  <button disabled={busy || !email}>Sign in with password</button>
                  <button disabled={busy || !email} value="signup">
                    Create account
                  </button>
                </div>
              </form>
              <button
                disabled={busy || !email}
                onClick={() =>
                  void run(
                    () => client.resetPasswordForEmail(email, { redirectTo: callback }),
                    'Check your email for a recovery link.',
                  )
                }
              >
                Request password reset
              </button>
            </details>
            <div className="actions">
              {config.providers.map((p) => (
                <button
                  key={p}
                  disabled={busy}
                  onClick={() =>
                    void run(
                      () => client.signInWithOAuth({ provider: p, options: { redirectTo: callback } }),
                      'Opening sign-in…',
                    )
                  }
                >
                  Continue with {p === 'github' ? 'GitHub' : 'Google'}
                </button>
              ))}
            </div>
          </>
        ))}
    </section>
  );
}
