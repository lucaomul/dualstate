import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api';
import { eraseBrowserDrafts } from './drafts';

type Profile = { id: string; name: string; handle: string | null; version: number; ownsOrganization: boolean };

export default function PersonalAccount({
  actor,
  team,
  closed,
}: {
  actor: string;
  team: () => void;
  closed: () => void;
}) {
  const client = useQueryClient();
  const query = useQuery({ queryKey: ['personal-account', actor], queryFn: () => api<Profile>('/account') });
  const [busy, setBusy] = useState(false),
    [status, setStatus] = useState(''),
    [error, setError] = useState('');
  const [challenge, setChallenge] = useState(''),
    [confirmation, setConfirmation] = useState('');
  async function act(work: () => Promise<void>) {
    setBusy(true);
    setStatus('');
    setError('');
    try {
      await work();
    } catch (issue) {
      setError((issue as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function download() {
    const data = await api<unknown>('/account/export');
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'dualstate-personal-account.json';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus('Personal account export downloaded.');
  }
  const profile = query.data;
  return (
    <section className="panel stack" aria-label="Personal account">
      <h2>Personal account</h2>
      {query.isPending && <p>Loading your profile…</p>}
      {profile && (
        <>
          <details>
            <summary>Edit public profile</summary>
            <form
              className="form"
              key={profile.id + ':' + profile.version}
              onSubmit={(event) => {
                event.preventDefault();
                const fields = new FormData(event.currentTarget);
                void act(async () => {
                  await api('/account', 'PUT', {
                    name: fields.get('name'),
                    handle: fields.get('handle'),
                    version: profile.version,
                  });
                  await client.invalidateQueries();
                  setStatus('Profile saved.');
                });
              }}
            >
              <label>
                Display name
                <input required maxLength={64} name="name" defaultValue={profile.name} />
              </label>
              <label>
                Member handle
                <input
                  required
                  name="handle"
                  minLength={3}
                  maxLength={24}
                  pattern="[A-Za-z][A-Za-z0-9_]{2,23}"
                  defaultValue={profile.handle ?? ''}
                  aria-describedby="handle-help"
                />
              </label>
              <small id="handle-help">
                Start with a letter. Use 3–24 letters, numbers or underscores. Your teammates can see this handle.
              </small>
              <div className="actions">
                <button disabled={busy}>Save profile</button>
                <button type="button" disabled={busy} onClick={() => void query.refetch()}>
                  Reload profile
                </button>
              </div>
            </form>
          </details>
          <details>
            <summary>Download account data</summary>
            <p>
              Download your profile, memberships, project roles, pending ownership transfers, briefing and task notification preferences, personal Pip memories, connected provider names
              and current Builder usage as JSON.
            </p>
            <button disabled={busy} onClick={() => void act(download)}>
              Download personal JSON
            </button>
          </details>
          <details>
            <summary>Close workspace account</summary>
            {profile.ownsOrganization ? (
              <>
                <p>Transfer ownership of each organization before closing your account.</p>
                <button onClick={team}>Open team settings</button>
              </>
            ) : (
              <>
                <p>
                  Closing removes your access, provider keys, private Builder conversations and personal Pip data.
                  Shared conversations, Git history and the upstream sign-in account are retained.
                </p>
                {challenge ? (
                  <form
                    className="form"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void act(async () => {
                        const result = await api<{ cleanupPending: boolean }>('/account', 'DELETE', {
                          challenge,
                          confirmation,
                        });
                        let receipt = result.cleanupPending
                          ? 'Workspace access revoked. Private data cleanup is queued.'
                          : 'Workspace account closed. Private server data cleanup finished.';
                        try {
                          await eraseBrowserDrafts(actor);
                        } catch {
                          receipt += ' Clear site storage on this device to remove remaining offline drafts.';
                        }
                        sessionStorage.setItem('dualstate-closure-receipt', receipt);
                        closed();
                      });
                    }}
                  >
                    <label>
                      Type CLOSE to confirm
                      <input
                        required
                        value={confirmation}
                        onChange={(e) => setConfirmation(e.target.value)}
                        autoComplete="off"
                      />
                    </label>
                    <div className="actions">
                      <button disabled={busy || confirmation !== 'CLOSE'}>Permanently close account</button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setChallenge('');
                          setConfirmation('');
                        }}
                      >
                        Cancel closure
                      </button>
                    </div>
                  </form>
                ) : (
                  <button
                    disabled={busy}
                    onClick={() =>
                      void act(async () =>
                        setChallenge((await api<{ challenge: string }>('/account/closure', 'POST')).challenge),
                      )
                    }
                  >
                    Request closure
                  </button>
                )}
              </>
            )}
          </details>
        </>
      )}
      {(error || query.error) && <p role="alert">{error || query.error?.message}</p>}
      {status && <p role="status">{status}</p>}
    </section>
  );
}
