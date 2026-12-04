import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { git } from './git.ts';
import { lockWorkspace } from './maintenance.ts';

// Candidate creation pins the commit before inserting its report. After a crash that
// ref can survive without an owner. Take the same exclusive lock as writers/restores.
export async function inspectCandidateRefs(root: string, project: string, prune: boolean, after?: string) {
  z.uuid().parse(project);
  if (after !== undefined) z.uuid().parse(after);
  const unlock = lockWorkspace(root);
  try {
    const db = new DatabaseSync(join(root, 'workspace.sqlite'), { readOnly: true });
    try {
      if (!db.prepare('SELECT 1 FROM projects WHERE id=?').get(project)) throw new Error('Project not found');
      const repo = join(root, project, 'git');
      const prefix = 'refs/dualstate/integrations/';
      const lines = (await git(repo, 'for-each-ref', '--count=101', '--sort=refname',
        ...(after ? ['--start-after=' + prefix + after] : []),
        '--format=%(refname)%00%(objectname)', prefix)).trimEnd().split('\n').filter(Boolean);
      const stable = (await git(repo, 'rev-parse', '--verify', 'refs/heads/main')).trim();
      const byId = db.prepare('SELECT json_extract(report,\'$.candidate\') AS revision FROM integrations WHERE project=? AND id=?');
      const byRevision = db.prepare('SELECT 1 FROM integrations WHERE project=? AND json_extract(report,\'$.candidate\')=? LIMIT 1');
      const entries = [];
      for (const line of lines.slice(0,100)) {
        const [ref,revision] = line.split('\0');
        const id = ref.slice(prefix.length);
        if (!ref.startsWith(prefix) || !z.uuid().safeParse(id).success || !/^[0-9a-f]{40}$/.test(revision))
          throw new Error('Unexpected candidate reference; manual inspection required');
        const owner = byId.get(project,id);
        let status: 'owned' | 'mismatched' | 'protected' | 'orphan' | 'removed';
        if (owner) status = owner.revision === revision ? 'owned' : 'mismatched';
        else if (stable === revision || byRevision.get(project,revision)) status = 'protected';
        else if (prune) {
          await git(repo,'update-ref','--no-deref','-d',ref,revision);
          status = 'removed';
        } else status = 'orphan';
        entries.push({id,revision,status});
      }
      return {project, entries, next: lines.length > 100 ? entries.at(-1)!.id : null};
    } finally { db.close(); }
  } finally { unlock(); }
}
