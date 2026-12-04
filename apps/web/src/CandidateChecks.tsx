import { CheckCircle2, CircleAlert, FlaskConical, Hourglass } from 'lucide-react';
import type { CandidateCheckOutcome, CandidateCheckStatus } from '../../../packages/shared/src/index';

const outcomeText: Record<CandidateCheckOutcome, string> = {
  passed: 'Dependency installation, type check, build, and test scripts exited successfully.',
  dependency_install: 'Offline dependency installation failed.',
  typecheck: 'The type-check script failed.',
  build: 'The build script failed.',
  test: 'The test script failed.',
  unsupported_source: 'The source does not meet the runner profile requirements.',
  timeout: 'The check exceeded its time limit.',
  runner_error: 'The runner could not complete the check.',
};

const stages = [['dependency_install', 'Offline dependencies'], ['typecheck', 'Type check'], ['build', 'Build'], ['test', 'Tests']] as const;
const stageStatus = { passed: 'Passed', failed: 'Failed', skipped: 'Not reached', unknown: 'Unavailable' };

export function CandidateChecks({ data, loading, error, disabled, cancelDisabled, run, cancel, state = false }: {
  data?: CandidateCheckStatus; loading: boolean; error?: string; disabled: boolean; cancelDisabled: boolean; run: () => void; cancel: () => void; state?: boolean;
}) {
  const check = data?.check;
  const ongoing = check?.status === 'queued' || check?.status === 'running';
  const failureStage = stages.findIndex(([outcome]) => check?.outcome === outcome);
  const target = state ? 'state revision' : 'candidate';
  const status = check?.status === 'passed' ? 'Passed' : check?.status === 'failed' ? 'Failed' :
    check?.status === 'error' ? 'Runner error' : check?.status === 'cancelled' ? 'Cancelled' : check?.status === 'queued' ? 'Queued' :
    check?.status === 'running' ? 'Running' : data?.configured ? 'Not run' : 'Unavailable';
  return <section className="candidate-checks" aria-label={state ? 'Isolated state checks' : 'Isolated candidate checks'}>
    <header>
      <h3><FlaskConical size={16} /> Isolated checks</h3>
      {data?.required && <span className="badge">Required for approval</span>}
    </header>
    {loading && <p role="status">Loading check status…</p>}
    {error && <p className="notice error" role="alert">{error}</p>}
    {data && <>
      <p role="status">
        {ongoing ? <Hourglass size={14} /> : check?.status === 'passed' ? <CheckCircle2 size={14} /> : <CircleAlert size={14} />}
        {' '}<strong>{status}</strong>{' · '}
        {check?.outcome ? outcomeText[check.outcome] : check?.status === 'running' ? 'The runner leased this ' + target + '.' :
          check?.status === 'queued' ? 'Waiting for an isolated runner.' :
          check?.status === 'cancelled' ? 'This check was cancelled.' :
          data.configured ? 'Run the registered profile against this ' + target + '.' : 'An isolated runner is not configured in this workspace.'}
      </p>
      {data.configured && <div className="actions">
        {ongoing ? <button disabled={cancelDisabled} onClick={cancel}>Cancel isolated checks</button>
          : <button disabled={disabled || (!state && check?.status === 'passed')} onClick={run}>
            <FlaskConical size={15} />{check?.status === 'failed' || check?.status === 'error' || check?.status === 'cancelled'
              ? 'Retry isolated checks' : check?.status === 'passed' ? 'Rerun isolated checks' : 'Run isolated checks'}
          </button>}
      </div>}
      {check?.outcome && <details className="check-stages"><summary>Check stages</summary><ul className="file-list">
        {stages.map(([id, label], index) => {
          const observed = check.evidence?.stages.find(stage => stage.id === id);
          const status = observed ? stageStatus[observed.status] : check.outcome === 'passed' || (failureStage >= 0 && index < failureStage)
            ? 'Passed' : failureStage === index ? 'Failed' : failureStage >= 0 ? 'Not reached' : 'Unavailable';
          return <li key={id}>{label} · {status}</li>;
        })}
      </ul>{check.evidence && <>
        {check.evidence.sandboxMs !== null && <p>Isolated execution · {(check.evidence.sandboxMs / 1000).toFixed(2)} s</p>}
        {check.evidence.archiveSha256 && <p>Source archive SHA-256 <code>{check.evidence.archiveSha256}</code></p>}
      </>}</details>}
      {data.configured && data.runnerLastSeen && <small>Last runner activity <time dateTime={data.runnerLastSeen}>
        {new Date(data.runnerLastSeen).toLocaleTimeString()}</time></small>}
      {check && <small>Checked revision <code>{check.revision.slice(0, 8)}</code>{check.finishedAt &&
        <> · <time dateTime={check.finishedAt}>{new Date(check.finishedAt).toLocaleString()}</time>{check.startedAt && <> · {Math.ceil((Date.parse(check.finishedAt) - Date.parse(check.startedAt)) / 1_000)} s after lease</>}</>}</small>}
    </>}
  </section>;
}
