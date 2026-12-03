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

const networkConfig = [
  '-c', 'protocol.allow=never', '-c', 'protocol.https.allow=always',
  '-c', 'http.followRedirects=false', '-c', 'http.sslVerify=true',
  '-c', 'http.lowSpeedLimit=1024', '-c', 'http.lowSpeedTime=10',
  '-c', 'gc.auto=0',
];

function networkEnvironment(url: string, credential?: string) {
  if (credential && !/^https:\/\/github\.com\/[a-z0-9][a-z0-9-]*\/[a-z0-9_.-]+\.git$/i.test(url)) {
    throw new InputError('GitHub credentials require the canonical GitHub repository URL');
  }
  const authorization = credential && Buffer.from('x-access-token:' + credential).toString('base64');
  const authConfig = authorization ? {
    GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'http.https://github.com/.extraHeader',
    GIT_CONFIG_VALUE_0: 'Authorization: Basic ' + authorization,
  } : {};
  const { HTTPS_PROXY, https_proxy, NO_PROXY, no_proxy, CODEX_PROXY_CERT } = process.env;
  return { ...gitEnvironment(), ...authConfig, HTTPS_PROXY, https_proxy, NO_PROXY, no_proxy,
    GIT_SSL_CAINFO: CODEX_PROXY_CERT, GIT_ALLOW_PROTOCOL: 'https' };
}

async function networkGit(cwd: string, url: string, credential: string | undefined, ...args: string[]) {
  await execute('prlimit', ['--fsize=67108864', '--cpu=25', '--', 'git', ...gitConfig, ...networkConfig, ...args], {
    cwd, timeout: 35_000, maxBuffer: 64 * 1024, env: networkEnvironment(url, credential),
  });
}

export async function fetchRemote(cwd: string, url: string, branch: string, credential?: string, depth: 1 | 32 = 1) {
  await networkGit(cwd, url, credential,
    '-c', 'fetch.fsckObjects=true', '-c', 'fetch.unpackLimit=1',
    'fetch', '--depth=' + depth, '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head',
    url, 'refs/heads/' + branch + ':refs/heads/main');
}

export function reviewPushArguments(url: string, revision: string, branch: string) {
  if (!/^[a-f0-9]{40}$/.test(revision) || !/^dualstate\/review-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(branch)) {
    throw new InputError('Invalid GitHub review branch or candidate revision');
  }
  const ref = 'refs/heads/' + branch;
  // An empty lease is create-only. It rejects every existing different branch tip.
  return ['push', '--no-verify', '--no-follow-tags', '--recurse-submodules=no',
    '--force-with-lease=' + ref + ':', url, revision + ':' + ref];
}

export async function pushReview(cwd: string, url: string, revision: string, branch: string, credential: string) {
  try { await networkGit(cwd, url, credential, ...reviewPushArguments(url, revision, branch)); }
  catch { throw new InputError('GitHub rejected the review branch push. Check repository permissions, branch rules, and connectivity.', 422); }
}

export async function tree(repo: string, rev: string, paths: string[] = []) {
  const output = await git(repo, 'ls-tree', '-rlz', rev, '--', ...paths);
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
