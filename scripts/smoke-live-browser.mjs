import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import { createApi } from '../apps/api/src/server.ts';
const image = process.argv[2];
if (!/^sha256:[a-f0-9]{64}$/.test(image ?? '')) throw new Error('Supply live image ID');
const root = await mkdtemp(join(tmpdir(), 'ds-live-')),
  token = randomBytes(32).toString('hex'),
  secret = randomBytes(32).toString('hex');
const broker = spawn(process.execPath, ['runner/live/broker.mjs'], {
  env: { ...process.env, DUALSTATE_LIVE_IMAGE: image, DUALSTATE_LIVE_TOKEN: secret, DUALSTATE_LIVE_PORT: '0' },
  stdio: ['ignore', 'pipe', 'inherit'],
});
const component = (n) =>
    "import React,{useState} from 'react';export default function App(){const [count,set]=useState(" +
    n +
    ");return <button style={{position:'absolute',top:0,left:0,width:160,height:80}} onClick={()=>set(count+1)}>Count {count}</button>}";
const proposed = component(7).replace('Count {count}', 'Reviewed {count}');
let api, browser;
try {
  const [line] = await once(broker.stdout, 'data', { signal: AbortSignal.timeout(10000) });
  api = await createApi({
    root,
    token,
    webRoot: resolve('apps/web/dist'),
    liveStartsPerDay: process.env.PLAYWRIGHT_CHROMIUM ? 5 : 2,
    builderKey: randomBytes(32).toString('base64'),
    providerTransport: async (url) => String(url).endsWith('/models')
      ? Response.json({ data: [{ id: 'controlled-model' }] })
      : new Response('data: ' + JSON.stringify({ choices: [{ delta: { content: proposed } }] }) + '\n\ndata: [DONE]\n\n'),
    liveBroker: { token: secret, port: Number(String(line).trim().split(' ')[1]) },
  });
  async function call(method, url, payload, status = 200, actor = token) {
    const res = await api.inject({ method, url: '/api' + url, payload, headers: { authorization: 'Bearer ' + actor } });
    assert.equal(res.statusCode, status, res.body.slice(0, 200));
    return res.json();
  }
  const p = await call('POST', '/projects', {
    name: 'Interactive',
    files: [{ path: 'src/App.tsx', content: component(0) }],
  });
  const base = '/projects/' + p.id,
    state = await call('POST', base + '/states', { name: 'Component', owner: 'Engineer' });
  const src = base + '/states/' + state.id,
    live = src + '/live-preview';
  const reader = (await call('POST', base + '/members', { name: 'Viewer', role: 'reader' })).token;
  await call('POST', live, { revision: state.head }, 403, reader);
  const started = await call('POST', live, { revision: state.head });
  const ctrl = base + '/live-sessions/' + started.id;
  const command = (revision, action) => call('POST', ctrl, { revision, action });
  async function see(revision, pattern) {
    let frame;
    for (let i = 0; i < 12; i++) {
      frame = await command(revision, { action: 'frame' });
      if (pattern.test(frame.text)) return frame;
      await wait(250);
    }
    assert.match(frame.text, pattern, JSON.stringify(frame.diagnostics));
    return frame;
  }
  await see(state.head, /Count 0/);
  const hit = await command(state.head, { action: 'inspect', x: 60, y: 40 });
  assert.equal(hit.source.path, 'src/App.tsx');
  assert.equal(hit.source.line, 1);
  assert.equal(hit.source.revision, state.head);
  await command(state.head, { action: 'click', x: 60, y: 40 });
  await see(state.head, /Count 1/);
  await call('POST', ctrl, { revision: state.head, action: { action: 'frame' } }, 403, reader);
  const edit = await call('PUT', src + '/file', { path: 'src/App.tsx', content: component(7), revision: state.head });
  const synced = await call('POST', ctrl + '/sync', { previous: state.head, revision: edit.revision });
  assert.equal(synced.update, 'vite-hmr');
  await see(edit.revision, /Count 7/);
  await call('POST', ctrl, { revision: state.head, action: { action: 'frame' } }, 409);
  await call('DELETE', ctrl);
  const candidate = await call('POST', base + '/integrations', { states: [state.id] });
  const merge = await call('POST', base + '/integrations/' + candidate.id + '/live-preview', {
    revision: candidate.candidate,
  });
  assert.equal(merge.frame.revision, candidate.candidate);
  await call('DELETE', base + '/live-sessions/' + merge.id);
  if (process.env.PLAYWRIGHT_CHROMIUM) {
    const { chromium, expect } = await import('@playwright/test');
    const origin = await api.listen({ port: 0, host: '127.0.0.1' });
    browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM });
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
    page.setDefaultTimeout(15000);
    await page.addInitScript((key) => sessionStorage.setItem('dualstate-token', key), token);
    await page.goto(origin + '/#team?project=' + p.id);
    await page.getByLabel('Inspect a development state').selectOption(src);
    await expect(page.getByText('Up to 5 interactive starts per UTC day', {exact:false})).toBeVisible();
    await page.getByRole('button', { name: 'Start interactive preview' }).click();
    const surface = page.getByRole('button', { name: 'Interactive application viewport' });
    await surface.waitFor({ timeout: 40000 });
    await page.getByText('Application text and runtime diagnostics').click();
    await expect(page.getByText('Count 7', { exact: true })).toBeVisible();
    const box = await surface.boundingBox();
    const point = { x: Math.floor((box.width * 60) / 960), y: Math.floor((box.height * 40) / 600) };
    await surface.click({ position: point });
    await expect(page.getByText('Count 8', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Inspect source', exact: true }).click();
    await surface.click({ position: point });
    await expect(page.getByText('src/App.tsx:1', { exact: true })).toBeVisible();
    await page.getByText('Pip · evidence for this source', { exact:true }).click();
    await expect(page.getByText('No current Pip findings reference this file at revision', {exact:false})).toBeVisible();
    await page.getByRole('button', { name: 'Stop live browser' }).click();
    await expect(surface).toHaveCount(0);
    await page.goto(origin + '/#builder?project=' + p.id);
    await page.getByLabel('Conversation title').fill('Review preview update');
    await page.getByLabel('Audience').selectOption('assistant');
    await page.getByRole('button', { name: 'Start conversation' }).click();
    await page.getByLabel('Personal API key').fill(randomBytes(24).toString('hex'));
    await page.getByRole('button', { name: 'Connect provider' }).click();
    await page.getByRole('textbox', { name: 'Request', exact: true }).fill('Change the counter label.');
    await page.getByLabel('Source path (optional)').fill('src/App.tsx');
    await page.getByLabel('Propose replacement for the selected file').check();
    await page.getByRole('button', { name: 'Send to provider' }).click();
    await page.getByRole('button', { name: 'Review draft in Code Studio' }).click();
    await expect(page).toHaveURL(/[?&]view=split/);
    await expect(page.getByRole('button', { name: 'Draft diff' })).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'Start interactive preview' }).click();
    await surface.waitFor({ timeout: 40000 });
    await page.getByText('Application text and runtime diagnostics').click();
    await expect(page.getByText('Count 7', { exact: true })).toBeVisible();
    assert.equal((await call('GET', src + '/file?path=src/App.tsx')).revision, edit.revision);
    await page.getByRole('button', { name: 'Analyze draft' }).click();
    await page.getByRole('button', { name: 'Accept & save' }).click();
    await expect(page.getByText('Reviewed 7', { exact: true })).toBeVisible({ timeout: 25000 });
    const committed = await call('GET', src + '/file?path=src/App.tsx');
    assert.equal(committed.content, proposed);
    assert.notEqual(committed.revision, edit.revision);
    assert.equal((await call('GET', base)).stable, p.stable);
    const livePane = page.locator('.live-browser');
    await expect(livePane.getByText('Hot update', { exact: true })).toBeVisible();
    await expect(livePane.locator('code[title="' + committed.revision + '"]')).toBeVisible();
    await page.getByRole('button', { name: 'Restart live browser' }).click();
    await surface.waitFor({ timeout: 40000 });
    await page.getByText('Application text and runtime diagnostics').click();
    await expect(page.getByText('Reviewed 7', { exact: true })).toBeVisible();
    await expect(livePane.locator('code[title="' + committed.revision + '"]')).toBeVisible();
    await expect(livePane.getByText('Hot update', { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Stop live browser' }).click();
    console.log('An authorized Builder proposal stayed in the diff until acceptance and updated the open Vite session.');
    await page.getByRole('button', { name: 'Start interactive preview' }).click();
    await expect(page.getByRole('alert').filter({hasText: 'Daily interactive preview start limit reached'})).toBeVisible();
    console.log('Reference UI launched the sandbox, forwarded a click, inspected real JSX and stopped the session.');
  }
  const current = await call('GET', src + '/file?path=src/App.tsx');
  await call('POST', live, {revision: current.revision}, 429);
  const unsupported = await call('POST', '/projects', {
    name: 'Missing entry fixture', files: [{ path: 'README.md', content: 'No browser entry.' }],
  });
  const failure = await call('POST', '/projects/' + unsupported.id + '/states/stable/live-preview',
    { revision: unsupported.stable }, 422);
  assert.match(failure.message, /no supported HTML entry or default React App/);
  const crashing = await call('POST', '/projects', {
    name: 'Runtime diagnostics fixture',
    files: [{ path: 'src/App.jsx', content: "import React from 'react';export default function App(){throw new Error('Controlled preview runtime failure');}" }],
  });
  const crashingRoot = '/projects/' + crashing.id;
  const crashed = await call('POST', crashingRoot + '/states/stable/live-preview', { revision: crashing.stable });
  const crashedSession = crashingRoot + '/live-sessions/' + crashed.id;
  let crashFrame = crashed.frame;
  try {
    for (let attempt = 0; attempt < 8 && !crashFrame.diagnostics.some(text => text.includes('Controlled preview runtime failure')); attempt++) {
      await wait(250);
      crashFrame = await call('POST', crashedSession, { revision: crashing.stable, action: { action: 'frame' } });
    }
    assert.equal(crashFrame.revision, crashing.stable);
    assert.ok(crashFrame.diagnostics.some(text => text.includes('Controlled preview runtime failure')));
  } finally { await call('DELETE', crashedSession); }
  console.log(
    'Offline Chromium executed React, handled a real click, refreshed a committed change and opened the isolated candidate.',
  );
} finally {
  await browser?.close();
  await api?.close();
  broker.kill();
  await rm(root, { recursive: true, force: true });
}
