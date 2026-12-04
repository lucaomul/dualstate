import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { expect, it } from 'vitest';
import { createApi } from './server.ts';
import { workspaceGateway } from './workspace-gateway.ts';

it('coordinates writes and membership revocation across two serving instances', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ds-edges-'));
  const token = 'gateway-workspace-integration-fixture';
  let brokerActions = 0;
  const broker = createServer((request, response) => {
    request.resume();
    const url = new URL(request.url!, 'http://127.0.0.1');
    if (request.method === 'DELETE') {
      response.writeHead(502).end('{}');
    } else if (url.pathname === '/sessions') {
      response.end(JSON.stringify({ id: randomUUID(), expires: Date.now() + 60_000, frame: {
        revision: url.searchParams.get('revision'), location: null, update: 'initial',
        width: 800, height: 600, image: '/9j/AAAA', diagnostics: [], text: 'Controlled frame',
      } }));
    } else {
      brokerActions++;
      response.end('{}');
    }
  });
  broker.listen(0, '127.0.0.1');
  await once(broker, 'listening');
  const options = { root, token, liveBroker: { token: randomUUID(), port: (broker.address() as AddressInfo).port } };
  let api = await createApi(options);
  const writer = await api.listen({ host: '127.0.0.1', port: 0 });
  const edges = [workspaceGateway(writer), workspaceGateway(writer)];
  try {
    const origins = await Promise.all(edges.map(async edge => {
      edge.listen(0, '127.0.0.1');
      await once(edge, 'listening');
      return 'http://127.0.0.1:' + (edge.address() as AddressInfo).port;
    }));
    function call(edge: number, path: string, method = 'GET', payload?: unknown, key = token) {
      return fetch(origins[edge] + '/api' + path, { method,
        headers: { authorization: 'Bearer ' + key, ...(payload ? { 'content-type': 'application/json' } : {}) },
        body: payload ? JSON.stringify(payload) : undefined,
      });
    }
    const projectResult = await call(0, '/projects', 'POST', { name: 'Gateway coordination', files: [{ path: 'index.ts', content: 'export const x = 1;' }] });
    expect(projectResult.status).toBe(200);
    const project = await projectResult.json();
    const base = '/projects/' + project.id;
    const grant = await (await call(1, base + '/members', 'POST', { name: 'Fixture contributor', role: 'contributor' })).json();
    const state = await (await call(0, base + '/states', 'POST', { name: 'Shared state', owner: 'Fixture contributor' }, grant.token)).json();
    const path = base + '/states/' + state.id + '/file';
    const stream = await fetch(origins[1] + '/api/events', {
      headers: { authorization: 'Bearer ' + grant.token }, signal: AbortSignal.timeout(10_000),
    });
    const lineage = stream.headers.get('x-dualstate-event-lineage');
    expect(lineage).toMatch(/^[a-f0-9]{32}$/);
    const reader = stream.body!.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toContain(': connected');

    const writes = await Promise.all([0, 1].map(edge => call(edge, path, 'PUT', {
      path: 'index.ts', revision: state.head, content: 'export const x = ' + (edge + 2) + ';',
    }, grant.token)));
    expect(writes.map(r => r.status).sort()).toEqual([200, 409]);
    const committed = new TextDecoder().decode((await reader.read()).value);
    expect(committed).toContain('data: workspace');
    const cursor = /^id: (\d+)$/m.exec(committed)?.[1];
    expect(cursor).toBeTruthy();
    await reader.cancel();
    const good = await writes.find(r => r.ok)!.json();
    const read = await call(0, path + '?path=index.ts', 'GET', undefined, grant.token);
    expect(await read.json()).toMatchObject({ revision: good.revision });
    const doc = base + '/states/' + state.id + '/collaboration/document';
    expect((await call(0, doc, 'POST', { path: 'index.ts' }, grant.token)).status).toBe(200);
    const jobs = base + '/pip/jobs';
    const job = await call(1, jobs, 'POST', { state: state.id, revision: good.revision, delaySeconds: 30 }, grant.token);
    expect(job.status).toBe(200);
    const jobPath = jobs + '/' + (await job.json()).id;
    expect((await call(0, jobPath, 'PATCH', { paused: true }, grant.token)).status).toBe(200);
    const start = base + '/states/' + state.id + '/live-preview';
    const preview = await call(0, start, 'POST', { revision: good.revision }, grant.token);
    expect(preview.status).toBe(200);
    const session = base + '/live-sessions/' + (await preview.json()).id;
    expect((await call(1, start, 'POST', { revision: good.revision }, grant.token)).status).toBe(200);
    expect((await call(1, start, 'POST', { revision: good.revision }, grant.token)).status).toBe(429);
    expect((await call(1, '/operations', 'GET', undefined, grant.token)).status).toBe(403);
    const activeResponse = await fetch(origins[0] + '/api/events', {
      headers: { authorization: 'Bearer ' + grant.token }, signal: AbortSignal.timeout(6000),
    });
    const activeStream = activeResponse.body!.getReader();
    expect((await activeStream.read()).done).toBe(false);
    expect((await call(1, base + '/members/' + grant.member.id, 'PATCH', { role: null })).status).toBe(200);
    expect((await activeStream.read()).done).toBe(true);
    expect((await call(0, doc, 'PUT', { path: 'index.ts', known: 0, client: randomUUID() }, grant.token)).status).toBe(404);
    expect((await call(1, jobPath, 'PATCH', { paused: false }, grant.token)).status).toBe(404);
    expect((await call(1, session, 'POST', { revision: good.revision, action: { action: 'frame' } }, grant.token)).status).toBe(404);
    expect(brokerActions).toBe(0);
    expect((await call(0, path + '?path=index.ts', 'GET', undefined, grant.token)).status).toBe(404);
    expect((await call(1, path, 'PUT', { path: 'index.ts', revision: good.revision, content: 'denied' }, grant.token)).status).toBe(404);
    await expect.poll(async () => (await (await call(0, '/operations')).json()).liveSandbox, { timeout: 3500 })
      .toMatchObject({ active: 0, capacityRejected: 1, cleanupFailures: 2 });
    await api.close();
    expect((await call(0, '/health')).status).toBe(502);
    api = await createApi(options);
    await api.listen({ host: '127.0.0.1', port: Number(new URL(writer).port) });
    expect((await call(1, path + '?path=index.ts', 'GET', undefined, grant.token)).status).toBe(404);
    async function replay(edge: number, actor: string) {
      return fetch(origins[edge] + '/api/events', { headers: { authorization: 'Bearer ' + actor, 'Last-Event-ID': cursor!, 'x-dualstate-event-lineage': lineage! },
        signal: AbortSignal.timeout(6000) });
    }
    const excluded = await replay(1, grant.token);
    expect(excluded.status).toBe(403);
    await excluded.body?.cancel();
    for (const edge of [0, 1]) {
      const connectionResponse = await replay(edge, token);
      expect(connectionResponse.headers.get('x-dualstate-event-lineage')).toBe(lineage);
      const connection = connectionResponse.body!.getReader();
      let replayed = '';
      for (let index = 0; index < 3 && !replayed.includes('data: workspace'); index++)
        replayed += new TextDecoder().decode((await connection.read()).value);
      expect(replayed).toMatch(/id: \d+\nevent: reset\ndata: workspace/);
      expect(replayed).not.toContain('id: ' + cursor + '\n');
      await connection.cancel();
    }
    const recovered = await call(0, path + '?path=index.ts');
    expect(await recovered.json()).toMatchObject({ revision: good.revision });

  } finally {
    for (const edge of edges) { edge.close(); edge.closeAllConnections(); }
    broker.close();
    broker.closeAllConnections();
    await api.close();
    await rm(root, { force: true, recursive: true });
  }
}, 20_000);
