import { candidatePins } from './candidate-pins.ts';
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
      // --start-after supports Git's default lexical order and cannot be combined
      // with ref patterns. Later namespaces can fill the tail of the last page.
      const range = after ? ['--start-after=' + prefix + after] : [prefix];
      const lines = (await git(repo, 'for-each-ref', '--count=101',
        '--format=%(refname)%00%(objectname)', ...range)).trimEnd().split('\n')
        .filter(line => line.startsWith(prefix));
      const stable = (await git(repo, 'rev-parse', '--verify', 'refs/heads/main')).trim();
      const byId = db.prepare(`SELECT json_extract(report,'$.candidate') AS revision,
        json_extract(report,'$.expiredCandidate.revision') AS expired FROM integrations WHERE project=? AND id=?`);
      const byRevision = db.prepare('SELECT 1 FROM integrations WHERE project=? AND json_extract(report,\'$.candidate\')=? LIMIT 1');
      const entries = [];
      for (const line of lines.slice(0,100)) {
        const [ref,revision] = line.split('\0');
        const id = ref.slice(prefix.length);
        if (!ref.startsWith(prefix) || !z.uuid().safeParse(id).success || !/^[0-9a-f]{40}$/.test(revision))
          throw new Error('Unexpected candidate reference; manual inspection required');
        const owner = byId.get(project,id);
        let status: 'owned' | 'pending_expiration' | 'mismatched' | 'protected' | 'orphan' | 'removed';
        if (owner?.expired === revision && owner.revision === null) status = 'pending_expiration';
        else if (owner) status = owner.revision === revision ? 'owned' : 'mismatched';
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

const revision = z.string().regex(/^[0-9a-f]{40}$/);
const expiration = z.object({ revision, at: z.iso.datetime() });
const storedCandidate = z.object({
  id: z.uuid(), stable: revision, candidate: revision.nullable(), approved: z.boolean(),
  states: z.array(z.object({id:z.uuid(),head:revision})).min(1).max(12),
  createdAt: z.iso.datetime(), expiredCandidate: expiration.optional(),
  approval: z.unknown().optional(), approvalIntent: z.unknown().optional(), publication: z.unknown().optional(),
  notes: z.array(z.unknown()), reviews: z.array(z.unknown()).optional(),
});

function hasActiveWork(root: string, project: string, report: string) {
  for (const [file, query] of [
    ['checks.sqlite', "SELECT 1 FROM candidate_checks WHERE project=? AND report=? AND status IN ('queued','running') LIMIT 1"],
    ['companion.sqlite', "SELECT 1 FROM companion_jobs WHERE project=? AND report=? AND status IN ('queued','paused','running') LIMIT 1"],
  ]) {
    const db = new DatabaseSync(join(root,file), {readOnly:true});
    try { if (db.prepare(query).get(project,report)) return true; }
    finally { db.close(); }
  }
  return false;
}

// An operator supplies the exact report, old OID and exclusive age cutoff.
// Mark the catalog first so a stopped process never leaves a live report with a deleted pin.
export async function expireCandidate(root: string, project: string, id: string, expected: string, before: string) {
  z.uuid().parse(project);
  z.uuid().parse(id);
  revision.parse(expected);
  const cutoff = Date.parse(z.iso.datetime().parse(before));
  if (cutoff > Date.now()) throw new Error('Retention cutoff must not be in the future');
  const unlock = lockWorkspace(root);
  try {
    const db = new DatabaseSync(join(root,'workspace.sqlite'));
    try {
      const row = db.prepare('SELECT report FROM integrations WHERE project=? AND id=?').get(project,id);
      if (!row) throw new Error('Candidate report not found');
      const report = storedCandidate.parse(JSON.parse(String(row.report)));
      const prior = report.expiredCandidate;
      if (report.id !== id || (prior ? prior.revision !== expected || report.candidate !== null : report.candidate !== expected))
        throw new Error('Candidate identity or revision changed');
      if (report.approved || report.approval || report.approvalIntent || report.publication ||
          report.notes.length || report.reviews?.length || Date.parse(report.createdAt) >= cutoff)
        throw new Error('Candidate is protected or within retention');

      const repo = join(root,project,'git');
      const stable = (await git(repo,'rev-parse','--verify','refs/heads/main')).trim();
      if (stable === expected) throw new Error('Stable candidate is protected');
      if (!prior && stable === report.stable) {
        const state = db.prepare(`SELECT EXISTS (SELECT 1 FROM state_archives WHERE id=states.id) AS archived
          FROM states WHERE project=? AND id=?`);
        let superseded = false;
        for (const input of report.states) {
          const recorded = state.get(project,input.id);
          if (!recorded) throw new Error('Candidate input is missing from this project');
          const head = (await git(repo,'rev-parse','--verify','refs/heads/state/' + input.id + '^{commit}')).trim();
          if (recorded.archived || head !== input.head) superseded = true;
        }
        if (!superseded) throw new Error('The current candidate is protected');
      }
      const shared = db.prepare(`SELECT 1 FROM integrations WHERE project=? AND id<>? AND
        (json_extract(report,'$.candidate')=? OR json_extract(report,'$.stable')=? OR
         EXISTS (SELECT 1 FROM json_each(integrations.report,'$.states') s WHERE json_extract(s.value,'$.head')=?)) LIMIT 1`)
        .get(project,id,expected,expected,expected);
      if (shared || hasActiveWork(root,project,id)) throw new Error('Candidate is referenced by another report or active work');
      const ref = 'refs/dualstate/integrations/' + id;
      const pin = (await candidatePins(repo,[id])).get(id);
      if (!(prior && pin === undefined) && pin !== expected)
        throw new Error('Candidate pin is missing or inconsistent with the report');

      const receipt = prior ?? { revision:expected, at:new Date().toISOString() };
      if (!prior) {
        const updated = db.prepare(`UPDATE integrations SET report=json_set(report,'$.candidate',NULL,'$.expiredCandidate',json(?))
          WHERE project=? AND id=? AND report=?`).run(JSON.stringify(receipt),project,id,row.report);
        if (!updated.changes) throw new Error('Candidate report changed');
      }
      if (pin) await git(repo,'update-ref','--no-deref','-d',ref,expected);
      return { project, report:id, expiredCandidate:receipt };
    } finally { db.close(); }
  } finally { unlock(); }
}
