import { cp, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
const base = process.argv[2] ?? 'dualstate-react:local';
if (!/^[a-z0-9][a-z0-9./:_-]*$/.test(base)) throw new Error('Supply a trusted local React renderer image tag');
const dir = await mkdtemp(join(tmpdir(), 'dualstate-live-image-'));
try {
  await cp('node_modules/typescript', join(dir, 'typescript'), { recursive: true });
  await cp('node_modules/playwright-core', join(dir, 'playwright-core'), { recursive: true });
  await cp('runner/live/live.mjs', join(dir, 'live.mjs'));
  await cp('runner/live/Dockerfile', join(dir, 'Dockerfile'));
  execFileSync('docker', ['build', '--pull=false', '--build-arg', 'BASE=' + base, '-t', 'dualstate-live:local', dir], {
    stdio: 'inherit',
  });
} finally {
  await rm(dir, { recursive: true, force: true });
}
