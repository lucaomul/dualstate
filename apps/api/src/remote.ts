import { InputError, MAX_FILES, sourcePath } from './git.ts';

export function remoteSource(url: string, branch: string) {
  // Canonicalize bounded public provider paths before invoking Git.
  const match = /^https:\/\/(github\.com|gitlab\.com)\/([a-z0-9_./-]{3,220})$/i.exec(url);
  if (!match) throw new InputError('Enter an HTTPS GitHub or GitLab repository URL without credentials or URL parameters');
  const host = match[1].toLowerCase();
  const segments = match[2].split('/');
  const repository = segments.pop()!.replace(/\.git$/i, '');
  const validNamespace = host === 'github.com'
    ? segments.length === 1 && /^[a-z0-9][a-z0-9-]{0,38}$/i.test(segments[0])
    : segments.length > 0 && segments.length <= 12 && segments.every(segment => /^[a-z0-9][a-z0-9_.-]{0,62}$/i.test(segment));
  if (!validNamespace || !/^[a-z0-9_.-]{1,100}$/i.test(repository) || /^\.+$/.test(repository)) {
    throw new InputError('Invalid repository name or namespace');
  }
  if (!/^[\w][\w./-]{0,119}$/.test(branch)) throw new InputError('Invalid source branch');
  return { url: 'https://' + host + '/' + [...segments, repository].join('/') + '.git', branch };
}

export function validateRemoteTree(entries: { path: string; mode: string; size: number }[]) {
  if (entries.length > MAX_FILES) throw new InputError('Git import exceeds 2,000 files', 413);
  let size = 0;
  const seen = new Map<string, string>();
  for (const entry of entries) {
    if (!['100644', '100755'].includes(entry.mode) || !Number.isSafeInteger(entry.size)) {
      throw new InputError('Git imports accept regular files only. Remove symlinks and submodules.');
    }
    if ((size += entry.size) > 32 * 1024 * 1024) throw new InputError('Git tree exceeds the 32 MiB import limit', 413);
    const parts = sourcePath(entry.path).split('/');
    if (entry.path.includes('\uFFFD')) throw new InputError('Git filenames must use UTF-8');
    let prefix = '';
    for (const part of parts) {
      prefix = prefix ? prefix + '/' + part : part;
      const key = prefix.toLowerCase();
      if (seen.has(key) && seen.get(key) !== prefix) throw new InputError('Git source has case-colliding paths');
      seen.set(key, prefix);
    }
  }
}
