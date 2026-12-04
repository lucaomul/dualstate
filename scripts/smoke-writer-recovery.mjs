import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import { workspaceGateway } from '../apps/api/src/workspace-gateway.ts';

const exec = promisify(execFile);
const cwd = new URL('../', import.meta.url);
const root = await mkdtemp(join(tmpdir(), 'ds-epoch-drill-'));
const token = randomBytes(32).toString('hex');
const firstCredential = randomBytes(32).toString('hex');
const nextCredential = randomBytes(32).toString('hex');
const children = new Set();
const fixtureEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('DUALSTATE_')));
const env = { ...fixtureEnv, DUALSTATE_DATA: root, DUALSTATE_TOKEN: token, DUALSTATE_HOST: '127.0.0.1',
  DUALSTATE_WORKSPACE_WRITER: '', DUALSTATE_AUTH_MODE: 'local' };

async function writer(epoch, credential, port = '0') {
  const child = spawn(process.execPath, ['apps/api/dist/server.js'], {
    cwd, env: { ...env, DUALSTATE_PORT: port, DUALSTATE_WRITER_EPOCH: String(epoch),
      DUALSTATE_WRITER_CREDENTIAL: credential }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.add(child);
  child.once('exit', () => children.delete(child));
  const stdout = createInterface({ input: child.stdout });
  let diagnostics = '';
  child.stderr.on('data', chunk => { diagnostics = (diagnostics + chunk).slice(-1800); });
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Writer did not start')), 8000);
    child.once('exit', () => { clearTimeout(timeout); reject(new Error(diagnostics || 'Writer exited before readiness')); });
    stdout.on('line', line => {
      if (!line.startsWith('DualState API listening at ')) return;
      clearTimeout(timeout);
      child.origin = line.slice('DualState API listening at '.length);
      resolve();
    });
  });
  return child;
}

async function stop(child, signal) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, 'exit');
  child.kill(signal);
  await exited;
}

async function activate(previous, next, credential) {
  await exec(process.execPath, ['apps/api/dist/writer-cli.js', 'activate', root, String(previous), String(next)],
    { cwd, env: { ...env, DUALSTATE_WRITER_CREDENTIAL: credential } });
}

let edge;
try {
  await activate(0, 1, firstCredential);
  const first = await writer(1, firstCredential);
  edge = workspaceGateway(first.origin);
  edge.listen(0, '127.0.0.1');
  await once(edge, 'listening');
  const origin = 'http://127.0.0.1:' + edge.address().port;
  async function send(method, path, payload, status = 200) {
    const response = await fetch(origin + '/api' + path, { method,
      headers: { authorization: 'Bearer ' + token, ...(payload && { 'content-type': 'application/json' }) },
      body: payload && JSON.stringify(payload),
    });
    const data = await response.json();
    assert.equal(response.status, status, JSON.stringify(data));
    return data;
  }
  const project = await send('POST', '/projects', { name: 'Writer recovery drill', files: [{ path: 'demo.ts', content: 'export const value = 1;' }] });
  const base = '/projects/' + project.id;
  const state = await send('POST', base + '/states', { name: 'Durable state', owner: 'Fixture' });
  const path = base + '/states/' + state.id + '/file';
  const committed = await send('PUT', path, { path: 'demo.ts', revision: state.head, content: 'export const value = 2;' });
  await assert.rejects(activate(1, 2, nextCredential), /workspace is in use/);
  await stop(first, 'SIGKILL');
  await send('GET', '/health', undefined, 502);
  await activate(1, 2, nextCredential);
  await assert.rejects(writer(1, firstCredential), /writer epoch is stale/);
  await assert.rejects(writer(2, firstCredential), /credential does not match/);
  await writer(2, nextCredential, new URL(first.origin).port);
  const recovered = await send('GET', path + '?path=demo.ts');
  assert.equal(recovered.revision, committed.revision);
  await send('PUT', path, { path: 'demo.ts', revision: state.head, content: 'export const value = 3;' }, 409);
  assert.equal((await send('GET', '/operations')).writerEpoch, 2);
  console.log('Replaced a terminated writer, rejected stale startup and edits, and preserved the committed revision through the same edge.');
} finally {
  if (edge) { edge.close(); edge.closeAllConnections(); }
  await Promise.all([...children].map(child => stop(child, 'SIGTERM')));
  await rm(root, { force: true, recursive: true });
}
