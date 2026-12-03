import { expect, it } from 'vitest';
import type { Impact, Integration, Project } from '../../../packages/shared/src/index.ts';
import { evaluatePip } from './pip-rules.ts';
import { parsePipCommand, pipDialogue, pipMood, selectPipIssue } from '../../web/src/pip-dialogue.ts';

const contract = 'src/contract.ts';
const use = 'src/consumer.ts';
const project: Project = { id: 'example', name: 'Example', stable: 'base', states: [
  { id: 'a', branch: 'state/a', name: 'Luca', owner: 'Luca', base: 'base', head: 'aaa', changes: [{ path: contract, status: 'M' }] },
  { id: 'b', branch: 'state/b', name: 'Shay', owner: 'Shay', base: 'base', head: 'bbb', changes: [{ path: contract, status: 'M' }, { path: use, status: 'M' }] },
] };
const impact: Impact = { changed: [contract], symbols: [{ path: contract, name: 'Session', kind: 'modified' }],
  removedExports: [], modules: [{ path: contract, imports: [], exports: ['Session'] }], edges: [{ from: use, to: contract }],
  affected: [{ path: use, distance: 1 }], tests: [], diagnostics: [], unsupported: [] };
const input = { project, observedAt: '2026-01-02T03:04:05.000Z', reports: new Map<string, Impact>(),
  integrations: [], checks: new Map(), checksRequired: false, tasks: [] };
it('reports Git overlap as potential, upgrades to verified exported-symbol evidence, and tracks dependency use', () => {
  const overlap = evaluatePip(input);
  expect(overlap).toHaveLength(1);
  expect(overlap[0]).toMatchObject({ ruleId: 'PIP-OVERLAP-001', version: 1, severity: 'warning' });
  expect(overlap[0].conclusion).toContain('potential');
  const reports = new Map([['a', impact], ['b', impact]]);
  const findings = evaluatePip({ ...input, reports });
  expect(findings).toEqual(evaluatePip({ ...input, reports }));
  expect(findings.find(item => item.rule === 'symbol')).toMatchObject({
    severity: 'warning', evidence: [expect.objectContaining({ source: 'impact', revision: 'aaa', project: 'example', symbols: [contract + ' · Session'] }),
      expect.objectContaining({ source: 'impact', revision: 'bbb', observedAt: input.observedAt, status: 'verified' })],
  });
  const dependency = findings.find(item => item.rule === 'dependency')!;
  expect(dependency.evidence[1].paths).toEqual([use]);
  expect(pipDialogue(dependency, true).text).toBe('The changes in Luca deserve a look downstream.');
  const literal = { ...dependency, evidence: [{ ...dependency.evidence[0], label: '$& <script>' }] };
  expect(pipDialogue(literal, true).text).toContain('$& <script>');
  expect(evaluatePip({ ...input, observedAt: '2026-02-02T03:04:05.000Z' })[0].id).toBe(overlap[0].id);
  expect(evaluatePip({ ...input, project: { ...project, states: [project.states[0], { ...project.states[1], archived: true }] } })).toEqual([]);
});

it('does not interpret missing, stale or optional check results as required test failures', () => {
  const report: Integration = { id: 'candidate', stable: 'base', states: [{ id: 'a', head: 'aaa' }], candidate: 'next',
    conflicts: [], impact: { ...impact, diagnostics: [] }, tests: 'unavailable', approved: false, notes: [] };
  const failed = { id: 'check', revision: 'next', status: 'failed', outcome: 'test' } as const;
  const state = { ...input, integrations: [report] };
  expect(evaluatePip(state).some(item => item.rule === 'check')).toBe(false);
  const optional = evaluatePip({ ...state, checks: new Map([[report.id, failed]]) }).find(item => item.rule === 'check')!;
  expect(optional.severity).toBe('warning');
  expect(optional.conclusion).toContain('Individual test counts are unavailable');
  const required = evaluatePip({ ...state, checksRequired: true, checks: new Map([[report.id, failed]]) }).find(item => item.rule === 'check')!;
  expect(required.severity).toBe('blocker');
  expect(pipMood(selectPipIssue([...evaluatePip(state), required]), { loading: false, examining: true, integrated: true })).toBe('warning');
  expect(pipDialogue(required, true)).toMatchObject({ expression: 'warning', text: required.conclusion });
  expect(pipDialogue(optional, true)).toEqual(pipDialogue(optional, true));
  expect(pipDialogue(optional, false).text).toBe(optional.conclusion);
  expect(evaluatePip({ ...state, checks: new Map([[report.id, { ...failed, revision: 'different' }]]) }).some(item => item.rule === 'check')).toBe(false);
  const stale = evaluatePip({ ...state, checks: new Map([[report.id, failed]]), project: { ...project, stable: 'moved' } });
  expect(stale.some(item => item.rule === 'stale')).toBe(true);
  expect(stale.some(item => item.rule === 'check')).toBe(false);
  expect(parsePipCommand('Why can’t I merge?')).toBe('blockers');
  expect(parsePipCommand('Imagine that the test suite passed')).toBeUndefined();
});
