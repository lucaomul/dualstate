import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { IntegrationPassport } from '../../../packages/shared/src/index';
import type { PipSnapshot } from '../../../packages/shared/src/pip';
import { api } from './api';
import { href } from './navigation';

export function PipSourceEvidence({ project, revision, path }: { project: string; revision: string; path: string }) {
  const [open, setOpen] = useState(false);
  const query = useQuery({
    queryKey: ['pip-source', project, revision, path],
    enabled: open,
    refetchOnMount: 'always',
    queryFn: async () => {
      const snapshot = await api<PipSnapshot>('/projects/' + project + '/pip');
      return snapshot.findings.filter((f) =>
        f.evidence.some((e) => e.revision === revision && e.paths?.includes(path)),
      );
    },
  });
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Pip · evidence for this source</summary>
      {open &&
        (query.isFetching ? (
          <p>Checking this revision…</p>
        ) : query.error ? (
          <p role="alert">{query.error.message}</p>
        ) : (
          <>
            {!query.data?.length && (
              <p>No current Pip findings reference this file at revision {revision.slice(0, 12)}.</p>
            )}
            {query.data?.map((f) => (
              <article key={f.id} className="pip-finding">
                <strong>
                  {f.severity} · {f.conclusion}
                </strong>
                <small>
                  {f.ruleId} · {f.recommendation}
                </small>
                {f.action.kind === 'comparison' && (
                  <a
                    href={href({
                      page: 'Independent States',
                      project,
                      state: f.action.left,
                      compare: f.action.right,
                      file: path,
                    })}
                  >
                    Compare affected states
                  </a>
                )}
                {f.action.kind === 'report' && (
                  <a href={href({ page: 'Integration Sandbox', project, report: f.action.report })}>Review candidate</a>
                )}
              </article>
            ))}
          </>
        ))}
    </details>
  );
}
export function PipFutureState({ project, report }: { project: string; report: string }) {
  const [open, setOpen] = useState(false);
  const query = useQuery({
    queryKey: ['pip-passport', project, report],
    enabled: open,
    refetchInterval: open ? 10000 : false,
    queryFn: () => api<IntegrationPassport>('/projects/' + project + '/integrations/' + report + '/passport'),
  });
  const p = query.error ? undefined : query.data;
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Explain this combined candidate</summary>
      {open &&
        (query.error ? (
          <p role="alert">{query.error.message}</p>
        ) : !p ? (
          <p>Reading integration passport…</p>
        ) : (
          <div className="stack">
            <strong>
              {p.merge.status === 'conflict'
                ? p.merge.conflicts.length + ' unresolved Git conflicts'
                : 'Combined revision ' + p.merge.revision?.slice(0, 12)}{' '}
              · {p.freshness}
            </strong>
            <ul>
              {p.inputs.map((i) => (
                <li key={i.state}>
                  <code>{i.revision.slice(0, 12)}</code> ·{' '}
                  {i.currentRevision === i.revision ? 'Current input' : 'Input has changed or is unavailable'}
                </li>
              ))}
            </ul>
            <small>
              {p.analysis
                ? p.analysis.diagnostics.length + ' compiler diagnostics in the recorded analysis.'
                : 'Static analysis unavailable.'}{' '}
              {p.checks.check
                ? 'Recorded check: ' + p.checks.check.status + '.'
                : 'Isolated checks: ' + p.checks.availability.replaceAll('_', ' ') + '.'}
            </small>
            <small>
              {p.approval.approved ? 'Human approval recorded.' : 'Awaiting human approval.'} {p.reviews.length}{' '}
              recorded review decisions.
            </small>
            <small>
              Static preview · {p.preview.staticHtml.replaceAll('_', ' ')}. Browser execution is verified separately in
              Live Preview.
            </small>
          </div>
        ))}
    </details>
  );
}
