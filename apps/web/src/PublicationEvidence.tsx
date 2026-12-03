import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type {
  PublicationEvidence,
  PublicationEvidenceKind,
} from '../../../packages/shared/src/publication-evidence';
import { api } from './api';

export function PublicationEvidencePanel({ endpoint, revision }: { endpoint: string; revision: string }) {
  const [kind, setKind] = useState<PublicationEvidenceKind>(),
    [page, setPage] = useState(1);
  const result = useQuery({
    queryKey: ['github-publication-evidence', endpoint, revision, kind, page],
    enabled: !!kind,
    queryFn: () => api<PublicationEvidence>(endpoint + '/publication-evidence?kind=' + kind + '&page=' + page),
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
                      {data.otherRevisions} review records on this page refer to an earlier or unspecified commit.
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
