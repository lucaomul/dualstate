import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { createApi } from './server.ts';
import { PreviewStartBudget } from './preview-budget.ts';

it('isolates organization and standalone counters and resets them on the next UTC day', () => {
  const db = new DatabaseSync(':memory:');
  let time = Date.UTC(2026, 0, 1, 23, 59, 59);
  try {
    const budget = new PreviewStartBudget(db, () => time);
    budget.admit('first', 'company', 1);
    expect(() => budget.admit('second', 'company', 1)).toThrow('limit reached');
    budget.admit('second', 'other', 1);
    budget.admit('company', undefined, 1);
    time += 1000;
    budget.admit('second', 'company', 1);
    expect(db.prepare('SELECT count(*) n FROM live_preview_starts').get()?.n).toBe(1);
  } finally {
    db.close();
  }
});

it('enforces a shared organization limit across concurrent project starts, a worker failure and API restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dualstate-preview-budget-'));
  const token = randomBytes(32).toString('hex');
  let dispatches = 0;
  const broker = createServer((req, res) => {
    dispatches++;
    req.resume();
    res.writeHead(503).end();
  });
  await new Promise<void>(resolve => broker.listen(0, '127.0.0.1', resolve));
  const address = broker.address();
  if (!address || typeof address === 'string') throw new Error('Expected TCP port');
  const options = { root, token, liveBroker: { port: address.port, token: randomBytes(32).toString('hex') }, liveStartsPerDay: 1 };
  let api = await createApi(options);
  async function create(url: string, name: string) {
    const response = await api.inject({ method: 'POST', url: '/api' + url, headers: {authorization: 'Bearer ' + token}, payload: {name} });
    expect(response.statusCode, response.body).toBe(200);
    return response.json<{id: string; stable: string}>();
  }
  function start(p: {id: string; stable: string}, revision = p.stable) {
    return api.inject({ method: 'POST', url: '/api/projects/' + p.id + '/states/stable/live-preview', headers: {authorization: 'Bearer ' + token}, payload: {revision} });
  }
  try {
    const org = await create('/organizations', 'Platform');
    const path = '/organizations/' + org.id + '/projects';
    const a = await create(path, 'First');
    const b = await create(path, 'Second');
    expect((await start(a, 'a'.repeat(40))).statusCode).toBe(409);
    const results = await Promise.all([start(a), start(b)]);
    expect(results.map(r => r.statusCode).sort()).toEqual([429, 503]);
    expect(dispatches).toBe(1);
    await api.close();
    api = await createApi(options);
    expect((await start(b)).statusCode).toBe(429);
    const independent = await create('/projects', 'Standalone');
    expect((await start(independent)).statusCode).toBe(503);
    expect(dispatches).toBe(2);
  } finally {
    await api.close();
    await new Promise<void>(resolve => broker.close(() => resolve()));
    await rm(root, {recursive: true, force: true});
  }
});

it('reports allowlisted live-preview failures without forwarding worker text', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dualstate-preview-failure-'));
  const token = randomBytes(32).toString('hex');
  let status = 504;
  let code = 'operation_timeout';
  const broker = createServer((req, res) => {
    req.resume();
    res.writeHead(status, {'Content-Type':'application/json'}).end(JSON.stringify({code, error:'arbitrary worker detail'}));
  });
  await new Promise<void>(resolve => broker.listen(0, '127.0.0.1', resolve));
  const address = broker.address();
  if (!address || typeof address === 'string') throw new Error('Expected TCP port');
  const api = await createApi({ root, token, liveBroker: {port: address.port, token: randomBytes(32).toString('hex')} });
  const headers = { authorization: 'Bearer ' + token };
  try {
    const {id, stable} = (await api.inject({method:'POST',url:'/api/projects',headers,payload:{name:'Worker failures'}})).json();
    const start = () => api.inject({method:'POST',url:'/api/projects/'+id+'/states/stable/live-preview',headers,payload:{revision:stable}});
    const expired = await start();
    expect(expired.statusCode).toBe(504);
    expect(expired.json().message).toContain('timed out');
    status = 422;
    code = 'missing_entry';
    expect((await start()).json().message).toContain('no supported HTML entry');
    code = 'arbitrary worker detail';
    expect((await start()).json()).toEqual({message:'Browser build or action failed'});
  } finally {
    await api.close();
    await new Promise<void>(resolve => broker.close(() => resolve()));
    await rm(root,{recursive:true,force:true});
  }
});
