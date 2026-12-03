import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { promisify } from 'node:util';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { git, reviewPushArguments } from '../apps/api/src/git.ts';
import { GitHubApp } from '../apps/api/src/github.ts';
import { createApi } from '../apps/api/src/server.ts';
import { SupabaseAuth } from '../apps/api/src/supabase-auth.ts';
import { requestProposal } from '../apps/api/src/assistant-policy.ts';

const profile = process.argv[2];
if (!profile) throw new Error('Pass the immutable ID or digest of a configured gVisor check image');
const exec = promisify(execFile);
const root = await mkdtemp(join(tmpdir(), 'dualstate-team-smoke-'));
const upstream = join(root, 'upstream');
const runnerToken = randomBytes(32).toString('hex');
const appToken = randomBytes(32).toString('hex');
const appKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' });
const providerRepo = { id: 700, full_name: 'fixture/team-passport', private: true, default_branch: 'trunk' };
const branchHead = (branch) => git(upstream, 'rev-parse', '--verify', 'refs/heads/' + branch).then(text => text.trim());
let providerPull;
const github = new GitHubApp('100', 200, String(appKey), async (input, config) => {
  const { pathname } = new URL(String(input));
  if (pathname.endsWith('/access_tokens')) return Response.json({ token: appToken });
  assert.equal(config.headers.Authorization, 'Bearer ' + appToken);
  if (pathname === '/repositories/700') return Response.json(providerRepo);
  const apiPath = '/repos/' + providerRepo.full_name;
  if (pathname.startsWith(apiPath + '/git/ref/heads/')) {
    try { return Response.json({ object: { sha: await branchHead(pathname.split('/heads/')[1]) } }); }
    catch { return new Response(null, { status: 404 }); }
  }
  if (pathname === apiPath + '/pulls' && config.method === 'GET') return Response.json(providerPull ? [providerPull] : []);
  if (pathname === apiPath + '/pulls' && config.method === 'POST') {
    const { head, base } = JSON.parse(config.body);
    assert.equal(base, 'trunk');
    providerPull = { number: 17, state: 'open', head: { sha: await branchHead(head), ref: head, repo: { id: 700 } },
      base: { ref: base, repo: { id: 700 } } };
    return Response.json(providerPull, { status: 201 });
  }
  if (pathname === apiPath + '/pulls/17') return Response.json(providerPull);
  throw new Error('Unexpected GitHub fixture request');
});

let api;
try {
  await mkdir(upstream);
  await git(upstream, 'init', '--initial-branch=trunk');
  const pack = { name: 'trusted-team-fixture', version: '1.0.0' };
  const manifest = { ...pack, scripts: { typecheck: 'node --check probe.mjs', build: 'node --check probe.mjs', test: 'node probe.mjs' } };
  const fixtures = {
    'package.json': JSON.stringify(manifest),
    'package-lock.json': JSON.stringify({ ...pack, lockfileVersion: 3, packages: { '': pack } }),
    'index.html': '<link rel="stylesheet" href="theme.css"><h1>Original</h1>',
    'theme.css': 'h1 {color: black}',
    'contract.ts': 'export interface Session { name: string }\n',
    'consumer.ts': "import type { Session } from './contract';\nexport const label = (session: Session) => session.name;\n",
    'probe.mjs': "import assert from 'node:assert/strict';\nimport { readFileSync } from 'node:fs';\nassert.match(readFileSync('index.html', 'utf8'), /Shared interface/);\nassert.match(readFileSync('theme.css', 'utf8'), /rebeccapurple/);\n",
  };
  await Promise.all(Object.entries(fixtures).map(([file, contents]) => writeFile(join(upstream, file), contents)));
  await git(upstream, 'add', '.');
  await git(upstream, 'commit', '-m', 'Initial team fixture');
  const initial = await branchHead('trunk');

  const issuer = 'https://auth.example.test/auth/v1';
  const [admin, maintainer, contributor] = Array.from({ length: 3 }, () => randomUUID());
  const keys = await generateKeyPair('ES256');
  const jwk = { ...await exportJWK(keys.publicKey), alg: 'ES256', kid: 'team-fixture' };
  const sign = subject => new SignJWT({ role: 'authenticated' }).setIssuer(issuer).setAudience('authenticated')
    .setSubject(subject).setExpirationTime('5m').setProtectedHeader({ alg: 'ES256', kid: 'team-fixture' }).sign(keys.privateKey);
  const [operator, avery, blair] = await Promise.all([admin, maintainer, contributor].map(sign));
  api = await createApi({
    root: join(root, 'workspace'), github, githubPublish: true, runner: { token: runnerToken, profile, required: true },
    supabase: new SupabaseAuth({ issuer, audience: 'authenticated', administrators: [admin] }, async () => Response.json({ keys: [jwk] })),
    fetchSource: async (folder, _url, branch, credential, depth = 1) => {
      assert.equal(credential, appToken);
      await git(folder, '-c', 'protocol.file.allow=always', 'fetch', '--depth=' + depth, upstream, 'refs/heads/' + branch + ':refs/heads/main');
    },
    pushSource: async (folder, _url, revision, branch, credential) => {
      assert.equal(credential, appToken);
      await git(folder, '-c', 'protocol.file.allow=always', ...reviewPushArguments(upstream, revision, branch));
    },
  });
  const origin = await api.listen({ host: '127.0.0.1', port: 0 });
  async function call(token, path, method = 'GET', body, status = 200) {
    const headers = { authorization: 'Bearer ' + token };
    if (body !== undefined) headers['content-type'] = 'application/json';
    const response = await fetch(origin + '/api' + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await response.json();
    assert.equal(response.status, status, JSON.stringify(data));
    return data;
  }

  const project = await call(operator, '/import/github', 'POST', { name: 'Team passport', repository: 700, branch: 'trunk' });
  assert.equal(project.stable, initial);
  const base = '/projects/' + project.id;
  await call(operator, base + '/members', 'POST', { name: 'Avery', subject: maintainer, role: 'maintainer' });
  await call(operator, base + '/members', 'POST', { name: 'Blair', subject: contributor, role: 'contributor' });
  const [left, right] = await Promise.all([call(avery, base), call(blair, base)]);
  assert.equal(left.id, right.id);
  const first = await call(avery, base + '/states', 'POST', { name: 'Contract', owner: 'Avery' });
  const second = await call(blair, base + '/states', 'POST', { name: 'Consumer', owner: 'Blair' });
  const stateUrl = state => base + '/states/' + state.id;
  const save = (user, state, path, content, revision) => call(user, stateUrl(state) + '/file', 'PUT', { path, content, revision });
  const contract = 'export interface Session { name: string; createdAt?: string }\n';
  const proposal = await requestProposal({ propose: async () => ({ kind: 'draft', path: 'contract.ts', content: contract }) }, {
    scope: { project: project.id, state: first.id, revision: first.head, allowedPaths: ['contract.ts'] }, role: 'maintainer',
    mode: 'draft', prompt: 'Add an optional creation date', files: [{ path: 'contract.ts', content: fixtures['contract.ts'] }],
  });
  const a = await save(avery, first, proposal.proposal.path, proposal.proposal.content, proposal.revision);
  const b = await save(blair, second, 'consumer.ts', fixtures['consumer.ts'].replace('session.name;', 'session.name.toUpperCase();'), second.head);
  const aHead = (await save(avery, first, 'index.html', fixtures['index.html'].replace('Original', 'Shared interface'), a.revision)).revision;
  const bHead = (await save(blair, second, 'theme.css', 'h1 {color: rebeccapurple}', b.revision)).revision;
  async function preview(user, target, revision) {
    const response = await call(user, target + '/application-preview?revision=' + revision);
    assert.equal(response.runtime, 'static-html');
    assert.equal(response.revision, revision);
    return response.document;
  }
  assert.match(await preview(avery, stateUrl(first), aHead), /Shared interface/);
  const rightPreview = await preview(blair, stateUrl(second), bHead);
  assert.match(rightPreview, /Original/);
  assert.match(rightPreview, /rebeccapurple/);

  await call(avery, stateUrl(first) + '/analysis-jobs', 'POST');
  await call(blair, stateUrl(second) + '/analysis-jobs', 'POST');
  let pip;
  for (let attempt = 0; attempt < 80; attempt++) {
    pip = await call(blair, base + '/pip');
    if (pip.coverage.currentReports === 2) break;
    await pause(250);
  }
  assert.equal(pip.coverage.currentReports, 2);
  assert.deepEqual(pip.findings.find(item => item.rule === 'dependency')?.evidence.map(item => item.revision), [aHead, bHead]);

  const report = await call(blair, base + '/integrations', 'POST', { states: [first.id, second.id] });
  const target = base + '/integrations/' + report.id;
  const candidate = report.candidate;
  assert.ok(candidate);
  assert.equal((await call(avery, base)).stable, initial);
  const combined = await preview(avery, target, candidate);
  assert.match(combined, /Shared interface/);
  assert.match(combined, /rebeccapurple/);
  await call(avery, target + '/review', 'POST', { candidate, decision: 'looks_good' });
  await call(blair, target + '/approve', 'POST', { candidate }, 403);
  await call(avery, target + '/approve', 'POST', { candidate }, 409);
  await call(blair, target + '/checks', 'POST');
  await exec(process.execPath, ['runner/worker.mjs', '--once'], {
    env: { ...process.env, DUALSTATE_RUNNER_URL: origin, DUALSTATE_RUNNER_TOKEN: runnerToken, DUALSTATE_CHECK_PROFILE: profile },
    timeout: 175_000,
  });
  const validated = await call(avery, target + '/passport');
  assert.equal(validated.checks.check.status, 'passed');
  assert.equal(validated.checks.check.revision, candidate);
  assert.equal(validated.reviews[0].actor.name, 'Avery');
  await call(avery, target + '/approve', 'POST', { candidate });
  const publishTarget = target.replace('/integrations/', '/github/integrations/');
  await call(avery, publishTarget + '/publish', 'POST', { candidate }, 403);
  const published = await call(operator, publishTarget + '/publish', 'POST', { candidate });
  assert.equal(await branchHead(published.branch), candidate);
  assert.equal(await branchHead('trunk'), initial);
  assert.equal((await call(operator, publishTarget + '/publication-status')).state, 'open');
  const final = await call(blair, target + '/passport');
  assert.equal(final.approval.checkEvidence.run.id, validated.checks.check.id);
  assert.equal(final.freshness, 'integrated');
  assert.equal(final.publication.revision, candidate);
  console.log('Team passport smoke passed with two signed clients, real Git and gVisor, static previews, and controlled provider responses.');
} finally {
  try { await api?.close(); } finally { await rm(root, { force: true, recursive: true }); }
}
