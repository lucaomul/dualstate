import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createApi } from '../apps/api/src/server.ts';

const image = process.argv[2];
if (!/^sha256:[a-f0-9]{64}$/.test(image ?? '')) throw new Error('Supply the immutable dualstate-react image digest');
const root = await mkdtemp(join(tmpdir(), 'react-preview-smoke-'));
const credential = randomBytes(32).toString('hex'),
  token = randomBytes(32).toString('hex');
const broker = spawn(process.execPath, ['runner/react/broker.mjs'], {
  env: {
    ...process.env,
    DUALSTATE_PREVIEW_PORT: '0',
    DUALSTATE_PREVIEW_IMAGE: image,
    DUALSTATE_PREVIEW_TOKEN: credential,
  },
  stdio: ['ignore', 'pipe', 'inherit'],
});
let api, browser;
try {
  const [line] = await once(broker.stdout, 'data', { signal: AbortSignal.timeout(10000) });
  const port = Number(String(line).trim().split(' ')[1]);
  api = await createApi({
    root,
    token,
    webRoot: process.env.PLAYWRIGHT_CHROMIUM ? resolve('apps/web/dist') : undefined,
    previewBroker: { port, token: credential },
  });
  async function call(method, url, payload, status = 200, actor = token) {
    const res = await api.inject({ method, url: '/api' + url, payload, headers: { authorization: 'Bearer ' + actor } });
    assert.equal(res.statusCode, status, res.body);
    return res.json();
  }
  const component = (label) =>
    "import React from 'react'; import {badge} from './badge'; export default function App(){return <main><h1>" +
    label +
    '</h1><p>{badge}</p></main>}';
  const project = await call('POST', '/projects', {
    name: 'React fixture',
    files: [
      { path: 'src/App.tsx', content: component('Stable component') },
      { path: 'src/badge.ts', content: "export const badge='Baseline detail';" },
    ],
  });
  const base = '/projects/' + project.id;
  const state = await call('POST', base + '/states', { name: 'Current', owner: 'Contributor' });
  const peer = (await call('POST', base + '/members', { name: 'Peer', role: 'contributor' })).token;
  const reader = (await call('POST', base + '/members', { name: 'Viewer', role: 'reader' })).token;
  const other = await call('POST', base + '/states', { name: 'Contract state', owner: 'Peer' }, 200, peer);
  const peerTarget = base + '/states/' + other.id;
  const detail = await call(
    'PUT',
    peerTarget + '/file',
    { path: 'src/badge.ts', content: "export const badge='Integrated detail';", revision: other.head },
    200,
    peer,
  );
  const target = base + '/states/' + state.id;
  const write = (revision, content) => call('PUT', target + '/file', { path: 'src/App.tsx', revision, content });
  const edit = await write(state.head, component('Proposed component'));
  const render = (url, revision, status) => call('POST', url + '/react-preview', { revision }, status);
  assert.match((await render(target, edit.revision)).document, /<h1>Proposed component<\/h1>/);
  await call('POST', target + '/react-preview', { revision: edit.revision }, 403, reader);
  assert.match(
    (await call('GET', target + '/react-preview?revision=' + edit.revision, undefined, 200, reader)).document,
    /Baseline detail/,
  );
  await call('POST',target+'/react-preview/saved',{revision:edit.revision},403,reader);
  await call('POST',target+'/react-preview/saved',{revision:edit.revision});
  const side = await call('POST', peerTarget + '/react-preview', { revision: detail.revision }, 200, peer);
  assert.match(side.document, /Stable component/);
  assert.match(side.document, /Integrated detail/);
  const candidate = await call('POST', base + '/integrations', { states: [state.id, other.id] });
  const review = base + '/integrations/' + candidate.id;
  const combined = await render(review, candidate.candidate);
  assert.match(combined.document, /Proposed component/);
  assert.match(combined.document, /Integrated detail/);
  if (process.env.PLAYWRIGHT_CHROMIUM) {
    const { chromium, expect } = await import('@playwright/test');
    const origin = await api.listen({ host: '127.0.0.1', port: 0 });
    browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM });
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
    page.setDefaultTimeout(15000);
    await page.addInitScript((value) => sessionStorage.setItem('dualstate-token', value), reader);
    await page.goto(origin + '/#team?project=' + project.id);
    await page.getByLabel('Inspect a development state').selectOption(target);
    await page.getByRole('button', { name: 'View shared React output' }).click();
    await expect(page.frameLocator('iframe[title="Current React output"]').getByRole('heading')).toHaveText(
      'Proposed component',
    );
    await page.getByLabel('Compare with').selectOption(peerTarget);
    await page.getByRole('button', { name: 'View shared React output' }).click();
    await expect(
      page.frameLocator('iframe[title="Contract state React output"]').getByText('Integrated detail'),
    ).toBeVisible();
    await page.goto(origin + '/#integration?project=' + project.id + '&report=' + candidate.id);
    await page.getByRole('button', { name: 'Preview candidate app' }).click();
    await page.getByRole('button', { name: 'View shared React output' }).click();
    const frame = page.frameLocator('iframe[title="Integration candidate React output"]');
    await expect(frame.getByRole('heading')).toHaveText('Proposed component');
    await expect(frame.getByText('Integrated detail')).toBeVisible();
    await page.close();
    console.log('Chromium displayed both isolated state renders and their combined candidate for a read-only member.');
  }
  const broken = await write(
    edit.revision,
    "throw new Error('fixture failure'); export default function App(){ return null }",
  );
  await render(target, edit.revision, 409);
  await render(target, broken.revision, 422);
  assert.match((await render(review + '/inputs/' + state.id, edit.revision)).document, /Proposed component/);
  assert.match((await render(review + '/inputs/stable', project.stable)).document, /Stable component/);
  const historical=target+'/checkpoints/'+edit.revision;
  assert.match((await render(historical,edit.revision)).document,/Proposed component/);
  await api.close();
  api = await createApi({ root, token, webRoot: browser ? resolve('apps/web/dist') : undefined });
  const retained = historical + '/react-preview/saved';
  assert.match((await call('GET', retained + '?revision=' + edit.revision, undefined, 200, reader)).document, /Proposed component/);
  await call('DELETE', retained, { revision: edit.revision }, 403, peer);
  if (browser) {
    const { expect } = await import('@playwright/test');
    const origin = await api.listen({ host: '127.0.0.1', port: 0 });
    for (const actor of [reader, token]) {
      const session = await browser.newContext();
      await session.addInitScript((value) => sessionStorage.setItem('dualstate-token', value), actor);
      const page = await session.newPage();
      page.setDefaultTimeout(15000);
      await page.goto(origin + '/#activity?project=' + project.id + '&state=' + state.id);
      await page.getByRole('button', { name: 'Inspect checkpoint ' + edit.revision.slice(0, 8) }).click();
      await page.getByRole('button', { name: /View saved render/ }).click();
      await expect(page.frameLocator('iframe[title="Historical checkpoint React output"]').getByRole('heading')).toHaveText('Proposed component');
      const remove = page.getByRole('button', { name: 'Remove saved render' });
      if (actor === reader) {
        await expect(remove).toHaveCount(0);
      } else {
        page.once('dialog', (dialog) => dialog.dismiss());
        await remove.click();
        await expect(remove).toBeVisible();
        page.once('dialog', (dialog) => dialog.accept());
        await remove.click();
        await expect(page.getByText('Saved render removed.')).toBeVisible();
        await expect(remove).toHaveCount(0);
      }
      await session.close();
    }
    console.log('After restart with no renderer, a reader opened the saved checkpoint and an administrator confirmed removal in Chromium.');
  } else {
    await call('DELETE', retained, { revision: edit.revision });
  }
  await call('GET', retained + '?revision=' + edit.revision, undefined, 404, reader);
  assert.equal((await call('GET', base)).stable, project.stable);
  console.log(
    'Isolated React/Vite SSR passed for state, candidate, frozen input, baseline, stale revision and runtime failure.',
  );
} finally {
  await browser?.close();
  await api?.close();
  broker.kill();
  await rm(root, { recursive: true, force: true });
}
