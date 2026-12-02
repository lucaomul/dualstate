import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { isAbsolute, posix } from 'node:path';
import type { Change } from '../../../packages/shared/src/index.ts';

export const MAX_FILE = 256 * 1024;
export const MAX_FILES = 2_000;
const execute = promisify(execFile);

export class InputError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

export function sourcePath(path: string) {
  if (!path || path.length > 240 || isAbsolute(path) || path.includes('\\') ||
      path.split('/').some(part => !part || part === '.' || part === '..' || /^\.git$/i.test(part) ||
        /[<>:"|?*\p{Cc}]/u.test(part) || /[. ]$/.test(part)) || posix.normalize(path) !== path) {
    throw new InputError('Invalid source path');
  }
  return path;
}

export async function git(cwd: string, ...args: string[]) {
  // Use an allowlisted environment so Git cannot inherit repository or execution overrides.
  const { PATH, SYSTEMROOT, TMPDIR } = process.env;
  const { stdout } = await execute('git', [
    '-c', 'core.hooksPath=/dev/null', '-c', 'core.attributesFile=/dev/null',
    '-c', 'protocol.file.allow=never', '-c', 'commit.gpgsign=false',
    '-c', 'user.name=DualState', '-c', 'user.email=dualstate@localhost',
    '-c', 'core.autocrlf=false', ...args,
  ], {
    cwd, timeout: 20_000, maxBuffer: 8 * 1024 * 1024,
    env: { PATH, SYSTEMROOT, TMPDIR, LANG: 'C.UTF-8', GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: '/dev/null', GIT_ATTR_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0',
      GIT_LITERAL_PATHSPECS: '1', GIT_EDITOR: 'true' },
  });
  return stdout;
}

export async function tree(repo: string, rev: string) {
  const output = await git(repo, 'ls-tree', '-rlz', rev);
  return output.split('\0').filter(Boolean).map(row => {
    const tab = row.indexOf('\t');
    const [mode, , oid, size] = row.slice(0, tab).trim().split(/\s+/);
    return { path: row.slice(tab + 1), mode, oid, size: Number(size) };
  });
}

export async function delta(repo: string, from: string, to: string): Promise<Change[]> {
  const entries = (await git(repo, 'diff', '--name-status', '--no-renames', '-z', from, to)).split('\0');
  const changes: Change[] = [];
  for (let index = 0; index + 1 < entries.length; index += 2) {
    changes.push({ status: entries[index], path: entries[index + 1] });
  }
  return changes;
}
