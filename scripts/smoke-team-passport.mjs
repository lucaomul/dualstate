import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { promisify } from 'node:util';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { git, reviewPushArguments } from '../apps/api/src/git.ts';
import { GitHubApp } from '../apps/api/src/github.ts';
import { createApi } from '../apps/api/src/server.ts';
import { SupabaseAuth } from '../apps/api/src/supabase-auth.ts';

const profile = process.argv[2], liveImage=process.argv[3];
if(liveImage && !/^sha256:[0-9a-f]{64}$/.test(liveImage))throw new Error('Pass an immutable gVisor live-browser image ID');

if (!profile) throw new Error('Pass the immutable ID or digest of a configured gVisor check image');
const exec = promisify(execFile);
const root = await mkdtemp(join(tmpdir(), 'dualstate-team-smoke-'));
const upstream = join(root, 'upstream');
const runnerToken = randomBytes(32).toString('hex');
const appToken = randomBytes(32).toString('hex');
const appKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' });
const providerRepo = { id: 700, full_name: 'fixture/team-passport', private: true, default_branch: 'trunk' };
const branchHead = (branch) => git(upstream, 'rev-parse', '--verify', 'refs/heads/' + branch).then(text => text.trim());
let providerPull, providerBody;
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
    const { head, base, body } = JSON.parse(config.body);
    providerBody = body;
    assert.equal(base, 'trunk');
    providerPull = { number: 17, state: 'open', head: { sha: await branchHead(head), ref: head, repo: { id: 700 } },
      base: { ref: base, repo: { id: 700 } } };
    return Response.json(providerPull, { status: 201 });
  }
  if(pathname===apiPath+'/commits/'+providerPull?.head.sha+'/check-runs')return Response.json({total_count:0,check_runs:[]});
  if (pathname === apiPath + '/pulls/17') return Response.json(providerPull);
  throw new Error('Unexpected GitHub fixture request');
});

let api, broker, browser;
const browserPath = liveImage && process.env.PLAYWRIGHT_CHROMIUM;
const renderComponent=title=>"import React from 'react';import { detail } from './detail.js';export default function App(){return <h1>"+title+" | {detail}</h1>}";
const contractProposal = 'export interface Session { name: string; createdAt?: string }\n';
const controlledKey = randomBytes(24).toString('hex');
let providerRequest;
try {
  let liveBroker;
  if(liveImage){
    const secret=randomBytes(32).toString('hex');
    broker=spawn(process.execPath,['runner/live/broker.mjs'],{
      env:{...process.env,DUALSTATE_LIVE_IMAGE:liveImage,DUALSTATE_LIVE_TOKEN:secret,DUALSTATE_LIVE_PORT:'0'},stdio:['ignore','pipe','inherit']});
    const [line]=await once(broker.stdout,'data',{signal:AbortSignal.timeout(10000)});
    liveBroker={token:secret,port:Number(String(line).trim().split(' ')[1])};
  }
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
  if(liveImage){
    await mkdir(join(upstream,'src'));
    fixtures['index.html'] += '<div id="app"></div><script type="module" src="/src/main.jsx"></script>';
    fixtures['src/main.jsx']="import React from 'react';import {createRoot} from 'react-dom/client';import App from './App.jsx';createRoot(document.getElementById('app')).render(<App/>);";
    fixtures['src/App.jsx']=renderComponent('Base view');
    fixtures['src/detail.js']="export const detail='Baseline';";
  }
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
    root: join(root, 'workspace'), webRoot: browserPath ? resolve('apps/web/dist') : undefined, liveBroker, github, githubPublish: true, requirePeerReview: true, runner: { token: runnerToken, profile, required: true },
    builderKey: randomBytes(32).toString('base64'),
    providerTransport: async (url, options) => {
      assert.equal(options.headers.Authorization, 'Bearer ' + controlledKey);
      if (String(url).endsWith('/models')) return Response.json({ data: [{ id: 'controlled-model' }] });
      providerRequest = JSON.parse(options.body);
      return new Response('data: ' + JSON.stringify({ choices: [{ delta: { content: contractProposal } }] }) + '\n\ndata: [DONE]\n\n');
    },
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
  const blairGrant = await call(operator, base + '/members', 'POST', { name: 'Blair', subject: contributor, role: 'contributor' });
  const [left, right] = await Promise.all([call(avery, base), call(blair, base)]);
  assert.equal(left.id, right.id);
  const first = await call(avery, base + '/states', 'POST', { name: 'Contract', owner: 'Avery' });
  const second = await call(blair, base + '/states', 'POST', { name: 'Consumer', owner: 'Blair' });
  const feature=await call(avery,base+'/features','POST',{state:'stable',revision:initial,paths:['index.html'],name:'Shared interface'});
  const work = base + '/features/' + feature.id + '/work';
  const claim = state => ({ state: state.id, revision: state.head, version: feature.version, path: 'index.html' });
  await call(avery, work, 'POST', claim(first));
  const assigned = await call(avery, work, 'POST', { ...claim(second), assignee: blairGrant.member.id });
  assert.equal(assigned.status, 'open');
  const started = await call(blair, work, 'POST', claim(second));
  assert.equal(started.id, assigned.id);
  assert.equal(started.status, 'in_progress');
  const coordinated=await call(blair,base+'/pip');
  assert.equal(coordinated.findings.find(f=>f.rule==='task').evidence.length,2);
  const stateUrl = state => base + '/states/' + state.id;
  const save = (user, state, path, content, revision) => call(user, stateUrl(state) + '/file', 'PUT', { path, content, revision });
  await call(avery, '/builder/providers/openai', 'PUT', { key: controlledKey });
  const conversation = await call(avery, base + '/spaces', 'POST', {
    kind: 'assistant', title: 'Review the session interface', state: first.id, revision: first.head,
  });
  const room = base + '/spaces/' + conversation.id;
  await call(avery, room + '/messages', 'POST', {
    text: 'Add an optional creation date', path: 'contract.ts', expectedRevision: first.head,
    provider: 'openai', model: 'controlled-model', draft: true,
  });
  let draft;
  for (let attempt = 0; attempt < 30 && !draft; attempt++) {
    draft = (await call(avery, room)).messages.find(message => message.status === 'draft');
    if (!draft) await pause(100);
  }
  assert.ok(draft);
  assert.equal(draft.path, 'contract.ts');
  assert.equal(draft.revision, first.head);
  assert.equal(draft.text, contractProposal);
  assert.equal(providerRequest.model, 'controlled-model');
  const sent = JSON.parse(providerRequest.messages.at(-1).content);
  assert.deepEqual(sent.file, { path: 'contract.ts', content: fixtures['contract.ts'] });
  assert.equal(sent.revision, first.head);
  await call(blair, room, 'GET', undefined, 404);
  assert.equal((await call(avery, stateUrl(first) + '/file?path=contract.ts')).revision, first.head);
  const a = await save(avery, first, draft.path, draft.text, draft.revision);
  const b = await save(blair, second, 'consumer.ts', fixtures['consumer.ts'].replace('session.name;', 'session.name.toUpperCase();'), second.head);
  let aHead = (await save(avery, first, 'index.html', fixtures['index.html'].replace('Original', 'Shared interface'), a.revision)).revision;
  let bHead = (await save(blair, second, 'theme.css', 'h1 {color: rebeccapurple}', b.revision)).revision;
  async function seeLive(user,target,revision,expected){
    const session=await call(user,target+'/live-preview','POST',{revision});
    const ctrl=base+'/live-sessions/'+session.id;
    try{
      let frame=session.frame;
      for(let i=0;i<15 && !frame.text.includes(expected);i++){
        await pause(250);frame=await call(user,ctrl,'POST',{revision,action:{action:'frame'}});
      }
      assert.equal(frame.revision,revision);
      assert.ok(frame.text.includes(expected),'Expected '+expected+'; observed '+frame.text.slice(0,300)+' '+JSON.stringify(frame.diagnostics).slice(0,400));
    }finally{await call(user,ctrl,'DELETE');}
  }
  if(liveImage){
    aHead=(await save(avery,first,'src/App.jsx',renderComponent('Contract view'),aHead)).revision;
    bHead=(await save(blair,second,'src/detail.js',"export const detail='Consumer view';",bHead)).revision;
    if (!browserPath) {
      await seeLive(avery,stateUrl(first),aHead,'Contract view | Baseline');
      await seeLive(blair,stateUrl(second),bHead,'Base view | Consumer view');
    }
  }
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
  const contractRisk = pip.findings.find(item => item.rule === 'dependency' &&
    item.evidence.some(record => record.state === first.id && record.paths?.includes('contract.ts')) &&
    item.evidence.some(record => record.state === second.id && record.paths?.includes('consumer.ts')));
  assert.ok(contractRisk, 'Pip identified the changed contract and its consumer across both states');
  assert.deepEqual(contractRisk.evidence.map(record => record.revision), [aHead, bHead]);

  let report;
  if (browserPath) {
    const { chromium, expect } = await import('@playwright/test');
    browser = await chromium.launch({ executablePath: browserPath });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    page.setDefaultTimeout(15000);
    await page.addInitScript(token => sessionStorage.setItem('dualstate-token', token), blair);
    await page.goto(origin + '/#states?project=' + project.id + '&state=' + first.id + '&compare=' + second.id);
    await page.getByRole('button', { name: 'Preview compared applications' }).click();
    async function livePane(label, revision, text) {
      const pane = page.getByRole('region', { name: label + ' preview', exact: true });
      await pane.getByRole('button', { name: 'Start interactive preview' }).click();
      await pane.getByRole('button', { name: 'Interactive application viewport' }).waitFor({ timeout: 40000 });
      await pane.getByText('Application text and runtime diagnostics').click();
      await expect(pane.getByText(text, { exact: false })).toBeVisible();
      await expect(pane.locator('.live-browser code[title="' + revision + '"]')).toBeVisible();
      return pane;
    }
    const contractPreview = await livePane('Contract', aHead, 'Contract view | Baseline');
    const consumerPreview = await livePane('Consumer', bHead, 'Base view | Consumer view');
    await expect(contractPreview.getByRole('button', { name: 'Interactive application viewport' })).toBeVisible();
    for (const pane of [consumerPreview, contractPreview]) await pane.getByRole('button', { name: 'Stop live browser' }).click();
    await page.getByRole('button', { name: 'Build combined candidate' }).click();
    await expect(page).toHaveURL(/#integration.*report=/);
    const reportId = new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('report');
    report = await call(blair, base + '/integrations/' + reportId);
    assert.deepEqual(report.states.map(input => [input.id, input.head]), [[first.id, aHead], [second.id, bHead]]);
    await page.getByRole('button', { name: 'Preview candidate app' }).click();
    await page.getByLabel('Compare with').selectOption({ label: 'Stable' });
    const candidatePreview = await livePane('Integration candidate', report.candidate, 'Contract view | Consumer view');
    const baselinePreview = await livePane('Stable', initial, 'Base view | Baseline');
    await expect(candidatePreview.getByRole('button', { name: 'Interactive application viewport' })).toBeVisible();
    for (const pane of [baselinePreview, candidatePreview]) await pane.getByRole('button', { name: 'Stop live browser' }).click();
    console.log('The browser compared both development revisions, built their candidate, and compared the live candidate with frozen stable.');
  } else {
    report = await call(blair, base + '/integrations', 'POST', { states: [first.id, second.id] });
  }
  const target = base + '/integrations/' + report.id;
  const candidate = report.candidate;
  assert.ok(candidate);
  assert.equal((await call(avery, base)).stable, initial);
  const combined = await preview(avery, target, candidate);
  assert.match(combined, /Shared interface/);
  assert.match(combined, /rebeccapurple/);
  if(liveImage && !browserPath)await seeLive(avery,target,candidate,'Contract view | Consumer view');
  const reviewNote = 'The combined interface and consumer are ready for a joint check.';
  const annotated = await call(blair, target + '/notes', 'POST', { text: reviewNote, revision: candidate });
  assert.equal(annotated.notes[0].revision, candidate);
  assert.equal(annotated.notes[0].report, report.id);
  assert.equal((await call(avery, target)).notes[0].text, reviewNote);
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
  await call(avery, target + '/approve', 'POST', { candidate }, 409);
  assert.ok((await call(avery, base + '/pip')).findings.some(finding =>
    finding.rule === 'peer_review' && finding.evidence.some(record => record.revision === candidate)));
  await call(operator, base + '/members/' + blairGrant.member.id, 'PATCH', { role: 'maintainer' });
  await call(blair, target + '/review', 'POST', { candidate, decision: 'looks_good' });
  await call(avery, target + '/approve', 'POST', { candidate });
  const publishTarget = target.replace('/integrations/', '/github/integrations/');
  await call(avery, publishTarget + '/publish', 'POST', { candidate }, 403);
  const published = await call(operator, publishTarget + '/publish', 'POST', { candidate });
  assert.equal(await branchHead(published.branch), candidate);
  for (const revision of [candidate, initial, aHead, bHead]) assert.ok(providerBody.includes(revision));
  assert.ok(providerBody.includes('Isolated check at approval: passed'));
  assert.ok(providerBody.includes(validated.checks.check.id));
  assert.ok(!providerBody.includes(appToken));
  assert.ok(!providerBody.includes(reviewNote));
  assert.equal(await branchHead('trunk'), initial);
  assert.equal((await call(operator, publishTarget + '/publication-status')).state, 'open');
  const inspected=await call(operator,publishTarget+'/publication-evidence?kind=checks');
  await call(operator,publishTarget+'/publication-evidence','POST',{revision:candidate,fingerprint:inspected.fingerprint,kind:'checks',page:1,confirm:true});
  const final = await call(blair, target + '/passport');
  assert.equal(final.approval.checkEvidence.run.id, validated.checks.check.id);
  assert.equal(final.approval.peerReview.actor.id, blairGrant.member.id);
  assert.equal(final.freshness, 'integrated');
  assert.equal(final.publication.revision, candidate);
  assert.deepEqual(final.publicationEvidence[0].counts,[]);
  assert.equal(final.publicationEvidence[0].revision,candidate);
  if(liveImage)console.log('Isolated Chromium rendered both signed developers’ states and their combined candidate at the exact preview revisions.');
  console.log('Team passport smoke passed with two signed clients, real Git and gVisor, static previews, and controlled provider responses.');
} finally {
  try { await browser?.close(); await api?.close(); } finally { broker?.kill();await rm(root, { force: true, recursive: true }); }
}
