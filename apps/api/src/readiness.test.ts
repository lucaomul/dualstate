import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { WorkspaceReadiness, readinessOptions } from './readiness.ts';
import { createApi } from './server.ts';

it('separates public readiness from liveness and scopes workspace diagnostics', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ds-readiness-'));
  const token = randomBytes(32).toString('hex');
  const runner = { token: randomBytes(32).toString('hex'), profile: 'sha256:' + 'a'.repeat(64) };
  const api = await createApi({ root, token, runner, readiness: { runnerMaxAgeMs: 2000 } });
  try {
    expect((await api.inject('/api/health')).json()).toEqual({ status: 'ok' });
    const waiting = await api.inject('/api/ready');
    expect(waiting.statusCode).toBe(503);
    expect(waiting.json()).toEqual({ status: 'not_ready' });
    expect(waiting.headers['retry-after']).toBe('5');
    expect((await api.inject('/api/operations/readiness')).statusCode).toBe(401);
    const headers = { authorization: 'Bearer ' + token };
    expect((await api.inject({ url: '/api/operations/readiness', headers })).json()).toMatchObject({ reasons: ['runner_stale'] });
    const claim = await api.inject({ method: 'POST', url: '/api/runner/claim', payload: { profile: runner.profile },
      headers: { authorization: 'Bearer ' + runner.token } });
    expect(claim.statusCode).toBe(200);
    expect((await api.inject('/api/ready')).json()).toEqual({ status: 'ready' });
    const operations = await api.inject({ url: '/api/operations', headers });
    expect(operations.headers['cache-control']).toBe('no-store');
    expect(operations.json()).toMatchObject({
      readiness: { status: 'ready', reasons: [] },
      writer: { mode: 'local', credentialBound: false },
      liveSandbox: { configured: false, active: 0, limit: 2, cleanupFailures: 0 },
      runnerQueue: { expiredLeases: 0, oldestQueuedMs: null, retainedRetries: 0, activeArchiveRequests: 0 },
      workspaceEvents: { replayLag: 0 },
    });
    expect(operations.body).not.toContain(runner.token);
  } finally { await api.close(); await rm(root, { force: true, recursive: true }); }
});

it('reports storage, database and expired worker problems and refuses readiness during drain', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ds-readiness-storage-'));
  const clock = () => Date.parse('2026-01-01T00:01:00Z');
  const readiness = new WorkspaceReadiness(root, readinessOptions.parse({ minFreeBytes: Number.MAX_SAFE_INTEGER, runnerMaxAgeMs: 1000 }),
    () => { throw new Error('test database unavailable'); }, () => '2026-01-01T00:00:00Z', clock);
  try {
    expect(await readiness.status()).toMatchObject({ status: 'not_ready', reasons: ['low_disk', 'database_unavailable', 'runner_stale'] });
    readiness.stop();
    expect(await readiness.status()).toEqual({ status: 'not_ready', reasons: ['draining'], freeBytes: null });
    const missing = new WorkspaceReadiness(join(root, 'missing'), readinessOptions.parse(undefined), () => {}, () => null);
    expect(await missing.status()).toEqual({ status: 'not_ready', reasons: ['storage_unavailable'], freeBytes: null });
  } finally { await rm(root, { force: true, recursive: true }); }
});
