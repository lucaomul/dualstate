import { z } from 'zod';
import type { BuilderChange, BuilderFileReview } from '../../../packages/shared/src/builder.ts';
import { git, InputError, MAX_FILE, MAX_FILES, sourcePath, tree } from './git.ts';

const path = z.string().min(1).max(240);
const text = z.string().max(64 * 1024);
export const changePaths = z.array(path).min(1).max(8);
const edits = z.object({
  changes: z.array(z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('add'), path, content: text }).strict(),
    z.object({ kind: z.literal('update'), path, content: text }).strict(),
    z.object({ kind: z.literal('delete'), path }).strict(),
    z.object({ kind: z.literal('rename'), path, to: path, content: text.optional() }).strict(),
  ])).min(1).max(8),
}).strict();

export function approvedBuilderPaths(paths: string[]) {
  const validated = paths.map(sourcePath);
  if (new Set(validated.map(value => value.toLowerCase())).size !== validated.length)
    throw new InputError('Select distinct paths for the proposal');
  return validated;
}

export function parseBuilderChanges(response: string, allowed: string[]): BuilderChange[] {
  try {
    const { changes } = edits.parse(JSON.parse(response));
    const selected = new Set(allowed);
    const touched = changes.flatMap(change => change.kind === 'rename' ? [change.path, change.to] : [change.path]);
    if (touched.some(path => !selected.has(path)) || new Set(touched.map(path => path.toLowerCase())).size !== touched.length) {
      throw new Error('conflicting paths');
    }
    for (const change of changes) {
      if ('content' in change && change.content !== undefined &&
        (Buffer.byteLength(change.content) > MAX_FILE || change.content.includes('\0') || /[\uD800-\uDFFF]/u.test(change.content))) {
        throw new Error('invalid text');
      }
    }
    return changes;
  } catch {
    throw new InputError('The provider did not return valid changes for the approved paths', 422);
  }
}

export async function collectBuilderContext(repo: string, revision: string, paths: string[]) {
  const entries = await tree(repo, revision);
  const indexed = new Map(entries.map(entry => [entry.path.toLowerCase(), entry]));
  const context = [];
  let size = 0;
  for (const path of paths) {
    const entry = indexed.get(path.toLowerCase());
    if (entry?.path !== path && entry) throw new InputError('A source path has different capitalization', 409);
    if (!entry) {
      context.push({ path, content: null });
      continue;
    }
    size += entry.size;
    if (size > 48 * 1024) throw new InputError('Selected files exceed the provider context limit', 413);
    context.push({ path, content: await sourceText(repo, entry) });
  }
  return context;
}

async function sourceText(repo: string, entry: Awaited<ReturnType<typeof tree>>[number]) {
  if (!['100644', '100755'].includes(entry.mode) || entry.size > 48 * 1024)
    throw new InputError('Proposals require editable UTF-8 text files', 422);
  const value = await git(repo, 'cat-file', 'blob', entry.oid);
  if (value.includes('\0') || value.includes('\uFFFD')) throw new InputError('Proposals require editable UTF-8 text files', 422);
  return value;
}

export async function reviewBuilderChanges(repo: string, revision: string, changes: BuilderChange[]) {
  const entries = await tree(repo, revision);
  const paths = entries.map(entry => entry.path.toLowerCase());
  const additions: string[] = [];
  const files: (BuilderFileReview & { executable: boolean })[] = [];
  let count = entries.length;
  for (const change of changes) {
    const path = sourcePath(change.path);
    const entry = entries.find(entry => entry.path === path);
    let to: string | undefined;
    if (change.kind === 'rename') to = sourcePath(change.to);
    const destination = change.kind === 'add' ? path : to;
    if (destination) {
      const lower = destination.toLowerCase();
      if ([...paths, ...additions].some(occupied =>
        occupied === lower || occupied.startsWith(lower + '/') || lower.startsWith(occupied + '/'))) {
        throw new InputError('A proposal destination conflicts with an existing path', 409);
      }
      additions.push(lower);
    }
    if (change.kind !== 'add' && !entry) throw new InputError('A proposal source path no longer exists', 409);
    const before = entry ? await sourceText(repo, entry) : null;
    const after = change.kind === 'delete' ? null : 'content' in change ? change.content ?? before : before;
    if (change.kind === 'update' && before === after) throw new InputError('A proposed update does not change the file', 422);
    count += change.kind === 'add' ? 1 : change.kind === 'delete' ? -1 : 0;
    files.push({ kind: change.kind, path, to, before, after, executable: entry?.mode === '100755' });
  }
  if (count > MAX_FILES) throw new InputError('State file limit reached', 422);
  return files;
}
