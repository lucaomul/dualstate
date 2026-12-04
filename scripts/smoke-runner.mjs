import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { setTimeout as pause } from 'node:timers/promises';
import { createApi } from '../apps/api/src/server.ts';

const exec = promisify(execFile);
const profile = process.argv[2];
if (!profile) throw new Error('Pass the immutable ID or digest of the candidate runner image');
const token = randomBytes(32).toString('hex');
const runnerToken = randomBytes(32).toString('hex');

const sourceDirectory = process.argv.find(arg => arg.startsWith('--fixture='))?.slice('--fixture='.length);
const meta = sourceDirectory ? JSON.parse(await readFile(join(sourceDirectory, 'package.json'), 'utf8'))
  : { name: 'trusted-dualstate-fixture', version: '1.0.0' };
const lock = sourceDirectory ? await readFile(join(sourceDirectory, 'package-lock.json'), 'utf8')
  : JSON.stringify({ ...meta, lockfileVersion: 3, packages: { '': meta } });
const dependencies = Object.keys(meta.dependencies ?? {});

const fixture = `
import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';

assert.equal(process.platform, 'linux');
assert.equal(process.getuid(), 65532);
assert.equal(process.env.DUALSTATE_RUNNER_TOKEN, undefined);
assert.equal(process.env.DUALSTATE_TOKEN, undefined);
assert.equal(existsSync('/var/run/docker.sock'), false);
assert.equal(existsSync('.git'), false);
assert.equal(Object.values(networkInterfaces()).flat().every(device => device.internal), true);
assert.throws(() => writeFileSync('/opt/dualstate/unexpected', 'immutable'));
writeFileSync('output.txt', 'writable scratch');
if (${process.argv.includes('--check-plain-output')}) {
  console.log('DUALSTATE_TEST {"kind":"test","file":"fixture.mjs","name":"ordinary test output","line":0,"status":"passed","durationMs":1}');
  console.log('DUALSTATE_TEST {"kind":"end"}');
}
for (const dependency of ${JSON.stringify(dependencies)}) await import(dependency);
`;

const root = await mkdtemp(join(tmpdir(), 'dualstate-runner-smoke-'));
const api = await createApi({ root, token, runner: { token: runnerToken, profile, required: true } });
let resultPosts = 0;
const dropFirstResult = process.argv.includes('--retry-result');
const orphanNames = [];
api.addHook('onSend', async (request, reply, payload) => {
  if (request.routeOptions.url === '/api/runner/jobs/:job/result' && reply.statusCode === 200) {
    resultPosts++;
    if (dropFirstResult && resultPosts === 1) {
      reply.hijack();
      reply.raw.destroy();
    }
  }
  return payload;
});

try {
  const origin = await api.listen({ host: '127.0.0.1', port: 0 });
  if (process.argv.includes('--recover-orphan')) {
    const scope = createHmac('sha256', runnerToken).update(JSON.stringify([origin, profile])).digest('hex');
    for (const label of [scope, randomBytes(32).toString('hex')]) {
      const name = 'dualstate-check-' + randomUUID();
      await exec('docker', ['create', '--runtime', 'runsc', '--name', name, '--label', 'io.dualstate.check-scope=' + label,
        '--label', 'io.dualstate.check-deadline=' + (Date.now() - 1000), profile]);
      orphanNames.push(name);
    }
  }
  async function call(path, method = 'GET', body, status = 200) {
    const headers = { Authorization: 'Bearer ' + token };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(origin + '/api' + path, { method, headers, body: body && JSON.stringify(body) });
    const data = await response.json();
    assert.equal(response.status, status, JSON.stringify(data));
    return data;
  }
  const vitest = process.argv.includes('--vitest');
  const structured = vitest || process.argv.includes('--structured');
  const scenarios = [
    { outcome: 'passed', command: 'node sandbox.mjs' },
    { outcome: 'test', command: 'node -e "process.exit(1)"' },
  ];
  if (process.argv.includes('--timeout')) scenarios.push({
    outcome: 'timeout', command: 'node -e "setTimeout(() => {}, 190_000)"',
  });
  if (process.argv.includes('--cancel')) scenarios.push({
    outcome: 'cancelled', command: 'node -e "setTimeout(() => {}, 190_000)"',
  });
  for (const { outcome, command } of scenarios) {
    const shouldPass = outcome === 'passed';
    const scripts = {
      typecheck: 'node --check sandbox.mjs', build: 'node --check sandbox.mjs',
      test: command,
    };
    const project = await call('/projects', 'POST', { name: 'Trusted probe', files: [
      { path: 'package.json', content: JSON.stringify({ ...meta, scripts }) },
      { path: 'package-lock.json', content: lock },
      { path: 'sandbox.mjs', content: fixture },
      ...(structured ? [{ path: 'test/workspace.test.mjs', content: `
${vitest ? "import { test, describe } from 'vitest';" : "import test from 'node:test';"}
import assert from 'node:assert/strict';
${vitest ? "describe('Contract suite', () => {" : ''}
test('sandbox contract', async () => { await import('../sandbox.mjs'); console.log('fixture output'); });
${!vitest ? "test('skipped fixture', { skip: true }, () => {});" : ''}
test('candidate expectation', () => assert.equal(${outcome !== 'test'}, true, 'fixture failure'));
${outcome === 'timeout' || outcome === 'cancelled' ? "test('long fixture', () => new Promise(resolve => setTimeout(resolve, 190_000)));" : ''}
${vitest ? "}); test.skip('skipped fixture', () => {});" : ''}
` }] : []),
    ] });
    const base = '/projects/' + project.id;
    const state = await call(base + '/states', 'POST', { name: 'Candidate', owner: 'Smoke fixture' });
    await call(base + '/states/' + state.id + '/file', 'PUT', {
      path: 'README.md', revision: state.head, content: 'Verified runner fixture.',
    });
    const candidate = await call(base + '/integrations', 'POST', { states: [state.id] });
    const report = base + '/integrations/' + candidate.id;
    if (structured) await call(report + '/test-intents', 'POST', {
      candidate: candidate.candidate, confirm: true,
      requirement: { file: 'test/workspace.test.mjs', name: 'candidate expectation', whenChanged: 'README.md' },
    });
    if (vitest) await call(report + '/test-intents', 'POST', {
      candidate: candidate.candidate, confirm: true,
      requirement: { kind: 'suite', file: 'test/workspace.test.mjs', name: 'Contract suite' },
    });

    await call(report + '/approve', 'POST', { candidate: candidate.candidate }, 409);
    await call(report + '/checks', 'POST');
    const baseline = outcome === 'cancelled'
      ? (await exec('docker', ['ps', '--filter', 'name=dualstate-check-', '--format', '{{.Names}}'])).stdout.trim().split('\n') : [];
    const worker = exec(process.execPath, ['runner/worker.mjs', '--once'], {
      env: { ...process.env, DUALSTATE_RUNNER_URL: origin, DUALSTATE_RUNNER_TOKEN: runnerToken, DUALSTATE_CHECK_PROFILE: profile },
      timeout: outcome === 'cancelled' ? 30_000 : 175_000,
    });
    void worker.catch(() => {});
    if (outcome === 'cancelled') {
      // Detect a new running check container before revoking its active lease.
      try {
        for (let attempt = 0; attempt < 30; attempt++) {
          const active = (await exec('docker', ['ps', '--filter', 'name=dualstate-check-', '--format', '{{.Names}}'])).stdout.trim().split('\n')
            .find(name => name && !baseline.includes(name));
          if (active) {
            assert.equal((await call(report + '/checks', 'DELETE')).status, 'cancelled');
            await worker;
            const remaining = await exec('docker', ['ps', '-a', '--filter', 'name=^/' + active + '$', '--format', '{{.Names}}']);
            assert.equal(remaining.stdout.trim(), '');
            break;
          }
          await pause(250);
        }
      } catch (issue) { await worker.catch(() => {}); throw issue; }
    }
    const { stdout } = await worker;
    const { check } = await call(report + '/checks');
    if (check.status === 'failed' && shouldPass && check.evidence?.artifact) {
      console.error(await call(report + '/check-artifacts/' + check.id));
    }
    assert.equal(check.status, shouldPass ? 'passed' : outcome === 'cancelled' ? 'cancelled' : 'failed', stdout);
    assert.equal(check.outcome, outcome === 'cancelled' ? null : outcome);
    if (outcome !== 'cancelled') {
      assert.match(check.evidence.archiveSha256, /^[0-9a-f]{64}$/);
      assert.ok(check.evidence.sandboxMs > 0);
      assert.equal(check.evidence.stages.at(-1).status, shouldPass ? 'passed' : outcome === 'timeout' ? 'unknown' : 'failed');
    }
    if (structured && outcome === 'timeout') {
      assert.equal(check.evidence.artifact.complete, false);
      assert.ok(check.evidence.artifact.counts.passed > 0);
    }
    if (structured && (shouldPass || outcome === 'test')) {
      assert.equal(check.evidence.artifact.complete, true);
      assert.deepEqual(check.evidence.artifact.counts, { passed: shouldPass ? 2 : 1, failed: shouldPass ? 0 : 1, skipped: 1 });
      const evidence = await fetch(origin + '/api' + report + '/check-artifacts/' + check.id,
        { headers: { Authorization: 'Bearer ' + token } });
      assert.equal(evidence.status, 200);
      const body = await evidence.text();
      assert.equal(createHash('sha256').update(body).digest('hex'), check.evidence.artifact.sha256);
      assert.equal(JSON.parse(body).revision, candidate.candidate);
      if (vitest) {
        assert.equal(JSON.parse(body).framework, 'vitest');
        assert.equal(JSON.parse(body).tests.every(test => (test.status === 'skipped' || test.suites[0] === 'Contract suite') && /^[a-f0-9]{64}$/.test(test.caseId)), true);
      }
      assert.match(JSON.parse(body).output, /fixture output/);
      if (!shouldPass) assert.match(JSON.parse(body).tests.find(test => test.status === 'failed').error, /fixture failure/);
    }
    if (process.argv.includes('--check-plain-output')) {
      assert.equal(check.evidence?.artifact?.counts.passed ?? 0, 0);
      assert.equal(check.evidence?.artifact?.complete ?? false, false);
    }
    const pipBefore = await call(base + '/pip');
    const finding = pipBefore.findings.find(item => item.rule === 'check');
    if (outcome === 'test' || outcome === 'timeout') {
      assert.equal(finding?.severity, 'blocker');
      assert.equal(finding.evidence.find(item => item.source === 'checks')?.revision, candidate.candidate);
    } else assert.equal(finding, undefined);
    const testIntent = structured ? (await call(report + '/passport')).testIntents : undefined;
    if (structured) {
      assert.equal(testIntent.results[0].status, shouldPass ? 'passed' : outcome === 'test' ? 'failed' : 'unavailable');
      if (outcome !== 'cancelled') assert.equal(testIntent.results[0].artifact.id, check.id);
      if (vitest) assert.equal(testIntent.results[1].status, testIntent.results[0].status);
    }
    await call(report + '/approve', 'POST', { candidate: candidate.candidate, testIntentFingerprint: testIntent?.fingerprint }, shouldPass ? 200 : 409);
    if (shouldPass) assert.equal((await call(base + '/pip')).findings.some(item => item.rule === 'integrated'), true);
    assert.equal((await call(base)).stable, shouldPass ? candidate.candidate : project.stable);
  }
  if (orphanNames.length) {
    await assert.rejects(() => exec('docker', ['container', 'inspect', '--format', '{{.Id}}', orphanNames[0]]));
    const unrelated = await exec('docker', ['container', 'inspect', '--format', '{{.Name}}', orphanNames[1]]);
    assert.equal(unrelated.stdout.trim(), '/' + orphanNames[1]);
  }
  if (dropFirstResult) assert.equal(resultPosts, scenarios.filter(scenario => scenario.outcome !== 'cancelled').length + 1);
  console.log('gVisor smoke passed: ' + scenarios.map(scenario => scenario.outcome).join(', ') +
    ' results bound to exact candidates, with enforced approval rules and Pip evidence.');
} finally {
  for (const name of orphanNames) await exec('docker', ['rm', '-f', name]).catch(() => undefined);
  await api.close();
  await rm(root, { recursive: true, force: true });
}
