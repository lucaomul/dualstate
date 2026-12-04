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
const svelte = process.argv.includes('--svelte');
const framework = svelte ? 'Svelte' : 'Vue';
const filename = svelte ? 'Counter.svelte' : 'App.vue';
const entry = svelte
  ? "import { mount } from 'svelte'; import App from './App.svelte'; mount(App, {target:document.getElementById('app')});"
  : "import { createApp } from 'vue'; import App from './App.vue'; createApp(App).mount('#app');";
const app = label => svelte ? `<script>
  let { counter } = $props();
  let network = $state('pending');
  fetch('https://fixture.invalid').then(() => network = 'allowed', () => network = 'blocked');
</script>
<button onclick={() => counter.count++}>${label} {counter.count}</button><p>{network}</p>
<style>button{position:absolute;top:0;left:0;width:180px;height:80px}p{position:absolute;top:90px}</style>` : `<script setup>import { ref } from 'vue'; const count = ref(0);</script>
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
  const manifest = { path: 'package.json', content: JSON.stringify({ dependencies: svelte ? { svelte: '5.60.2' } : { vue: '3.5.39' }, devDependencies: { vite: '8.4.1' } }) };
  const broken = await call('POST', '/projects', { name: 'Missing ' + framework + ' entry', files: [manifest] });
  await call('POST', '/projects/' + broken.id + '/states/stable/live-preview', { revision: broken.stable }, 422);
  const project = await call('POST', '/projects', { name: framework + ' preview fixture', files: [
    manifest,
    { path: 'index.html', content: '<div id="app"></div><script type="module" src="/main.js"></script>' },
    { path: 'main.js', content: entry },
    ...(svelte ? [{ path: 'App.svelte', content: '<script>import Counter from "./Counter.svelte"; let counter = $state({count:0});</script><Counter {counter}/>' }] : []),
    { path: filename, content: app(framework + ' count') },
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
  await see(state.head, new RegExp(framework + ' count 0'));
  if (svelte) await see(state.head, /blocked/);
  else {
    const hit = await command(state.head, { action: 'inspect', x: 70, y: 30 });
    assert.equal(hit.source?.path, filename);
    assert.equal(hit.source?.revision, state.head);
    assert.equal(hit.source?.line, 2);
  }
  await command(state.head, { action: 'click', x: 70, y: 30 });
  await see(state.head, new RegExp(framework + ' count 1'));
  const changed = await call('PUT', statePath + '/file', { path: filename, content: app(framework + ' updated'), revision: state.head });
  const synced = await call('POST', control + '/sync', { previous: state.head, revision: changed.revision });
  assert.equal(synced.revision, changed.revision);
  assert.equal(synced.update, 'vite-hmr');
  await see(changed.revision, new RegExp(framework + ' updated 1'));
  await command(changed.revision, { action: 'frame' });
  assert.equal((await call('GET', base)).stable, project.stable);
  {
    const invalid = await call('PUT', statePath + '/file', { path: filename, content: svelte ? '<button>{broken</button>' : '<template><button>Broken</template>', revision: changed.revision });
    const brokenFrame = await call('POST', control + '/sync', { previous: changed.revision, revision: invalid.revision });
    assert.equal(brokenFrame.revision, invalid.revision);
    const compilerError = svelte ? /expected|unexpected|invalid|unclosed|unterminated|js_parse_error/i : /element|syntax|tag|compile/i;
    assert.ok(brokenFrame.diagnostics.some(text => compilerError.test(text)), JSON.stringify(brokenFrame.diagnostics));
    await call('DELETE', control);
    const fixed = await call('PUT', statePath + '/file', { path: filename, content: app(framework + ' restarted'), revision: invalid.revision });
    const restarted = await call('POST', live, { revision: fixed.revision });
    assert.equal(restarted.frame.revision, fixed.revision);
    const actual = await call('POST', base + '/live-sessions/' + restarted.id, { revision: fixed.revision, action: { action: 'frame' } });
    assert.match(actual.text, new RegExp(framework + ' restarted 0'));
    if (svelte) {
      assert.match(actual.text, /blocked/);
      assert.deepEqual(actual.diagnostics.filter(text => text !== 'Failed to load resource: net::ERR_FAILED'), []);
      const edit = await call('PUT', statePath + '/file', { path: 'index.html', content: '<p>Reloaded shell</p><div id="app"></div><script type="module" src="/main.js"></script>', revision: fixed.revision });
      const fallback = await call('POST', base + '/live-sessions/' + restarted.id + '/sync', {previous: fixed.revision, revision: edit.revision});
      assert.equal(fallback.update, 'reload');
      assert.equal(fallback.revision, edit.revision);
      const frame = await call('POST', base + '/live-sessions/' + restarted.id, {revision:edit.revision, action:{action:'frame'}});
      assert.match(frame.text, /Reloaded shell/);
    } else assert.deepEqual(actual.diagnostics, []);
    assert.equal((await call('GET', base)).stable, project.stable);
    await call('DELETE', base + '/live-sessions/' + restarted.id);

  }
  console.log('Offline gVisor rendered, interacted with, updated, and stopped a ' + framework + ' single-file component at verified revisions.');
} finally {
  try { await api?.close(); } finally { broker.kill(); await rm(root, { force: true, recursive: true }); }
}
