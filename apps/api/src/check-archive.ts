import { buffer } from 'node:stream/consumers';
import { pack } from 'tar-stream';
import { readBlobs, tree } from './git.ts';
import { validateRemoteTree } from './remote.ts';

export const MAX_CHECK_ARCHIVE = 40 * 1024 * 1024;

export async function checkArchive(repo: string, revision: string) {
  const entries = await tree(repo, revision);
  // Apply the same path, mode, size and case-collision rules as remote import.
  validateRemoteTree(entries);
  const blobs = entries.length ? await readBlobs(repo, [...new Set(entries.map(entry => entry.oid))], 32 * 1024 * 1024)
    : new Map<string, Buffer>();
  const tar = pack();
  const result = buffer(tar);
  for (const { path, mode, oid } of entries) {
    tar.entry({ name: path, mode: mode === '100755' ? 0o755 : 0o644, mtime: new Date(0) }, blobs.get(oid)!);
  }
  tar.finalize();
  return result;
}
