import { relative } from 'node:path';

function emit(item) {
  process.stdout.write('DUALSTATE_TEST ' + JSON.stringify(item) + '\n');
}

export default class EvidenceReporter {
  onTestRunStart() {
    emit({ kind: 'framework', name: 'vitest' });
  }
  onTestCaseResult(test) {
    const { state, errors } = test.result();
    if (!['passed', 'failed', 'skipped'].includes(state)) return;
    const suites = [];
    for (let parent = test.parent; parent.type === 'suite' && suites.length < 8; parent = parent.parent) {
      suites.unshift(parent.name.slice(0, 120));
    }
    const error = state === 'failed' ? errors?.[0]?.message : undefined;
    emit({ kind: 'test', file: relative(process.cwd(), test.module.moduleId), name: test.name.slice(0, 180),
      suites, line: test.location?.line ?? 0, status: state,
      durationMs: Math.max(0, Math.round(test.diagnostic()?.duration ?? 0)),
      ...(error && { error: error.slice(0, 480) }) });
  }
  onUserConsoleLog(log) {
    emit({ kind: 'output', text: log.content.slice(0, 512) });
    return false;
  }
  onTestRunEnd(modules, errors, reason) {
    if (reason !== 'interrupted' && !errors.length && modules.length &&
        !modules.some(module => module.errors().length)) emit({ kind: 'end' });
    else emit({ kind: 'output', text: 'Vitest did not complete all modules. Inspect diagnostics.\n' });
  }
}
