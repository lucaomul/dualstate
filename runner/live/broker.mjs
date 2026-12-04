// Operator service. The API has a scoped loopback credential and never receives a Docker socket.
import { createServer } from 'node:http';
import { spawn, execFile } from 'node:child_process';
import { randomUUID, createHash, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
const exec = promisify(execFile),
  sessions = new Map();
const image = process.env.DUALSTATE_LIVE_IMAGE,
  token = process.env.DUALSTATE_LIVE_TOKEN;
if (!/^sha256:[a-f0-9]{64}$/.test(image ?? '') || !token || token.length < 32)
  throw new Error('Configure a separate live preview token and immutable image ID');
const digest = (s) => createHash('sha256').update(s).digest();
async function close(s, reason = 'stopped') {
  if (!sessions.delete(s.id)) return;
  s.reject?.(new Error(reason));
  s.child.stdin.destroy();
  s.child.kill();
  await exec('docker', ['rm', '-f', s.name], { timeout: 8000 }).catch(() => {});
}
function allocate() {
  const id = randomUUID(),
    name = 'dualstate-live-' + id;
  const child = spawn(
    'docker',
    [
      'run',
      '--rm',
      '--name',
      name,
      '--runtime=runsc',
      '--pull=never',
      '--network=none',
      '--ipc=none',
      '--read-only',
      '--init',
      '--user=65532:65532',
      '--cap-drop=ALL',
      '--security-opt=no-new-privileges',
      '--pids-limit=192',
      '--cpus=1',
      '--memory=1280m',
      '--memory-swap=1280m',
      '--ulimit',
      'nofile=2048:2048',
      '--log-driver=none',
      '--tmpfs',
      '/work:rw,nosuid,nodev,size=256m,uid=65532,gid=65532,mode=0700',
      '--tmpfs',
      '/tmp:rw,nosuid,nodev,size=192m,mode=1777',
      '--entrypoint=/usr/bin/timeout',
      '-i',
      image,
      '-s',
      'KILL',
      '180',
      'node',
      '/opt/react/live.mjs',
    ],
    { stdio: ['pipe', 'pipe', 'ignore'] },
  );
  const s = { id, name, child, until: Date.now() + 180000, last: Date.now(), busy: false, resolve: null, reject: null };
  sessions.set(id, s);
  child.stdin.on('error', () => {});
  let buffer = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (data) => {
    buffer += data;
    if (buffer.length > 800000) {
      void close(s);
      return;
    }
    const end = buffer.indexOf('\n');
    if (end < 0) return;
    try {
      const msg = JSON.parse(buffer.slice(0, end));
      buffer = buffer.slice(end + 1);
      if (!s.resolve) throw new Error('Unexpected worker response');
      if (!msg.ok) {
        const codes = new Map([
          ['No supported HTML entry or default React App', 'missing_entry'],
          ['Vue profile requires a root index.html', 'missing_entry'],
          ['Vue profile is not installed', 'missing_profile'],
          ['Svelte profile is not installed', 'missing_profile'],
          ['Svelte profile requires a root index.html', 'missing_entry'],
        ]);
        const reason = codes.get(msg.error) ?? 'worker_failure';
        void close(s, reason);
        return;
      }
      s.resolve(msg.frame);
    } catch {
      void close(s);
    }
  });
  child.once('error', () => void close(s));
  child.once('exit', () => void close(s));
  return s;
}
async function request(s, action) {
  if (s.busy) throw new Error('busy');
  s.busy = true;
  s.last = Date.now();
  const timer = setTimeout(() => void close(s, 'operation_timeout'), action.action === 'start' ? 30000 : 12000);
  try {
    return await new Promise((resolve, reject) => {
      s.resolve = resolve;
      s.reject = reject;
      s.child.stdin.write(JSON.stringify(action) + '\n');
    });
  } finally {
    clearTimeout(timer);
    s.busy = false;
    s.resolve = null;
    s.reject = null;
  }
}
const collect = async (req, max) => {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > max) throw new Error('body');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
};
const server = createServer(async (req, res) => {
  function send(code, obj) {
    if (!res.destroyed) {
      res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(obj));
    }
  }
  if (!timingSafeEqual(digest(req.headers.authorization ?? ''), digest('Bearer ' + token)))
    return send(403, { error: 'Unauthorized' });
  const url = new URL(req.url, 'http://localhost'),
    parts = url.pathname.split('/'),
    id = parts[2];
  if (parts[1] !== 'sessions' || parts.length > 4) return send(404, { error: 'Unknown request' });
  let s = id ? sessions.get(id) : undefined;
  const creating = !id && req.method === 'POST';
  if (!creating && !s) return send(404, { error: 'Session expired' });
  if (!creating && req.method === 'DELETE') {
    await close(s);
    return send(200, { stopped: true });
  }
  if (req.method !== 'POST') return send(405, { error: 'Unsupported method' });
  let input;
  const bodyTimer = setTimeout(() => {
    if (!req.complete) req.destroy();
  }, 10000);
  try {
    if (creating || parts[3] === 'sync') {
      if (creating && sessions.size >= 2) return send(429, { error: 'Preview slots are busy' });
      const revision = url.searchParams.get('revision');
      if (!/^[a-f0-9]{40}$/.test(revision ?? '')) return send(400, { error: 'Invalid revision' });
      const encoded = (await collect(req, 40 * 1024 * 1024)).toString('base64');
      if (creating) {
        if (sessions.size >= 2) return send(429, { error: 'Preview slots are busy' });
        s = allocate();
      }
      input = { action: creating ? 'start' : 'sync', archive: encoded, revision };
    } else {
      input = JSON.parse((await collect(req, 4096)).toString('utf8'));
      if (!['frame', 'click', 'inspect', 'key', 'text', 'scroll', 'refresh', 'resize'].includes(input.action))
        return send(400, { error: 'Invalid browser input' });
    }
    const frame = await request(s, input);
    send(200, { id: s.id, expires: s.until, frame });
  } catch (error) {
    if (error.message === 'busy') return send(409, { code: 'busy' });
    if (error.message === 'operation_timeout') return send(504, { code: 'operation_timeout' });
    if (error.message === 'missing_entry') return send(422, { code: 'missing_entry' });
    if (error.message === 'missing_profile') return send(422, { code: 'missing_profile' });
    const code = creating ? 'startup_failed' : input?.action === 'sync' ? 'update_failed' : 'action_failed';
    return send(422, { code });
  } finally {
    clearTimeout(bodyTimer);
  }
});
setInterval(() => {
  for (const s of sessions.values())
    if (Date.now() > s.until || (!s.busy && Date.now() - s.last > 45000)) void close(s);
}, 5000).unref();
for (const sig of ['SIGINT', 'SIGTERM'])
  process.once(sig, async () => {
    server.close();
    await Promise.allSettled([...sessions.values()].map(close));
    process.exit(0);
  });
server.requestTimeout = 15000;
server.listen(Number(process.env.DUALSTATE_LIVE_PORT ?? 3318), '127.0.0.1', () =>
  console.log('Listening ' + server.address().port),
);
