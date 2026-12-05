import { z } from 'zod';
import { git, InputError } from './git.ts';

const prefix = 'refs/dualstate/integrations/';

// Return null for an indirect or non-commit ref and omit missing refs.
export async function candidatePins(repo: string, ids: string[]) {
  const refs = ids.map(id => prefix + id);
  const output = await git(repo,'for-each-ref','--format=%(refname)%00%(objectname)%00%(objecttype)%00%(symref)',...refs);
  const pins = new Map<string,string|null>();
  for (const line of output.trimEnd().split('\n').filter(Boolean)) {
    const [ref,oid,type,target] = line.split('\0');
    pins.set(ref.slice(prefix.length),type === 'commit' && !target ? oid : null);
  }
  return pins;
}

export const candidateCapacity = z.object({
  pins: z.number().int().min(1).max(100_000).default(1024),
  objectKiB: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).default(1024 * 1024),
}).strict();

export async function measureCandidateCapacity(repo: string, limit: z.infer<typeof candidateCapacity>) {
  const [lines, statistics] = await Promise.all([
    git(repo, 'for-each-ref', '--count=' + (limit.pins + 1), '--format=x', prefix),
    git(repo, 'count-objects', '-v'),
  ]);
  const count = lines.split('\n').filter(Boolean).length;
  const sizes = new Map(statistics.split('\n').map(line => line.split(': ', 2) as [string,string]));
  const fields = ['size', 'size-pack', 'size-garbage'].map(name => Number(sizes.get(name)));
  if (!fields.every(size => Number.isSafeInteger(size) && size >= 0))
    throw new InputError('Git object storage measurement unavailable', 503);
  const [looseKiB, packedKiB, garbageKiB] = fields;
  const totalKiB = looseKiB + packedKiB + garbageKiB;
  return {
    pins: { count: Math.min(count, limit.pins), limit: limit.pins, truncated: count > limit.pins },
    objects: { looseKiB, packedKiB, garbageKiB, totalKiB, limitKiB: limit.objectKiB },
    canAdmit: count < limit.pins && totalKiB < limit.objectKiB,
  };
}

export async function checkCandidateCapacity(repo: string, limit: z.infer<typeof candidateCapacity>) {
  const { pins, objects } = await measureCandidateCapacity(repo, limit);
  if (pins.count >= pins.limit)
    throw new InputError(`Candidate pin limit reached (${pins.limit}). Inspect retention before creating another candidate.`, 507);
  if (objects.totalKiB >= objects.limitKiB)
    throw new InputError(`Git object storage is ${objects.totalKiB} KiB (project limit ${objects.limitKiB} KiB). Inspect retention and repository maintenance.`, 507);
}
