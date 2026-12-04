import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApi } from '../apps/api/src/server.ts';

const image = process.argv[2];
if (!/^sha256:[a-f0-9]{64}$/.test(image ?? '')) throw new Error('Supply the approved Vue live image ID');
const root = await mkdtemp(join(tmpdir(), 'ds-vue-live-'));
const token = randomBytes(32).toString('hex');
const secret = randomBytes(32).toString('hex');
const broker = spawn(process.execPath, ['runner/live/broker.mjs'], {
  env: { ...process.env, DUALSTATE_LIVE_IMAGE: image, DUALSTATE_LIVE_TOKEN: secret, DUALSTATE_LIVE_PORT: '0' },
  stdio: ['ignore', 'pipe', 'inherit'],
});
const app = label => `<script setup>import { ref } from 'vue'; const count = ref(0);</script>
<template><button @click="count++">${label} {{ count }}</button></template>
<style scoped>button{position:absolute;top:0;left:0;width:180px;height:80px}</style>`;
let api;
try {
  const [line] = await once(broker.stdout, 'data', { signal: AbortSignal.timeout(10000) });
  api = await createApi({ root, token, liveStartsPerDay: 4, liveBroker: { token: secret, port: Number(String(line).trim().split(' ')[1]) } });
  async function call(method, url, payload, expected = 200) {
    const response = await api.inject({ method, url: '/api' + url, payload, headers: { authorization: 'Bearer ' + token } });
    assert.equal(response.statusCode, expected, response.body.slice(0, 500));
    return response.json();
  }
  const manifest = { path: 'package.json', content: JSON.stringify({ dependencies: { vue: '3.5.39' }, devDependencies: { vite: '8.4.1' } }) };
  const broken = await call('POST', '/projects', { name: 'Missing Vue entry', files: [manifest] });
  await call('POST', '/projects/' + broken.id + '/states/stable/live-preview', { revision: broken.stable }, 422);
  const project = await call('POST', '/projects', { name: 'Vue preview fixture', files: [
    manifest,
    { path: 'index.html', content: '<div id="app"></div><script type="module" src="/main.js"></script>' },
    { path: 'main.js', content: "import { createApp } from 'vue'; import App from './App.vue'; createApp(App).mount('#app');" },
    { path: 'App.vue', content: app('Vue count') },
  ] });
  const base = '/projects/' + project.id;
  const state = await call('POST', base + '/states', { name: 'Preview work', owner: 'Fixture' });
  const statePath = base + '/states/' + state.id;
  const live = statePath + '/live-preview';
  const session = await call('POST', live, { revision: state.head });
  assert.equal(session.frame.revision, state.head);
  const control = base + '/live-sessions/' + session.id;
  const command = (revision, action) => call('POST', control, { revision, action });
  async function see(revision, expected) {
    let frame;
    for (let attempt = 0; attempt < 8; attempt++) {
      frame = await command(revision, { action: 'frame' });
      if (expected.test(frame.text)) return;
    }
    assert.match(frame.text, expected, JSON.stringify(frame.diagnostics));
  }
  await see(state.head, /Vue count 0/);
  await command(state.head, { action: 'click', x: 70, y: 30 });
  await see(state.head, /Vue count 1/);
  const changed = await call('PUT', statePath + '/file', { path: 'App.vue', content: app('Vue updated'), revision: state.head });
  const synced = await call('POST', control + '/sync', { previous: state.head, revision: changed.revision });
  assert.equal(synced.revision, changed.revision);
  await see(changed.revision, /Vue updated/);
  await call('DELETE', control);
  console.log('Offline gVisor rendered, interacted with, updated, and stopped a Vue single-file component at verified revisions.');
} finally {
  try { await api?.close(); } finally { broker.kill(); await rm(root, { force: true, recursive: true }); }
}
