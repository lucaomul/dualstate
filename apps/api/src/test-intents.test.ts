import { expect, it } from 'vitest';
import type { CheckArtifact, CheckArtifactReference, TestCaseEvidence } from '../../../packages/shared/src/check-artifact.ts';
import { evaluateTestIntents } from './test-intents.ts';

it('requires a unique exact test with complete evidence for the selected revision', () => {
  const requirement = { file: 'test/contract.test.mjs', name: 'supports sessions' };
  const rules = [{ scope: 'organization' as const, policyVersion: 4, requirement }];
  const item: TestCaseEvidence = { ...requirement, status: 'passed', line: 3, durationMs: 10 };
  const report: CheckArtifact = { version: 1, check: 'check', attempt: 1, profile: 'profile', archiveSha256: 'archive',
    revision: 'selected', complete: true, tests: [item], output: '' };
  const ref: CheckArtifactReference = { id: 'check', sha256: 'digest', complete: true,
    counts: { passed: 1, failed: 0, skipped: 0 }, expiresAt: '2027-01-01' };
  const status = (document: CheckArtifact) => evaluateTestIntents('selected', rules, { document, ref })[0];
  expect(status(report)).toMatchObject({ status: 'passed', artifact: { id: 'check', sha256: 'digest' }, policyVersion: 4 });
  expect(status({ ...report, revision: 'previous' }).status).toBe('unavailable');
  expect(status({ ...report, complete: false }).status).toBe('unavailable');
  expect(status({ ...report, tests: [item, { ...item, status: 'failed' }] }).status).toBe('ambiguous');
  expect(status({ ...report, tests: [{ ...item, status: 'skipped' }] }).status).toBe('skipped');
  expect(status({ ...report, tests: [{ ...item, file: 'test/other.test.mjs' }] }).status).toBe('missing');
});

it('requires every Vitest suite descendant and validates current resolved module edges', () => {
  const tests: TestCaseEvidence[] = [
    { file: 'contract.test.ts', name: 'first', suites: ['API'], line: 12, status: 'passed', durationMs: 8 },
    { file: 'contract.test.ts', name: 'second', suites: ['API', 'Nested'], line: 16, status: 'skipped', durationMs: 0 },
  ];
  const document: CheckArtifact = { version: 1, check: 'check', attempt: 1, profile: 'image', revision: 'git',
    archiveSha256: 'archive', complete: true, framework: 'vitest', tests, output: '' };
  const ref: CheckArtifactReference = { id: 'check', sha256: 'hash', complete: true, counts: { passed: 1, failed: 0, skipped: 1 },
    expiresAt: '2027-01-01' };
  const suite = { scope: 'organization' as const, requirement: { kind: 'suite' as const, file: 'contract.test.ts', name: 'API' } };
  expect(evaluateTestIntents('git', [suite], { document, ref })[0].status).toBe('skipped');
  expect(evaluateTestIntents('git', [suite], { document: { ...document, tests: [tests[0]] }, ref })[0].status).toBe('passed');
  expect(evaluateTestIntents('git', [suite], { document: { ...document, framework: 'node' }, ref })[0].status).toBe('unavailable');
  const dependency = { scope: 'candidate' as const, requirement: { kind: 'dependency' as const, file: 'app.ts', name: 'session.ts' } };
  const modules = [{ path: 'app.ts', imports: [], exports: [] }];
  expect(evaluateTestIntents('git', [dependency], undefined, { modules, edges: [] })[0]).toMatchObject({ status: 'missing', source: 'module_graph' });
  expect(evaluateTestIntents('git', [dependency], undefined, { modules, edges: [{ from: 'app.ts', to: 'session.ts' }] })[0].status).toBe('passed');
});

it('enforces forbidden dependency edges and keeps absent module evidence unavailable', () => {
  const requirement = {kind:'no_dependency' as const,file:'public.ts',name:'private.ts'};
  const rules=[{scope:'organization' as const,policyVersion:3,requirement}];
  const modules=[{path:'public.ts',imports:[],exports:[]}];
  expect(evaluateTestIntents('sha',rules,undefined,{modules,edges:[]})[0]).toMatchObject({status:'passed',policyVersion:3,source:'module_graph'});
  expect(evaluateTestIntents('sha',rules,undefined,{modules,edges:[{from:'public.ts',to:'private.ts'}]})[0].status).toBe('failed');
  expect(evaluateTestIntents('sha',rules,undefined,{modules:[],edges:[]})[0].status).toBe('unavailable');
  expect(evaluateTestIntents('sha',rules)[0].status).toBe('unavailable');
});

it('requires an exact declared export and never turns absent module evidence into a pass',()=>{
 const rule={scope:'project' as const,policyVersion:2,requirement:{kind:'export' as const,file:'api.ts',name:'Session'}};
 const modules=[{path:'api.ts',imports:[],exports:['Session','default']}];
 expect(evaluateTestIntents('sha',[rule],undefined,{modules,edges:[]})[0]).toMatchObject({status:'passed',source:'module_graph',policyVersion:2});
 expect(evaluateTestIntents('sha',[{...rule,requirement:{...rule.requirement,name:'session'}}],undefined,{modules,edges:[]})[0].status).toBe('missing');
 expect(evaluateTestIntents('sha',[rule],undefined,{modules:[],edges:[]})[0].status).toBe('unavailable');
 expect(evaluateTestIntents('sha',[rule])[0].status).toBe('unavailable');
});
