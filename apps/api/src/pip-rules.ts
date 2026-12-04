import type { TestIntentEvidence } from '../../../packages/shared/src/intent-policy.ts';
import { createHash } from 'node:crypto';
import type { CandidateCheck, Impact, Integration, Project } from '../../../packages/shared/src/index.ts';
import type { PipEvidence, PipFinding, PipMilestone, PipRule, PipTask } from '../../../packages/shared/src/pip.ts';

export const pipRules: Record<PipRule, { id: string; version: number; input: string; recommendation: string }> = {
  overlap: { id: 'PIP-OVERLAP-001', version: 1, input: 'Git changes from two unarchived states', recommendation: 'Compare the changes and agree who owns the shared file.' },
  symbol: { id: 'PIP-OVERLAP-002', version: 1, input: 'Current reports with the same modified export', recommendation: 'Compare the contract changes and assign a single owner.' },
  dependency: { id: 'PIP-DEPENDENCY-001', version: 1, input: 'Current report with changed exports and downstream files changed in another state', recommendation: 'Review the affected files and verify their use of the changed contract.' },
  conflict: { id: 'PIP-INTEGRATION-001', version: 1, input: 'Current integration report with Git conflicts', recommendation: 'Open the integration report and resolve the conflicting paths.' },
  check: { id: 'PIP-TEST-001', version: 1, input: 'Failed isolated check for the exact current candidate', recommendation: 'Open isolated checks on the integration report and inspect the failed stage.' },
  approval: { id: 'PIP-REVIEW-001', version: 1, input: 'Current clean candidate awaiting approval', recommendation: 'Ask a maintainer to review the candidate and explicitly approve it.' },
  peer_review: { id: 'PIP-REVIEW-002', version: 1, input: 'Current candidate blocked by configured peer review', recommendation: 'Open the integration report to resolve active feedback or request a review from another maintainer.' },
  stale: { id: 'PIP-STALENESS-001', version: 1, input: 'Open integration whose recorded inputs differ from current state or stable refs', recommendation: 'Prepare a fresh integration candidate from the current revisions.' },
  integrated: { id: 'PIP-INTEGRATION-002', version: 1, input: 'Approval record matches the current stable candidate', recommendation: 'Open the integration record to review what was approved.' },
  static: { id: 'PIP-STATIC-001', version: 1, input: 'Current candidate with new static diagnostics', recommendation: 'Review and fix the reported diagnostics before approving.' },
  checks_required: { id: 'PIP-TEST-002', version: 1, input: 'Current candidate with required checks and no passing exact-revision result', recommendation: 'Run the configured check profile and review its result.' },
  intent: { id: 'PIP-INTENT-001', version: 1, input: 'Candidate violates a maintainer file preservation requirement', recommendation: 'Review the affected files and prepare a revised candidate.' },
  scope: { id: 'PIP-SCOPE-001', version: 1, input: 'Active milestone and open work outside it', recommendation: 'Confirm whether this work belongs to the current milestone.' },
  task: { id: 'PIP-TASK-001', version: 1, input: 'Open work items with matching implementation paths', recommendation: 'Review assignments and split the work or choose a shared owner.' },
};
const order = { blocker: 0, warning: 1, suggestion: 2, info: 3 };
type Input = { project: Project; observedAt: string; reports: ReadonlyMap<string, Impact>; integrations: Integration[];
  checks: ReadonlyMap<string, Pick<CandidateCheck, 'id' | 'revision' | 'status' | 'outcome' | 'evidence'>>; checksRequired: boolean;
  peerReview?: ReadonlyMap<string, 'changes_requested' | 'needs_reviewer'>; organizationIntents?: ReadonlyMap<string, string[]>; testIntents?: ReadonlyMap<string, TestIntentEvidence>;
  tasks: PipTask[]; milestone?: PipMilestone };

export function evaluatePip({ project, observedAt, reports, integrations, checks, checksRequired, peerReview, organizationIntents, testIntents, tasks, milestone }: Input) {
  const findings: PipFinding[] = [];
  function evidence(source: PipEvidence['source'], entity: string, label: string, revision?: string, paths?: string[], state?: string): PipEvidence {
    return { source, project: project.id, entity, label, revision, paths, state, observedAt, status: 'verified' };
  }
  function add(rule: PipRule, key: unknown, finding: Omit<PipFinding, 'id' | 'rule' | 'ruleId' | 'version' | 'recommendation'>) {
    const { id: ruleId, version, recommendation } = pipRules[rule];
    const id = createHash('sha256').update(JSON.stringify([project.id, ruleId, version, key])).digest('hex').slice(0, 32);
    findings.push({ ...finding, id, rule, ruleId, version, recommendation });
  }
  const active = project.states.filter(state => !state.archived && state.changes.length).sort((a, b) => a.id.localeCompare(b.id));
  const exports = new Map(active.map(state => {
    const report = reports.get(state.id);
    const entries = new Set(report?.modules.flatMap(module => module.exports.map(name => module.path + '\0' + name)));
    const modified = report?.symbols.filter(symbol => symbol.kind === 'modified' && entries.has(symbol.path + '\0' + symbol.name)) ?? [];
    return [state.id, modified];
  }));
  const imports = new Map([...reports].map(([id, report]) => {
    const byFile = new Map<string, Set<string>>();
    for (const edge of report.edges) {
      const imports = byFile.get(edge.from) ?? new Set<string>();
      imports.add(edge.to);
      byFile.set(edge.from, imports);
    }
    return [id, byFile];
  }));
  for (const [index, left] of active.entries()) {
    const leftPaths = new Set(left.changes.map(change => change.path));
    for (const right of active.slice(index + 1)) {
      const pair = [left.id, right.id];
      const action = { kind: 'comparison' as const, left: left.id, right: right.id };
      const paths = right.changes.map(change => change.path).filter(path => leftPaths.has(path)).sort();
      const leftExports = exports.get(left.id)!;
      const rightExports = new Set(exports.get(right.id)!.map(symbol => symbol.path + '\0' + symbol.name));
      const symbols = leftExports.filter(symbol => rightExports.has(symbol.path + '\0' + symbol.name))
        .sort((a, b) => a.path.localeCompare(b.path) || a.name.localeCompare(b.name));
      if (symbols.length) {
        const labels = symbols.map(symbol => symbol.path + ' · ' + symbol.name);
        add('symbol', [pair, labels], { severity: 'warning',
          conclusion: 'Both states modified the same exported declarations.', action: { ...action, path: symbols[0].path },
          evidence: [left, right].map(state => ({ ...evidence('impact', state.id, state.name, state.head,
            [...new Set(symbols.map(symbol => symbol.path))].slice(0, 20), state.id), symbols: labels.slice(0, 20) })) });
      } else if (paths.length) {
        add('overlap', [pair, paths], { severity: 'warning',
          conclusion: 'Both states changed ' + paths.length + (paths.length === 1 ? ' file. ' : ' files. ') + 'The overlap is a potential conflict.',
          action: { ...action, path: paths[0] }, evidence: [left, right].map(state => evidence('git', state.id, state.name, state.head, paths.slice(0, 20), state.id)) });
      }
      for (const [source, consumer] of [[left, right], [right, left]]) {
        const report = reports.get(source.id);
        const changedExports = [...exports.get(source.id)!, ...(report?.removedExports ?? [])];
        const contractPaths = [...new Set(changedExports.map(symbol => symbol.path))].sort();
        if (!contractPaths.length || !report) continue;
        const consumerImports = imports.get(consumer.id);
        const byFile = consumerImports ?? imports.get(source.id)!;
        const affected = consumer.changes.map(change => change.path).filter(path => {
          const targets = byFile.get(path);
          return targets && contractPaths.some(contract => targets.has(contract));
        }).sort();
        if (affected.length) add('dependency', [source.id, consumer.id, contractPaths, affected, Boolean(consumerImports)], {
          severity: 'warning', conclusion: consumerImports
            ? 'Files changed in one state import a module with export changes in another. Review compatibility.'
            : 'Files changed in another state are known consumers in the analyzed revision. Their current dependency use is unverified.',
          action, evidence: [evidence('impact', source.id, source.name, source.head, contractPaths.slice(0, 20), source.id),
            evidence(consumerImports ? 'impact' : 'git', consumer.id, consumer.name, consumer.head, affected.slice(0, 20), consumer.id)],
        });
      }
    }
  }

  const current = new Map(project.states.filter(state => !state.archived).map(state => [state.id, state.head]));
  for (const report of integrations) {
    const action = { kind: 'report' as const, report: report.id };
    const items = [evidence('integration', report.id, 'Integration report', report.candidate ?? report.stable, report.conflicts.slice(0, 20))];
    if (report.approved) {
      if (report.candidate && report.approval?.revision === project.stable) add('integrated', report.approval.revision, {
        severity: 'info', conclusion: 'An authorized approval advanced local stable to this candidate.', action, evidence: items,
      });
      continue;
    }
    if (report.stable !== project.stable || report.states.some(state => current.get(state.id) !== state.head)) {
      add('stale', report.id, { severity: 'warning', conclusion: 'The integration input revisions changed after this report.', action, evidence: items });
      continue;
    }
    if (report.conflicts.length) add('conflict', report.id, {
      severity: 'blocker', conclusion: 'Git recorded ' + report.conflicts.length + ' unresolved conflict paths.', action, evidence: items,
    });
    const violated = [...new Set([...(report.pathIntents ?? [])
      .filter(intent => intent.status === 'changed' && intent.revision === report.candidate).map(intent => intent.path),
      ...(organizationIntents?.get(report.id) ?? [])])].sort();
    if (violated.length) add('intent', [report.id, report.candidate, violated], {
      severity: 'blocker', conclusion: 'The candidate changed a file required to remain identical to stable.',
      action, evidence: [evidence('integration', report.id, 'File preservation requirement', report.candidate!, violated)],
    });
    const testContract = testIntents?.get(report.id);
    const blockedTests = testContract?.results.filter(result => result.status !== 'passed') ?? [];
    if (testContract && blockedTests.length) add('intent', [report.id, testContract.fingerprint], {
      severity: 'blocker',
      conclusion: blockedTests.length + ' ' + (blockedTests.length === 1 ? 'requirement lacks' : 'requirements lack') + ' passing evidence for this candidate.',
      action,
      evidence: blockedTests.slice(0, 8).map(result => evidence('integration', report.id,
        result.requirement.name + ' · ' + result.status, testContract.revision, [result.requirement.file])),
    });
    const check = checks.get(report.id);
    if (report.candidate && check?.revision === report.candidate && check.status === 'failed') {
      add('check', check.id, { severity: checksRequired ? 'blocker' : 'warning',
        conclusion: check.outcome === 'test' ? check.evidence?.artifact ?
          'The isolated test command failed. Retained evidence recorded ' + check.evidence.artifact.counts.failed + ' failing tests.'
          : 'The isolated test command failed. Individual test counts are unavailable.'
          : 'An isolated check failed at the ' + (check.outcome?.replaceAll('_', ' ') ?? 'unknown') + ' stage.',
        action, evidence: [...items, evidence('checks', check.id, 'Isolated check result', check.revision)] });
    }
    if (report.candidate && report.impact?.diagnostics.length) add('static', report.id, {
      severity: 'blocker', conclusion: 'Supported static analysis found new diagnostics in this candidate.', action, evidence: items,
    });
    if (report.candidate && checksRequired && (check?.revision !== report.candidate || !['passed', 'failed'].includes(check.status))) {
      add('checks_required', [report.id, check?.revision === report.candidate ? check.status : 'unavailable'], {
        severity: 'blocker', conclusion: 'Required checks have no passing result for this candidate.', action, evidence: items,
      });
    }
    if (report.candidate && report.impact && !report.impact.diagnostics.length && !report.conflicts.length && !violated.length) {
      const review = peerReview?.get(report.id);
      if (review) {
        add('peer_review', [report.id, report.candidate, review], {
          severity: 'blocker',
          conclusion: review === 'changes_requested'
            ? 'An active maintainer has requested changes on this candidate.'
            : 'A different active project maintainer must review this candidate before approval.',
          action, evidence: items,
        });
      } else {
        add('approval', report.id, {
          severity: 'blocker', conclusion: 'Human approval is required before local stable can advance.', action, evidence: items,
        });
      }
    }
  }

  const targets = new Map<string, PipTask[]>();
  for (const task of tasks) if (task.status !== 'done' && task.target) {
    const list = targets.get(task.target) ?? [];
    list.push(task);
    targets.set(task.target, list);
  }
  for (const [target, group] of targets) if (group.length > 1) add('task', [target, group.map(task => task.id).sort()], {
    severity: 'warning', conclusion: group.length + ' open work items reference the same implementation path.',
    action: { kind: 'coordination' }, evidence: group.slice(0, 12).map(task => evidence('coordination', task.id, task.title, task.claimedRevision, [target], task.state)),
  });
  if (milestone) {
    const outside = tasks.filter(task => task.status !== 'done' && task.milestone !== milestone.id);
    if (outside.length) add('scope', [milestone.id, outside.map(task => task.id).sort()], {
      severity: 'suggestion', conclusion: outside.length + (outside.length === 1 ? ' open work item is' : ' open work items are') + ' outside the active milestone.',
      action: { kind: 'coordination' }, evidence: [
        evidence('coordination', milestone.id, milestone.title),
        ...outside.slice(0, 12).map(task => evidence('coordination', task.id, task.title, undefined, [task.target], task.state)),
      ],
    });
  }
  return findings.sort((a, b) => order[a.severity] - order[b.severity] || a.id.localeCompare(b.id)).slice(0, 150);
}
