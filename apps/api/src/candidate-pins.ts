import { git } from './git.ts';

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
