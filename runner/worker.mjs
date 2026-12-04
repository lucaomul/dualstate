import { testOutput } from './test-output.mjs';
import { execFile, spawn } from 'node:child_process';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { setTimeout as pause } from 'node:timers/promises';

const exec = promisify(execFile);
const digestPattern = /^(?:[a-z0-9][a-z0-9._:/-]*@)?sha256:[0-9a-f]{64}$/;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_ARCHIVE = 40 * 1024 * 1024;
const MAX_RUN_MS = 150_000;
const outcomes = { 0: 'passed', 21: 'dependency_install', 22: 'typecheck', 23: 'build', 24: 'test', 25: 'unsupported_source', 124: 'timeout' };
const scopeLabel = 'io.dualstate.check-scope';
const deadlineLabel = 'io.dualstate.check-deadline';

function config() {
  const origin = new URL(process.env.DUALSTATE_RUNNER_URL ?? 'http://127.0.0.1:3001');
  const local = ['127.0.0.1', '[::1]', 'localhost'].includes(origin.hostname);
  if ((origin.protocol !== 'https:' && !(origin.protocol === 'http:' && local)) ||
      origin.pathname !== '/' || origin.search || origin.hash || origin.username || origin.password) {
    throw new Error('Use an HTTPS workspace origin or a loopback HTTP origin');
  }
  const token = process.env.DUALSTATE_RUNNER_TOKEN;
  const profile = process.env.DUALSTATE_CHECK_PROFILE;
  if (!token || token.length < 24 || !profile || profile.length > 255 || !digestPattern.test(profile)) {
    throw new Error('Configure a runner token and an immutable check image digest');
  }
  const scope = createHmac('sha256', token).update(JSON.stringify([origin.origin, profile])).digest('hex');
  return { origin, token, profile, scope };
}

async function ensureRuntime(profile) {
  const { stdout } = await exec('docker', ['info', '--format', '{{json .Runtimes}}'], { timeout: 10_000 });
  if (!Object.hasOwn(JSON.parse(stdout), 'runsc')) throw new Error('Docker must offer the gVisor runsc runtime');
  const image = await exec('docker', ['image', 'inspect', '--format', '{{json .Config.Env}}', profile], { timeout: 10_000 });
  const variables = JSON.parse(image.stdout) ?? [];
  const reporter = variables.filter(value => value.startsWith('DUALSTATE_STRUCTURED_TESTS='));
  if (reporter.length !== 1) return;
  if (reporter[0] === 'DUALSTATE_STRUCTURED_TESTS=1') return 'node';
  if (reporter[0] === 'DUALSTATE_STRUCTURED_TESTS=vitest') return 'vitest';
}

async function removeExpired(scope) {
  const { stdout } = await exec('docker', ['ps', '-a', '--filter', 'label=' + scopeLabel + '=' + scope,
    '--format', '{{.ID}}|{{.Names}}|{{.Label "' + deadlineLabel + '"}}'], { timeout: 5000, maxBuffer: 128 * 1024 });
  const now = Date.now();
  const expired = stdout.trim().split('\n').map(line => line.split('|')).filter(([id, name, deadline]) =>
    /^[a-f0-9]{12,64}$/.test(id) && name.startsWith('dualstate-check-') &&
    uuidPattern.test(name.slice('dualstate-check-'.length)) && /^\d{13}$/.test(deadline) && Number(deadline) <= now);
  for (const [id] of expired.slice(0, 16)) {
    // Docker may have auto-removed this container since listing it.
    await exec('docker', ['rm', '-f', id], { timeout: 5000 }).catch(() => undefined);
  }
}

function request({ origin, token }, path, body, lease, signal) {
  const headers = { Authorization: 'Bearer ' + token };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (lease) headers['X-DualState-Lease'] = lease;
  return fetch(new URL(path, origin), {
    method: body === undefined ? 'GET' : 'POST',
    headers, body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'error', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(5_000)]) : AbortSignal.timeout(30_000),
  });
}

async function download(response) {
  if (response.status === 413 || response.status === 400) return { outcome: 'unsupported_source' };
  const expected = response.headers.get('x-content-sha256');
  if (!response.ok || !response.body || !expected || !/^[0-9a-f]{64}$/.test(expected)) {
    return { outcome: 'runner_error' };
  }
  const chunks = [];
  let size = 0;
  const reader = response.body.getReader();
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_ARCHIVE) {
        await reader.cancel();
        return { outcome: 'unsupported_source' };
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = Buffer.concat(chunks, size);
  const checksum = createHash('sha256').update(bytes).digest('hex');
  return checksum === expected ? { bytes, checksum } : { outcome: 'runner_error' };
}

async function run({ profile, scope, reporter }, bytes, signal) {
  const name = 'dualstate-check-' + randomUUID();
  const controller = new AbortController();
  const deadline = AbortSignal.timeout(MAX_RUN_MS);
  const stop = AbortSignal.any([signal, deadline]);
  const terminate = () => controller.abort();
  if (stop.aborted) return { outcome: 'runner_error' };
  const output = testOutput();
  let diagnostics = Buffer.alloc(0);
  stop.addEventListener('abort', terminate, { once: true });
  try {
    const code = await new Promise(resolve => {
      const child = spawn('docker', [
        'run', '--rm', '--name', name, '--runtime', 'runsc', '--pull', 'never',
        '--label', scopeLabel + '=' + scope, '--label', deadlineLabel + '=' + (Date.now() + MAX_RUN_MS),
        '--network', 'none', '--ipc', 'none', '--read-only', '--init',
        '--user', '65532:65532', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
        '--pids-limit', '128', '--memory', '768m', '--memory-swap', '768m', '--cpus', '1',
        '--ulimit', 'nofile=1024:1024', '--log-driver', 'none',
        '--tmpfs', '/work:rw,nosuid,nodev,size=512m,uid=65532,gid=65532,mode=0700,exec',
        '--tmpfs', '/tmp:rw,nosuid,nodev,noexec,size=32m,mode=1777',
        '--entrypoint', '/usr/bin/timeout', '-i', profile, '--kill-after=5s', '140s', '/bin/sh', '/opt/dualstate/check.sh',
      ], { stdio: ['pipe', 'pipe', 'pipe'], signal: controller.signal });
      // Docker can close stdin on launch failure. The container/CLI exit is the result.
      child.stdin.on('error', () => {});
      child.stdout.on('data', chunk => { if (reporter) output.add(chunk); });
      child.stderr.on('data', chunk => {
        if (diagnostics.length < 4096) diagnostics = Buffer.concat([diagnostics, chunk.subarray(0, 4096 - diagnostics.length)]);
      });
      child.stdin.end(bytes);
      child.on('error', () => resolve(null));
      child.on('close', resolve);
    });
    const outcome = deadline.aborted ? 'timeout' : outcomes[code] ?? 'runner_error';
    const parsed = output.finish(outcome);
    const report = parsed && (parsed.framework === reporter || (!parsed.framework && reporter === 'node'))
      ? { ...parsed, framework: reporter } : undefined;
    const retained = outcome !== 'runner_error' && diagnostics.length ? diagnostics.toString('utf8') : '';
    return { outcome, testReport: retained ? { ...report ?? { complete: false, tests: [], output: '' }, diagnostics: retained } : report };
  } finally {
    stop.removeEventListener('abort', terminate);
    if (stop.aborted) {
      await exec('docker', ['rm', '-f', name], { timeout: 10_000 }).catch(() => undefined);
    }
  }
}

async function watchLease(config, base, lease, signal, revoked) {
  while (!signal.aborted) {
    try {
      await pause(2_000, undefined, { signal });
      const response = await request(config, base + '/lease', undefined, lease, signal);
      if (response.status === 204) continue;
    } catch { if (signal.aborted) return; }
    // A worker without an active lease must stop producing results.
    revoked.abort();
    return;
  }
}

async function submitResult(config, path, payload, lease) {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await request(config, path, payload, lease, AbortSignal.timeout(10_000));
      if (attempt === 2 || (response.status < 500 && response.status !== 429)) return response;
      await response.body?.cancel();
    } catch (issue) {
      if (attempt === 2) throw issue;
    }
    await pause(250 * 2 ** attempt);
  }
}

async function work(config, signal) {
  const response = await request(config, '/api/runner/claim', { profile: config.profile });
  if (!response.ok) throw new Error('Runner claim rejected (' + response.status + ')');
  const { job } = await response.json();
  if (!job) return false;
  if (!uuidPattern.test(job.id) || !uuidPattern.test(job.lease) ||
      !/^[0-9a-f]{40}$/.test(job.revision) || job.profile !== config.profile) {
    throw new Error('The workspace returned an invalid runner claim');
  }
  const base = '/api/runner/jobs/' + job.id;
  let outcome = 'runner_error';
  let checksum = null;
  let sandboxMs = null, testReport;
  try {
    const archive = await download(await request(config, base + '/archive', undefined, job.lease));
    if (archive.bytes) {
      checksum = archive.checksum;
      const revoked = new AbortController();
      const monitored = new AbortController();
      const watcher = watchLease(config, base, job.lease, AbortSignal.any([signal, monitored.signal]), revoked);
      const start = performance.now();
      try {
        ({ outcome, testReport } = await run(config, archive.bytes, AbortSignal.any([signal, revoked.signal])));
      } finally {
        sandboxMs = Math.round(performance.now() - start);
        monitored.abort();
        await watcher;
      }
    } else { outcome = archive.outcome; }
  } catch {
    // Infrastructure failures never become a passing check.
  }
  const result = await submitResult(config, base + '/result', { revision: job.revision, checksum, outcome, sandboxMs, testReport }, job.lease);
  if (result.status === 409) {
    console.log(job.id + ' lease closed before result submission');
    return true;
  }
  if (!result.ok) throw new Error('Runner result rejected (' + result.status + ')');
  console.log(job.id + ' ' + outcome);
  return true;
}

async function main() {
  const settings = config();
  const once = process.argv.includes('--once');
  settings.reporter = await ensureRuntime(settings.profile);
  const shutdown = new AbortController();
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => shutdown.abort());
  console.log('Candidate runner ready (gVisor)');
  let delay = 2_000;
  let nextCleanup = 0;
  do {
    try {
      if (Date.now() >= nextCleanup) {
        await removeExpired(settings.scope);
        nextCleanup = Date.now() + 30_000;
      }
      if (await work(settings, shutdown.signal)) delay = 2_000;
    } catch (issue) {
      if (once) throw issue;
      console.error(issue instanceof Error ? issue.message : 'Runner request failed');
      delay = Math.min(delay * 2, 30_000);
    }
    if (!once && !shutdown.signal.aborted) await pause(delay, undefined, { signal: shutdown.signal }).catch(() => {});
  } while (!once && !shutdown.signal.aborted);
}

main().catch(issue => { console.error(issue instanceof Error ? issue.message : 'Candidate runner failed'); process.exitCode = 1; });
