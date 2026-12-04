import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { buffer } from 'node:stream/consumers';
import { extract } from 'tar-stream';
import { expect, it } from 'vitest';
import { CandidateChecks } from './checks.ts';
import { createApi } from './server.ts';
import type { PipSnapshot } from '../../../packages/shared/src/pip.ts';
import type { CandidateCheck, Integration, IntegrationPassport, Project, State } from '../../../packages/shared/src/index.ts';

const profile = 'sha256:' + 'a'.repeat(64);
const workspaceHeaders = { authorization: 'Bearer fixture-workspace-token-only' };
const runnerToken = 'fixture-isolated-runner-token-only';
const runnerHeaders = { authorization: 'Bearer ' + runnerToken };

it('binds required check approval to the runner, lease, snapshot, revision and profile', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dualstate-checks-'));
  let api = await createApi({ root, token: 'fixture-workspace-token-only', runner: { token: runnerToken, profile, required: true } });
  const inject = (method: 'GET' | 'POST' | 'PUT', url: string, payload?: object, headers = workspaceHeaders) =>
    api.inject({ method, url: '/api' + url, payload, headers });
  const ok = async <T>(method: 'GET' | 'POST' | 'PUT', url: string, payload?: object, headers = workspaceHeaders): Promise<T> => {
    const response = await inject(method, url, payload, headers);
    expect(response.statusCode, response.body).toBe(200);
    return response.json();
  };
  try {
    const project = await ok<Project>('POST', '/projects', { name: 'Runner fixtures', files: [
      { path: '.gitattributes', content: 'required.txt export-ignore\nliteral.txt export-subst\n' },
      { path: 'required.txt', content: 'must be present' },
      { path: 'literal.txt', content: '$Format:%H$' },
      { path: 'src/math.ts', content: 'export const total = 1;\n' },
    ] });
    const base = '/projects/' + project.id;
    const state = await ok<State>('POST', base + '/states', { name: 'Next', owner: 'Maintainer' });
    await ok('PUT', base + '/states/' + state.id + '/file', {
      path: 'src/math.ts', revision: state.head, content: 'export const total = 2;\n',
    });
    const report = await ok<Integration>('POST', base + '/integrations', { states: [state.id] });
    const endpoint = base + '/integrations/' + report.id;
    const approve = (testIntentFingerprint?: string) => inject('POST', endpoint + '/approve', { candidate: report.candidate, testIntentFingerprint });
    const passport = () => ok<IntegrationPassport>('GET', endpoint + '/passport');
    const queue = () => ok<{ items: { id: string; validation?: string }[] }>('GET', base + '/review-queue');
    expect((await passport())).toMatchObject({ freshness: 'current', createdAt: expect.any(String),
      checks: { availability: 'not_requested', required: true, check: null },
      merge: { status: 'candidate', revision: report.candidate }, changedFiles: ['src/math.ts'],
      approval: { approved: false, decision: null, checkEvidence: null } });
    expect((await approve()).statusCode).toBe(409);
    const requirement = { file: 'tests/math.test.mjs', name: 'adds', whenChanged: 'src/math.ts' };
    const reader = await ok<{ token: string }>('POST', base + '/members', { name: 'Reader', role: 'reader' });
    const data = { candidate: report.candidate, requirement, confirm: true };
    expect((await inject('POST', endpoint + '/test-intents', data, { authorization: 'Bearer ' + reader.token })).statusCode).toBe(403);
    expect((await inject('POST', endpoint + '/test-intents', { ...data, candidate: state.head })).statusCode).toBe(409);
    await ok('POST', endpoint + '/test-intents', data);
    expect((await inject('POST', endpoint + '/test-intents', data)).statusCode).toBe(409);
    const pendingIntent = (await passport()).testIntents;
    expect(pendingIntent?.results).toMatchObject([{ status: 'unavailable' }]);

    expect((await inject('POST', '/runner/claim', { profile })).statusCode).toBe(401);
    expect((await inject('GET', '/projects', undefined, runnerHeaders)).statusCode).toBe(403);
    expect((await inject('POST', endpoint + '/checks', undefined, runnerHeaders)).statusCode).toBe(403);
    expect((await queue()).items).toMatchObject([{id:report.id,validation:'not_requested'}]);
    const queued = await ok<CandidateCheck>('POST', endpoint + '/checks');
    expect((await ok<CandidateCheck>('POST', endpoint + '/checks')).id).toBe(queued.id);
    expect((await inject('POST', '/runner/claim', { profile: 'sha256:' + 'b'.repeat(64) }, runnerHeaders)).statusCode).toBe(409);

    const claimed = await ok<{ job: { id: string; lease: string } }>('POST', '/runner/claim', { profile }, runnerHeaders);
    expect(claimed.job.id).toBe(queued.id);
    expect((await queue()).items).toMatchObject([{id:report.id,validation:'running'}]);
    const workerEndpoint = '/runner/jobs/' + queued.id;
    const leased = { ...runnerHeaders, 'x-dualstate-lease': claimed.job.lease };
    expect((await inject('GET', workerEndpoint + '/archive', undefined, runnerHeaders)).statusCode).toBe(400);
    expect((await inject('POST', workerEndpoint + '/result', { outcome: 'passed', revision: report.candidate,
      checksum: '0'.repeat(64) }, leased)).statusCode).toBe(409);
    const archive = await inject('GET', workerEndpoint + '/archive', undefined, leased);
    expect(archive.statusCode, archive.body).toBe(200);
    const entries = new Map<string, string>();
    const unpack = extract();
    unpack.on('entry', async (header, stream, next) => {
      entries.set(header.name, (await buffer(stream)).toString());
      next();
    });
    await new Promise<void>((resolve, reject) => {
      unpack.on('finish', resolve).on('error', reject).end(archive.rawPayload);
    });
    expect(entries.get('required.txt')).toBe('must be present');
    expect(entries.get('literal.txt')).toBe('$Format:%H$');
    expect(entries.get('src/math.ts')).toBe('export const total = 2;\n');
    expect([...entries.keys()].some(path => path.startsWith('.git/'))).toBe(false);
    const sha = createHash('sha256').update(archive.rawPayload).digest('hex');
    expect(archive.headers['x-content-sha256']).toBe(sha);
    expect((await inject('POST', workerEndpoint + '/result', { outcome: 'passed', revision: state.head, checksum: sha }, leased)).statusCode).toBe(409);
    const failedResult = { outcome: 'test', revision: report.candidate, checksum: sha, sandboxMs: 137, testReport: { complete: true, output: 'Bearer fixture-secret', tests: [
      { file: 'tests/math.test.mjs', name: 'adds', line: 2, status: 'failed', durationMs: 3, error: 'expected 4' },
    ] } };
    expect((await inject('POST', workerEndpoint + '/result', { ...failedResult, sandboxMs: -1 }, leased)).statusCode).toBe(400);
    expect(await ok('POST', workerEndpoint + '/result', failedResult, leased)).toEqual({ accepted: true });
    const artifactPath = endpoint + '/check-artifacts/' + queued.id;
    const artifact = await inject('GET', artifactPath);
    expect(artifact.statusCode, artifact.body).toBe(200);
    expect(artifact.headers['cache-control']).toBe('no-store');
    expect(artifact.headers['x-content-sha256']).toBe(createHash('sha256').update(artifact.rawPayload).digest('hex'));
    expect(artifact.json()).toMatchObject({revision: report.candidate, attempt: 1, profile,
      output: 'Bearer [redacted]', tests: [{name:'adds',status:'failed',error:'expected 4'}]});
    expect((await inject('GET', artifactPath, undefined, runnerHeaders)).statusCode).toBe(403);
    const failedIntent = (await passport()).testIntents!;
    expect(failedIntent.results).toMatchObject([{ status: 'failed', artifact: { id: queued.id } }]);
    expect((await approve(failedIntent.fingerprint)).statusCode).toBe(409);
    expect((await queue()).items).toMatchObject([{ id: report.id, blockingTestIntents: 1 }]);
    const intentFinding = (await ok<PipSnapshot>('GET', base + '/pip')).findings.find(item => item.rule === 'intent');
    expect(intentFinding).toMatchObject({ severity: 'blocker', evidence: [{ revision: report.candidate, paths: ['tests/math.test.mjs'] }] });


    expect(await ok('POST', workerEndpoint + '/result', failedResult, leased)).toEqual({ accepted: true });
    expect((await inject('POST', workerEndpoint + '/result', { ...failedResult, sandboxMs: 138 }, leased)).statusCode).toBe(409);
    expect((await approve()).statusCode).toBe(409);
    expect((await passport()).checks).toMatchObject({ availability: 'recorded',
      check: { revision: report.candidate, status: 'failed', outcome: 'test', evidence: {
        archiveSha256: sha, sandboxMs: 137, stages: [
          { id: 'dependency_install', status: 'passed' }, { id: 'typecheck', status: 'passed' },
          { id: 'build', status: 'passed' }, { id: 'test', status: 'failed' },
        ],
      } } });
    expect((await queue()).items).toMatchObject([{id:report.id,validation:'failed'}]);
    const failed = (await ok<PipSnapshot>('GET', base + '/pip')).findings.find(item => item.rule === 'check');
    expect(failed).toMatchObject({ severity: 'blocker', action: { kind: 'report', report: report.id },
      evidence: [expect.anything(), expect.objectContaining({ source: 'checks', revision: report.candidate })] });
    expect((await inject('PUT', base + '/pip/findings/' + failed!.id, { disposition: 'dismissed' })).statusCode).toBe(409);


    const retry = await ok<CandidateCheck>('POST', endpoint + '/checks');
    expect(retry.id).not.toBe(queued.id);
    expect(retry.evidence).toBeUndefined();
    const again = await ok<{ job: { id: string; lease: string } }>('POST', '/runner/claim', { profile }, runnerHeaders);
    const retryEndpoint = '/runner/jobs/' + retry.id;
    const retryHeaders = { ...runnerHeaders, 'x-dualstate-lease': again.job.lease };
    const againArchive = await inject('GET', retryEndpoint + '/archive', undefined, retryHeaders);
    expect(againArchive.headers['x-content-sha256']).toBe(sha);
    await ok('POST', retryEndpoint + '/result', { outcome: 'passed', revision: report.candidate, checksum: sha,
      testReport: { complete: true, output: '', tests: [{ file: requirement.file, name: requirement.name, line: 2, status: 'passed', durationMs: 8 }] },
    }, retryHeaders);
    expect((await inject('POST', retryEndpoint + '/result', { outcome: 'test', revision: report.candidate, checksum: sha }, retryHeaders)).statusCode).toBe(409);
    expect((await queue()).items).toMatchObject([{id:report.id,validation:'passed'}]);
    const passedIntent = (await passport()).testIntents!;
    expect(passedIntent.results).toMatchObject([{ status: 'passed', artifact: { id: retry.id } }]);
    expect((await approve(failedIntent.fingerprint)).statusCode).toBe(409);
    expect((await approve(passedIntent.fingerprint)).statusCode).toBe(200);
    expect((await queue()).items).toEqual([]);
    expect((await ok<Project>('GET', base)).stable).toBe(report.candidate);
    expect((await passport())).toMatchObject({ freshness: 'integrated',
      approval: { approved: true, decision: { revision: report.candidate }, checkEvidence: {
        required: true, run: { id: retry.id, profile, status: 'passed', revision: report.candidate,
          evidence: { archiveSha256: sha, sandboxMs: null, stages: [{ id: 'dependency_install', status: 'passed' },
            { id: 'typecheck', status: 'passed' }, { id: 'build', status: 'passed' }, { id: 'test', status: 'passed' }] } },
      } } });
    const exported = await inject('GET', endpoint + '/passport?download=1');
    expect(exported.headers['content-disposition']).toBe('attachment; filename="dualstate-passport-' + report.id + '.json"');
    expect(exported.headers['cache-control']).toBe('no-store');
    expect(exported.body).not.toContain(runnerToken);
    expect(exported.body).not.toContain(again.job.lease);
    const stranger = await ok<Project>('POST', '/projects', { name: 'Other project' });
    const member = await ok<{ token: string }>('POST', '/projects/' + stranger.id + '/members', { name: 'Other reader', role: 'reader' });
    expect((await inject('GET', endpoint + '/passport', undefined, { authorization: 'Bearer ' + member.token })).statusCode).toBe(404);
    expect((await inject('GET', artifactPath, undefined, { authorization: 'Bearer ' + member.token })).statusCode).toBe(404);
    expect((await inject('GET', artifactPath)).statusCode).toBe(200);
    expect((await inject('GET', '/projects/' + stranger.id + '/integrations/' + report.id + '/passport')).statusCode).toBe(404);
    const transient = new DatabaseSync(join(root, 'checks.sqlite'));
    transient.prepare('UPDATE check_artifacts SET expires=0 WHERE project=?').run(project.id);
    transient.close();
    await api.close();
    api = await createApi({ root, token: 'fixture-workspace-token-only', runner: { token: runnerToken, profile, required: true } });
    const protectedPath = endpoint + '/check-artifacts/' + retry.id;
    expect((await inject('GET', protectedPath)).json()).toMatchObject({check:retry.id,revision:report.candidate});
    expect((await inject('GET', protectedPath, undefined, {authorization:'Bearer '+member.token})).statusCode).toBe(404);
    expect((await inject('GET', artifactPath)).statusCode).toBe(404);
    const archiveDb = new DatabaseSync(join(root,'workspace.sqlite'));
    archiveDb.prepare("UPDATE approved_check_artifacts SET data='{}' WHERE project=?").run(project.id);
    archiveDb.close();
    expect((await inject('GET', protectedPath)).statusCode).toBe(409);
    // A second persisted report can reference the same candidate SHA, for example when previews are built in one Git timestamp tick.
    const duplicate = { ...report, id: randomUUID() };
    const storage = new DatabaseSync(join(root, 'workspace.sqlite'));
    try {
      storage.prepare('INSERT INTO integrations VALUES (?,?,?)').run(duplicate.id, project.id, JSON.stringify(duplicate));
    } finally { storage.close(); }
    const duplicateApproval = await inject('POST', base + '/integrations/' + duplicate.id + '/approve', { candidate: report.candidate });
    expect(duplicateApproval.statusCode).toBe(409);
    expect((await ok<Integration>('GET', base + '/integrations/' + duplicate.id)).approved).toBe(false);
    const completed = (await ok<PipSnapshot>('GET', base + '/pip')).findings;
    expect(completed.some(item => item.rule === 'check')).toBe(false);
    expect(completed.some(item => item.rule === 'integrated')).toBe(true);
  } finally {
    await api.close();
    await rm(root, { force: true, recursive: true });
  }
}, 30_000);

it('recovers abandoned leases at most once and rejects the previous holder', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dualstate-leases-'));
  let now = 0;
  let queue = new CandidateChecks(join(root, 'checks.sqlite'), { profile, now: () => now });
  try {
    const expected = queue.enqueue('p', 'report', 'candidate');
    const first = queue.claim(profile)!;
    queue.close();
    now += 5 * 60_000 + 1;
    queue = new CandidateChecks(join(root, 'checks.sqlite'), { profile, now: () => now });
    const second = queue.claim(profile)!;
    expect(second.id).toBe(expected.id);
    expect(second.lease).not.toBe(first.lease);
    expect(() => queue.leased(first.id, first.lease)).toThrow('lease');
    now += 5 * 60_000 + 1;
    expect(queue.claim(profile)).toBeNull();
    expect(queue.status('p', 'report').check).toMatchObject({ status: 'error', outcome: 'runner_error' });
  } finally {
    queue.close();
    await rm(root, { force: true, recursive: true });
  }
});

it('retains partial interrupted test evidence until the artifact expires', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dualstate-check-artifacts-'));
  let now = 0;
  const checks = new CandidateChecks(join(root, 'checks.sqlite'), { profile, now: () => now, artifactRetentionDays: 1 });
  try {
    checks.enqueue('project', 'report', 'revision');
    const job = checks.claim(profile)!;
    const checksum = '1'.repeat(64);
    checks.recordArchive(job.id, job.lease, checksum);
    const report = { complete: true, tests: [{ file: 'smoke.test.mjs', name: 'first', line: 1,
      status: 'passed' as const, durationMs: 1 }], output: 'first finished' };
    checks.finish(job.id, job.lease, job.revision, checksum, 'timeout', 100, report);
    expect(JSON.parse(checks.artifact('project', 'report', job.id).data)).toMatchObject({
      complete: false, revision: job.revision, tests: [{ name: 'first', status: 'passed' }],
    });
    expect(() => checks.artifact('project', 'other-report', job.id)).toThrow('unavailable');
    const db = new DatabaseSync(join(root, 'checks.sqlite'));
    try {
      db.prepare("UPDATE check_artifacts SET data='{}' WHERE id=?").run(job.id);
      expect(() => checks.artifact('project', 'report', job.id)).toThrow('integrity');
    } finally { db.close(); }
    now += 86_400_000;
    expect(() => checks.artifact('project', 'report', job.id)).toThrow('expired');
  } finally {
    checks.close();
    await rm(root, { force: true, recursive: true });
  }
});

it('coordinates two runner connections and persists heartbeat across a controller restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dualstate-check-coordination-'));
  const storage = join(root, 'checks.sqlite');
  let now = 0;
  const first = new CandidateChecks(storage, { profile, now: () => now });
  const second = new CandidateChecks(storage, { profile, now: () => now });
  try {
    first.enqueue('project', 'one', 'revision');
    const original = first.claim(profile)!;
    expect(second.lastSeen()).toBe(new Date(now).toISOString());
    expect(second.claim(profile)).toBeNull();
    now += 5 * 60_000 + 1;
    const recovered = second.claim(profile)!;
    expect(recovered.id).toBe(original.id);
    expect(() => first.recordArchive(original.id, original.lease, 'a'.repeat(64))).toThrow('lease');
    second.recordArchive(recovered.id, recovered.lease, 'b'.repeat(64));
    expect(first.leased(recovered.id, recovered.lease).checksum).toBe('b'.repeat(64));
    expect(() => first.recordArchive(recovered.id, recovered.lease, 'c'.repeat(64))).toThrow('changed');
  } finally {
    first.close();
    second.close();
    await rm(root, { force: true, recursive: true });
  }
});

it('enforces a dependency invariant against the real candidate graph and binds authorized overrides', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ds-dependency-policy-'));
  const api = await createApi({ root, token: 'fixture-workspace-token-only' });
  try {
    async function call(method: 'GET' | 'PUT' | 'POST', url: string, payload?: object, status = 200, headers = workspaceHeaders) {
      const response = await api.inject({ method, url: '/api' + url, payload, headers });
      expect(response.statusCode, response.body).toBe(status);
      return response.json();
    }
    const project = await call('POST', '/projects', { name: 'Dependency requirements', files: [
      { path: 'src/consumer.ts', content: "import { session } from './session'; export const active = session;" },
      { path: 'src/session.ts', content: 'export const session = true;' },
    ] });
    const base = '/projects/' + project.id;
    const state = await call('POST', base + '/states', { name: 'Change', owner: 'Maintainer' });
    await call('PUT', base + '/states/' + state.id + '/file', { path: 'src/consumer.ts', revision: state.head,
      content: 'export const active = false;' });
    const candidate = await call('POST', base + '/integrations', { states: [state.id] });
    const url = base + '/integrations/' + candidate.id;
    const requirement = { kind: 'dependency', file: 'src/consumer.ts', name: 'src/session.ts', whenAffected: 'src/consumer.ts' };
    await call('POST', url + '/test-intents', { requirement, candidate: candidate.candidate, confirm: true });
    const before = (await call('GET', url + '/passport')).testIntents;
    expect(before.results).toMatchObject([{ status: 'missing', source: 'module_graph' }]);
    await call('POST', url + '/approve', { candidate: candidate.candidate, testIntentFingerprint: before.fingerprint }, 409);
    const contributor = await call('POST', base + '/members', { name: 'Contributor', role: 'contributor' });
    const change = { requirements: [], candidate: candidate.candidate, fingerprint: before.fingerprint, confirm: true };
    await call('PUT', url + '/test-intents', change, 403, { authorization: 'Bearer ' + contributor.token });
    await call('PUT', url + '/test-intents', { ...change, fingerprint: '0'.repeat(64) }, 409);
    const updated = await call('PUT', url + '/test-intents', change);
    expect(updated.testIntentAudit).toMatchObject([{ version: 1, count: 1 }, { version: 2, count: 0 }]);
    const after = (await call('GET', url + '/passport')).testIntents;
    expect(after.results).toEqual([]);
    await call('POST', url + '/approve', { candidate: candidate.candidate, testIntentFingerprint: before.fingerprint }, 409);
    await call('POST', url + '/approve', { candidate: candidate.candidate, testIntentFingerprint: after.fingerprint });
  } finally { await api.close(); await rm(root, { force: true, recursive: true }); }
});

it('can renew a passed check when its structured evidence expired before approval',()=>{
  let now=0;
  const checks=new CandidateChecks(':memory:',{profile,now:()=>now,artifactRetentionDays:1});
  try {
    const queued=checks.enqueue('project','report','revision');
    const job=checks.claim(profile)!;
    const checksum='a'.repeat(64);
    checks.recordArchive(job.id,job.lease,checksum);
    checks.finish(job.id,job.lease,job.revision,checksum,'passed',1,{complete:true,output:'',tests:[]});
    expect(checks.enqueue('project','report','revision').id).toBe(queued.id);
    now=86400000;
    expect(checks.enqueue('project','report','revision').id).not.toBe(queued.id);
  } finally { checks.close(); }
});
