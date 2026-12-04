import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  InspectedPublicationEvidence,
  SharedPublicationEvidence,
  PublicationEvidenceKind,
} from '../../../packages/shared/src/publication-evidence';
import { api } from './api';

export function PublicationEvidencePanel({
  endpoint,
  revision,
  shared,
}: {
  endpoint: string;
  revision: string;
  shared: string;
}) {
  const client = useQueryClient();
  const [sharing, setSharing] = useState(false),
    [failure, setFailure] = useState('');
  const [kind, setKind] = useState<PublicationEvidenceKind>(),
    [page, setPage] = useState(1);
  const result = useQuery({
    queryKey: ['github-publication-evidence', endpoint, revision, kind, page],
    enabled: !!kind,
    queryFn: () =>
      api<InspectedPublicationEvidence>(endpoint + '/publication-evidence?kind=' + kind + '&page=' + page),
    retry: false,
    staleTime: 30000,
    refetchOnWindowFocus: false,
  });
  const data = result.error ? undefined : result.data;
  function select(kind: PublicationEvidenceKind) {
    setKind(kind);
    setPage(1);
  }
  return (
    <div className="stack">
      <div className="actions">
        <button aria-pressed={kind === 'checks'} onClick={() => select('checks')}>
          GitHub check runs
        </button>
        <button aria-pressed={kind === 'reviews'} onClick={() => select('reviews')}>
          GitHub reviews
        </button>
      </div>
      {failure && <p role="alert">{failure}</p>}
      {kind && (
        <section aria-label="Remote pull request evidence" className="stack">
          {result.isFetching && <p role="status">Reading GitHub evidence…</p>}
          {result.error && (
            <p role="alert">
              {result.error.message}
              {kind === 'checks' ? ' Reading check runs requires Checks read permission on the installation.' : ''}
            </p>
          )}
          {data && (
            <>
              <p>
                Revision <code>{data.revision.slice(0, 8)}</code> · checked{' '}
                {new Date(data.observedAt).toLocaleTimeString()}
              </p>
              {data.kind === 'checks' ? (
                data.items.length ? (
                  <ul>
                    {data.items.map((run) => (
                      <li key={run.id}>
                        <strong>{run.name}</strong> · {run.status}
                        {run.conclusion ? ' · ' + run.conclusion : ''}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>No check runs were returned on this page for the published revision.</p>
                )
              ) : (
                <>
                  {data.items.length ? (
                    <ul>
                      {data.items.map((review) => (
                        <li key={review.id}>
                          <strong>{review.reviewer ?? 'Unavailable reviewer'}</strong> ·{' '}
                          {review.state.toLowerCase().replaceAll('_', ' ')}
                          {review.submittedAt ? ' · ' + new Date(review.submittedAt).toLocaleString() : ''}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p>No reviews of the published revision were returned on this page.</p>
                  )}
                  {data.otherRevisions > 0 && (
                    <p>
                      {data.otherRevisions}{' '}
                      {data.otherRevisions === 1
                        ? 'review record on this page refers'
                        : 'review records on this page refer'}{' '}
                      to an earlier or unspecified commit.
                    </p>
                  )}
                </>
              )}
              <small>
                GitHub enforces the repository’s merge rules. This view shows the provider records available to the
                installation.
              </small>
            </>
          )}
          <div className="actions">
            <button disabled={result.isFetching} onClick={() => void result.refetch()}>
              Refresh evidence
            </button>
            {data && (
              <button
                disabled={result.isFetching || sharing}
                onClick={async () => {
                  if (
                    !window.confirm(
                      'Share this page’s outcome counts with project members in the Integration Passport for up to 30 days? Reviewer names and individual check names stay private.',
                    )
                  )
                    return;
                  setFailure('');
                  setSharing(true);
                  try {
                    await api(endpoint + '/publication-evidence', 'POST', {
                      kind: data.kind,
                      page: data.page,
                      revision: data.revision,
                      fingerprint: data.fingerprint,
                      confirm: true,
                    });
                    await client.invalidateQueries({ queryKey: ['shared-publication-evidence', shared] });
                  } catch (issue) {
                    setFailure((issue as Error).message);
                  } finally {
                    setSharing(false);
                  }
                }}
              >
                Share counts in Passport
              </button>
            )}
            {page > 1 && (
              <button disabled={result.isFetching} onClick={() => setPage(page - 1)}>
                Previous page
              </button>
            )}
            {data?.more && page < 100 && (
              <button disabled={result.isFetching} onClick={() => setPage(page + 1)}>
                Next page
              </button>
            )}
            {data?.more && page === 100 && <span>Open the pull request for records beyond page 100.</span>}
          </div>
        </section>
      )}
    </div>
  );
}

export function SharedPublicationPanel({ path }: { path: string }) {
  const q = useQuery({
    queryKey: ['shared-publication-evidence', path],
    queryFn: () => api<{ items: SharedPublicationEvidence[]; canRemove: boolean }>(path),
    refetchInterval: 15000,
  });
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  if (q.error) return <p role="alert">{q.error.message}</p>;
  if (!q.data?.items.length) return null;
  return (
    <section aria-label="Shared provider evidence">
      <h3>Shared in the Integration Passport</h3>
      <ul>
        {q.data.items.map((item) => (
          <li key={item.id}>
            <strong>
              GitHub {item.kind} · page {item.page}
            </strong>{' '}
            · <code>{item.revision.slice(0, 8)}</code>
            <p>
              {item.counts.length
                ? item.counts.map((c) => c.count + ' ' + c.outcome.replaceAll('_', ' ')).join(', ')
                : 'No matching records on this page.'}
            </p>
            <small>
              Observed {new Date(item.observedAt).toLocaleString()} · shared by {item.sharedBy.name}.
              {item.more ? ' Additional provider pages were available.' : ''}
              {item.otherRevisions > 0
                ? ' Excluded records for other or unspecified revisions: ' + item.otherRevisions + '.'
                : ''}
            </small>
            {q.data?.canRemove && (
              <button
                disabled={busy}
                onClick={async () => {
                  if (!window.confirm('Remove this shared summary from the project Passport?')) return;
                  setBusy(true);
                  setError('');
                  try {
                    await api(path + '/' + item.id, 'DELETE', { confirm: true });
                    await q.refetch();
                  } catch (issue) {
                    setError((issue as Error).message);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Remove shared summary
              </button>
            )}
          </li>
        ))}
      </ul>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
