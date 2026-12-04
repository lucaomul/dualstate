import { z } from 'zod';
import { sourcePath } from './git.ts';
import type { CheckArtifact, CheckArtifactReference } from '../../../packages/shared/src/check-artifact.ts';
import type { TestIntent, TestIntentResult } from '../../../packages/shared/src/intent-policy.ts';
import type { Impact } from '../../../packages/shared/src/index.ts';

const path = z.string().min(1).max(240).transform(sourcePath);
const label = z.string().trim().min(1).max(180);
const scope = { file: path, whenChanged: path.optional(), whenAffected: path.optional() };
export const testIntentSchema = z.union([
  z.object({...scope,kind:z.literal('export'),name:label}).strict(),
  z.object({ ...scope, kind: z.enum(['dependency', 'no_dependency']), name: path }).strict(),
  z.object({ ...scope, kind: z.enum(['case', 'suite']).optional(), name: label,
    suites: z.array(label.max(120)).max(7).optional() }).strict(),
]);

export function requirementKey(test: TestIntent) {
  return JSON.stringify([test.kind ?? 'case', test.file, test.name, test.suites ?? [], test.whenChanged ?? null, test.whenAffected ?? null]);
}

export function evaluateTestIntents(
  revision: string,
  requirements: Pick<TestIntentResult, 'requirement' | 'scope' | 'policyVersion'>[],
  evidence?: { document: CheckArtifact; ref: CheckArtifactReference },
  impact?: Pick<Impact, 'edges' | 'modules'> | null,
): TestIntentResult[] {
  return requirements.map(item => {
    const { requirement } = item;
    if(requirement.kind==='export'){
      const module=impact?.modules.find(module=>module.path===requirement.file);
      if(!module)return {...item,status:'unavailable'};
      return {...item,status:module.exports.includes(requirement.name)?'passed':'missing',source:'module_graph'};
    }
    if (requirement.kind === 'dependency' || requirement.kind === 'no_dependency') {
      if (!impact || !impact.modules.some(module => module.path === requirement.file)) return { ...item, status: 'unavailable' };
      const resolved = impact.edges.some(edge => edge.from === requirement.file && edge.to === requirement.name);
      return { ...item, status: requirement.kind === 'no_dependency' ? (resolved ? 'failed' : 'passed') : (resolved ? 'passed' : 'missing'), source: 'module_graph' };
    }
    if (!evidence || evidence.document.revision !== revision) return { ...item, status: 'unavailable' };
    const { document, ref } = evidence;
    const artifact = { id: ref.id, sha256: ref.sha256 };
    const isSuite = requirement.kind === 'suite';
    const matchSuite = [...(requirement.suites ?? []), ...(isSuite ? [requirement.name] : [])];
    if (isSuite && document.framework !== 'vitest') return { ...item, status: 'unavailable', artifact };
    const matches = document.tests.filter(test => {
      if (test.file !== requirement.file || (!isSuite && test.name !== requirement.name)) return false;
      const suites = test.suites ?? [];
      if (isSuite) return matchSuite.every((suite, index) => suites[index] === suite);
      return !requirement.suites || (suites.length === matchSuite.length && matchSuite.every((suite, index) => suites[index] === suite));
    });
    let status: TestIntentResult['status'] = 'unavailable';
    if ((!isSuite && matches.length > 1) ||
        (isSuite && new Set(matches.map(test => JSON.stringify([test.suites, test.name]))).size < matches.length)) status = 'ambiguous';
    else if (matches.some(test => test.status === 'failed')) status = 'failed';
    else if (matches.some(test => test.status === 'skipped')) status = 'skipped';
    else if (document.complete) status = matches.length > 0 ? 'passed' : 'missing';
    return { ...item, status, artifact };
  });
}
