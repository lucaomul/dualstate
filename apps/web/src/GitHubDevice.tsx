import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from './api';

type Device = { id: string; userCode: string; url: string; expires: number };
export function GitHubDevice({
  source,
  installUrl,
  changed,
}: {
  source: string;
  installUrl: string;
  changed: () => Promise<void>;
}) {
  const [device, setDevice] = useState<Device>(),
    [page, setPage] = useState(1),
    [selected, select] = useState(0);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const endpoint = source + '/device/' + device?.id;
  const poll = useQuery({
    queryKey: [endpoint, 'authorization'],
    enabled: !!device,
    queryFn: () => api<{ status: string; retryAfter?: number }>(endpoint + '/poll', 'POST'),
    retry: false,
    refetchInterval: (q) =>
      q.state.data?.status === 'authorized' || q.state.error ? false : (q.state.data?.retryAfter ?? 5) * 1000,
    refetchOnWindowFocus: false,
  });
  const list = useQuery({
    queryKey: [endpoint, 'installations', page],
    enabled: poll.data?.status === 'authorized',
    queryFn: () =>
      api<{ items: { id: number; account: string }[]; more: boolean }>(endpoint + '/installations?page=' + page),
    retry: false,
  });
  async function act(work: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const item = list.data?.items.find((i) => i.id === selected) ?? list.data?.items[0];
  return (
    <div className="stack">
      <p>
        Install the DualState GitHub App on the repositories you want to share, then authorize your account.{' '}
        <a href={installUrl} target="_blank" rel="noreferrer">
          Open GitHub App installation
        </a>
      </p>
      {!device && (
        <button
          disabled={busy}
          onClick={() => void act(async () => setDevice(await api<Device>(source + '/device', 'POST')))}
        >
          Connect GitHub account
        </button>
      )}
      {device && (
        <>
          {poll.data?.status !== 'authorized' && (
            <p>
              Enter{' '}
              <strong>
                <code>{device.userCode}</code>
              </strong>{' '}
              on{' '}
              <a href={device.url} target="_blank" rel="noreferrer">
                GitHub device authorization
              </a>
              . Expires {new Date(device.expires).toLocaleTimeString()}.
            </p>
          )}
          {poll.data?.status === 'authorized' && (
            <>
              {list.data && !list.data.items.length && <p>No available installations on this page.</p>}
              {!!list.data?.items.length && (
                <label>
                  GitHub installation
                  <select value={item?.id} onChange={(e) => select(Number(e.target.value))}>
                    {list.data.items.map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.account}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {(page > 1 || list.data?.more) && (
                <div className="actions">
                  <button disabled={page === 1} onClick={() => setPage(page - 1)}>
                    Previous installations
                  </button>
                  <button disabled={!list.data?.more} onClick={() => setPage(page + 1)}>
                    More installations
                  </button>
                </div>
              )}
              <button
                disabled={busy || !item}
                onClick={() =>
                  void act(async () => {
                    if (!item) return;
                    await api(endpoint + '/bind', 'POST', { installation: item.id, page });
                    setDevice(undefined);
                    await changed();
                  })
                }
              >
                Connect selected installation
              </button>
            </>
          )}
          <button
            disabled={busy}
            onClick={() =>
              void act(async () => {
                try {
                  await api(endpoint, 'DELETE');
                } finally {
                  setDevice(undefined);
                  setPage(1);
                }
              })
            }
          >
            Cancel authorization
          </button>
        </>
      )}
      {(error || poll.error || list.error) && <p role="alert">{error || poll.error?.message || list.error?.message}</p>}
    </div>
  );
}
