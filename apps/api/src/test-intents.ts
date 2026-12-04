import { z } from 'zod';
import { sourcePath } from './git.ts';
import type { CheckArtifact, CheckArtifactReference } from '../../../packages/shared/src/check-artifact.ts';
import type { TestIntentResult } from '../../../packages/shared/src/intent-policy.ts';

const path = z.string().min(1).max(240).transform(sourcePath);
export const testIntentSchema = z.object({
  file: path,
  name: z.string().trim().min(1).max(180),
  whenChanged: path.optional(),
}).strict();

export function evaluateTestIntents(
  revision: string,
  requirements: Pick<TestIntentResult, 'requirement' | 'scope' | 'policyVersion'>[],
  evidence?: { document: CheckArtifact; ref: CheckArtifactReference },
): TestIntentResult[] {
  return requirements.map(item => {
    if (!evidence || evidence.document.revision !== revision) return { ...item, status: 'unavailable' };
    const { document, ref } = evidence;
    const matches = document.tests.filter(test => test.file === item.requirement.file && test.name === item.requirement.name);
    const artifact = { id: ref.id, sha256: ref.sha256 };
    let status: TestIntentResult['status'] = 'unavailable';
    if (matches.length > 1) status = 'ambiguous';
    else if (matches[0]?.status === 'failed' || matches[0]?.status === 'skipped') status = matches[0].status;
    else if (document.complete) status = matches[0]?.status ?? 'missing';
    return { ...item, status, artifact };
  });
}
