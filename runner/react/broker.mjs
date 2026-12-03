// Dedicated loopback worker. Only the operator configures the image and the Docker capability.
import { createServer } from 'node:http';
import { execFile, spawn } from 'node:child_process';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
const exec = promisify(execFile);
const token = process.env.DUALSTATE_PREVIEW_TOKEN,
  image = process.env.DUALSTATE_PREVIEW_IMAGE;
if (!token || token.length < 32 || !/^sha256:[a-f0-9]{64}$/.test(image ?? ''))
  throw new Error('Configure preview token and immutable image ID');
const digest = (text) => createHash('sha256').update(text).digest();
let active = 0;
const server = createServer(async (req, res) => {
  function finish(status, body) {
    if (!res.destroyed) {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(body));
    }
  }
  if (
    req.url !== '/render' ||
    req.method !== 'POST' ||
    !timingSafeEqual(digest(req.headers.authorization ?? ''), digest('Bearer ' + token))
  )
    return finish(403, { error: 'Unauthorized' });
  if (active >= 2) return finish(429, { error: 'Preview worker busy' });
  active++;
  const name = 'dualstate-preview-' + randomUUID();
  let launched = false;
  const abort = new AbortController();
  const timer = setTimeout(() => {
    abort.abort();
    if (!req.complete) req.destroy();
  }, 30000);
  res.once('close', () => abort.abort());
  try {
    let count = 0;
    const archive = [];
    for await (const part of req) {
      count += part.length;
      if (count > 40 * 1024 * 1024) return finish(413, { error: 'Archive exceeds limit' });
      archive.push(part);
    }
    abort.signal.throwIfAborted();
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
        '--pids-limit=96',
        '--cpus=1',
        '--memory=768m',
        '--memory-swap=768m',
        '--ulimit',
        'nofile=1024:1024',
        '--log-driver=none',
        '--tmpfs',
        '/work:rw,nosuid,nodev,size=192m,uid=65532,gid=65532,mode=0700',
        '--tmpfs',
        '/tmp:rw,nosuid,nodev,noexec,size=16m,mode=1777',
        '--entrypoint=/bin/sh',
        '-i',
        image,
        '-c',
        'set -eu; mkdir /work/source; tar -xf - -C /work/source --no-same-owner --no-same-permissions; cd /work/source; exec node /opt/react/render.mjs',
      ],
      { stdio: ['pipe', 'pipe', 'ignore'], signal: abort.signal },
    );
    launched = true;
    const chunks = [];
    let size = 0;
    child.stdout.on('data', (part) => {
      size += part.length;
      if (size > 262144) abort.abort();
      else chunks.push(part);
    });
    child.stdin.on('error', () => {});
    const result = new Promise((resolve, reject) => child.once('close', resolve).once('error', reject));
    child.stdin.end(Buffer.concat(archive));
    const exit = await result;
    if (exit !== 0)
      return finish(422, {
        error: exit === 21 ? 'No supported React entry' : 'Component transform or rendering failed',
      });
    const { html, entry } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (typeof html !== 'string' || !['src/App.tsx', 'src/App.jsx', 'App.tsx', 'App.jsx'].includes(entry))
      throw new Error('Invalid render');
    finish(200, { html, entry });
  } catch {
    finish(abort.signal.aborted ? 504 : 422, {
      error: abort.signal.aborted
        ? 'Preview cancelled or limit reached'
        : 'Preview worker could not render this component',
    });
  } finally {
    clearTimeout(timer);
    if (launched) await exec('docker', ['rm', '-f', name], { timeout: 10000 }).catch(() => {});
    active--;
  }
});
server.requestTimeout = 15000;
server.listen(Number(process.env.DUALSTATE_PREVIEW_PORT ?? 3317), '127.0.0.1', () =>
  console.log('Listening ' + server.address().port),
);
