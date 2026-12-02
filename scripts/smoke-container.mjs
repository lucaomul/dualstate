import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { setTimeout as pause } from 'node:timers/promises';

const exec = promisify(execFile);
const application = process.argv[2] ?? 'dualstate:local';
const profile = process.argv[3];
if (!profile) throw new Error('Usage: node scripts/smoke-container.mjs <built-app-image> <immutable-runner-image-id>');
const token = randomBytes(32).toString('hex');
const runnerToken = randomBytes(32).toString('hex');
const name = 'dualstate-release-' + randomUUID();
const volume = name + '-data';
const temporary = await mkdtemp(join(tmpdir(), 'dualstate-release-'));
const env = { ...process.env, DUALSTATE_TOKEN: token, DUALSTATE_RUNNER_TOKEN: runnerToken,
  DUALSTATE_CHECK_PROFILE: profile, DUALSTATE_REQUIRE_CHECKS: '1' };

const docker = (...args) => exec('docker', args, { env, timeout: 30_000 });
async function start(instance, data, mount) {
  await docker('run', '-d', '--name', instance, '-p', '127.0.0.1::3001',
    '-e', 'DUALSTATE_TOKEN', '-e', 'DUALSTATE_RUNNER_TOKEN', '-e', 'DUALSTATE_CHECK_PROFILE',
    '-e', 'DUALSTATE_REQUIRE_CHECKS', '-e', 'DUALSTATE_DATA=' + data, '--mount', mount, application);
  const { stdout } = await docker('port', instance, '3001/tcp');
  const port = stdout.trim().split(':').at(-1);
  assert.match(port ?? '', /^\d+$/);
  const origin = 'http://127.0.0.1:' + port;
  for (let attempt = 0; attempt < 30; attempt++) {
    try { if ((await fetch(origin + '/api/health')).ok) return origin; } catch { /* wait for startup */ }
    await pause(250);
  }
  throw new Error('Packaged API did not become ready');
}

function client(origin, authorization = token) {
  return async (path, method = 'GET', body, status = 200) => {
    const headers = { Authorization: 'Bearer ' + authorization };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(origin + '/api' + path, { method, headers, body: body && JSON.stringify(body) });
    assert.equal(response.status, status, path);
    return response.json();
  };
}

try {
  await docker('volume', 'create', volume);
  const rootMount = 'type=volume,source=' + volume + ',target=/data';
  const restoreMount = 'type=bind,source=' + temporary + ',target=/backups';
  const origin = await start(name, '/data', rootMount);
  const api = client(origin);
  assert.match(await (await fetch(origin)).text(), /DualState/);
  assert.equal((await fetch(origin + '/api/operations')).status, 401);
  const manifest = { name: 'trusted-release-fixture', version: '1.0.0' };
  const project = await api('/projects', 'POST', { name: 'Packaged release fixture', files: [
    { path: 'package.json', content: JSON.stringify({ ...manifest, scripts: {
      typecheck: 'node --check example.mjs', build: 'node --check example.mjs', test: 'node example.mjs',
    } }) },
    { path: 'package-lock.json', content: JSON.stringify({ ...manifest, lockfileVersion: 3, packages: { '': manifest } }) },
    { path: 'example.mjs', content: 'export const original = 1;\n' },
  ] });
  const base = '/projects/' + project.id;
  const { member, token: reviewer } = await api(base + '/members', 'POST', { name: 'Release reviewer', role: 'maintainer' });
  const state = await api(base + '/states', 'POST', { name: 'Feature', owner: 'Maintainer' });
  const file = base + '/states/' + state.id + '/file';
  await api(file, 'PUT', { path: 'example.mjs', revision: state.head, content: 'export const original = 2;\n' });
  const current = await api(file + '?path=example.mjs');
  const stateChecks = base + '/states/' + state.id + '/checks';
  await api(stateChecks, 'POST', { revision: current.revision });
  await exec(process.execPath, ['runner/worker.mjs', '--once'], {
    env: { ...env, DUALSTATE_RUNNER_URL: origin }, timeout: 175_000,
  });
  const stateCheck = await api(stateChecks);
  assert.equal(stateCheck.check.revision, current.revision);
  assert.equal(stateCheck.check.status, 'passed');
  const report = await api(base + '/integrations', 'POST', { states: [state.id] });
  const approvedBy = client(origin, reviewer);
  const reportPath = base + '/integrations/' + report.id;
  await approvedBy(reportPath + '/approve', 'POST', { candidate: report.candidate }, 409);
  await api(reportPath + '/checks', 'POST');
  await exec(process.execPath, ['runner/worker.mjs', '--once'], {
    env: { ...env, DUALSTATE_RUNNER_URL: origin }, timeout: 175_000,
  });
  assert.equal((await api(reportPath + '/checks')).check.status, 'passed');
  const result = await approvedBy(reportPath + '/approve', 'POST', { candidate: report.candidate });
  assert.equal(result.approval.actor.id, member.id);
  await docker('stop', name);

  const backup = (...args) => docker('run', '--rm', '--mount', rootMount, '--mount', restoreMount,
    '--entrypoint', 'node', application, '/app/api/backup-cli.js', ...args);
  await backup('create', '/data', '/backups/snapshot');
  await backup('verify', '/backups/snapshot');
  await backup('restore', '/backups/snapshot', '/backups/restored');

  const restoredOrigin = await start(name + '-restored', '/backups/restored', restoreMount);
  const restored = client(restoredOrigin, reviewer);
  assert.equal((await restored(base)).stable, report.candidate);
  assert.equal((await restored(base + '/approvals'))[0].approval.actor.id, member.id);
  assert.equal((await restored(reportPath + '/checks')).check.status, 'passed');
  const source = await restored(file + '?path=example.mjs');
  await restored(file, 'PUT', { path: 'example.mjs', revision: source.revision, content: 'export const original = 3;\n' });
  console.log('Packaged release passed: isolated state checks and approval, named reviewer, offline backup, relocated restore and editable worktree.');
} finally {
  await docker('rm', '-f', name + '-restored', name).catch(() => undefined);
  await docker('volume', 'rm', volume).catch(() => undefined);
  await rm(temporary, { recursive: true, force: true });
}
