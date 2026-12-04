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
