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

const gitConfig = [
  '-c', 'core.hooksPath=/dev/null', '-c', 'core.attributesFile=/dev/null',
  '-c', 'protocol.file.allow=never', '-c', 'commit.gpgsign=false',
  '-c', 'user.name=DualState', '-c', 'user.email=dualstate@localhost',
  '-c', 'core.autocrlf=false',
];

function gitEnvironment() {
  const { PATH, SYSTEMROOT, TMPDIR } = process.env;
  return { PATH, SYSTEMROOT, TMPDIR, LANG: 'C.UTF-8', GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null', GIT_ATTR_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0',
    GIT_LITERAL_PATHSPECS: '1', GIT_EDITOR: 'true' };
}

export async function git(cwd: string, ...args: string[]) {
  const { stdout } = await execute('git', [...gitConfig, ...args], {
    cwd, timeout: 20_000, maxBuffer: 8 * 1024 * 1024, env: gitEnvironment(),
  });
  return stdout;
}

export async function fetchRemote(cwd: string, url: string, branch: string) {
  const { HTTPS_PROXY, https_proxy, NO_PROXY, no_proxy, CODEX_PROXY_CERT } = process.env;
  await execute('prlimit', ['--fsize=67108864', '--cpu=25', '--', 'git', ...gitConfig,
    '-c', 'protocol.allow=never', '-c', 'protocol.https.allow=always',
    '-c', 'http.followRedirects=false', '-c', 'http.sslVerify=true',
    '-c', 'http.lowSpeedLimit=1024', '-c', 'http.lowSpeedTime=10',
    '-c', 'fetch.fsckObjects=true', '-c', 'fetch.unpackLimit=1', '-c', 'gc.auto=0',
    'fetch', '--depth=1', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head',
    url, 'refs/heads/' + branch + ':refs/heads/main',
  ], {
    cwd, timeout: 35_000, maxBuffer: 64 * 1024,
    env: { ...gitEnvironment(), HTTPS_PROXY, https_proxy, NO_PROXY, no_proxy,
      GIT_SSL_CAINFO: CODEX_PROXY_CERT, GIT_ALLOW_PROTOCOL: 'https' },
  });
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

export async function readBlobs(cwd: string, ids: string[], maxBytes: number, signal?: AbortSignal) {
  const pending = execute('git', [...gitConfig, 'cat-file', '--batch'], {
    cwd, timeout: 20_000, maxBuffer: maxBytes + ids.length * 100, env: gitEnvironment(), encoding: 'buffer', signal,
  });
  pending.child.stdin?.on('error', () => { /* The command result reports a failed reader. */ });
  pending.child.stdin?.end(ids.join('\n') + '\n');
  const { stdout } = await pending;
  let offset = 0;
  const blobs = new Map<string, Buffer>();
  for (const id of ids) {
    const newline = stdout.indexOf(10, offset);
    const [oid, type, rawSize] = stdout.toString('ascii', offset, newline).split(' ');
    const size = Number(rawSize);
    const end = newline + 1 + size;
    if (newline < offset || oid !== id || type !== 'blob' || !Number.isSafeInteger(size) ||
        size < 0 || end >= stdout.length || stdout[end] !== 10) throw new Error('Invalid Git blob batch');
    blobs.set(id, stdout.subarray(newline + 1, end));
    offset = end + 1;
  }
  return blobs;
}
