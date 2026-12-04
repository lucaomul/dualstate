import type { OrganizationIntentEvidence, OrganizationIntentPolicy } from '../../../packages/shared/src/intent-policy.ts';
import { tree } from './git.ts';

export interface ActiveIntentPolicy extends OrganizationIntentPolicy {
  organization: string;
}

export async function inspectOrganizationIntents(repo: string, base: string, candidate: string,
  policy: ActiveIntentPolicy): Promise<OrganizationIntentEvidence> {
  const [before, after] = await Promise.all([tree(repo, base, policy.paths), tree(repo, candidate, policy.paths)]);
  const original = new Map(before.map(file => [file.path, file]));
  const proposed = new Map(after.map(file => [file.path, file]));
  return { organization: policy.organization, version: policy.version, base, candidate, files: policy.paths.map(path => {
    const source = original.get(path);
    const target = proposed.get(path);
    return { path, status: !source ? 'absent_from_base' : target?.oid === source.oid && target.mode === source.mode ? 'preserved' : 'changed' };
  }) };
}
