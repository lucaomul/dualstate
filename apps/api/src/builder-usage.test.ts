import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApi } from './server.ts';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { BuilderUsage } from './builder-usage.ts';

it('shares a daily organization quota across Builder credentials and rolls back failed reservations', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const usage = new BuilderUsage(db);
    const budget = { organization: 'organization', limit: 1 };
    db.exec('BEGIN IMMEDIATE');
    usage.reserve('first', 'openai', 100, budget);
    db.exec('ROLLBACK');
    expect(usage.organizationUsed(budget.organization)).toBe(0);
    db.exec('BEGIN IMMEDIATE');
    usage.reserve('first', 'openai', 100, budget);
    db.exec('COMMIT');
    expect(() => usage.reserve('second', 'xai', 100, budget)).toThrow('organization daily Builder');
    usage.reserve('second', 'xai', 100, { organization: 'other', limit: 1 });
    db.prepare('DELETE FROM provider_usage WHERE owner=?').run('first');
    expect(usage.organizationUsed(budget.organization)).toBe(1);
  } finally { db.close(); }
});

it('retains actor-private counts and explicitly marks missing failure and cancellation receipts', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const ledger = new BuilderUsage(db);
    const id = ledger.reserve('one','openai',42);
    const receipt = {source:'chat.completions.usage' as const,inputTokens:10,outputTokens:4};
    ledger.finish(id,'complete',20,receipt);
    for (const status of ['failed','cancelled']) ledger.finish(ledger.reserve('two','gemini',9),status,0);
    expect(ledger.current('one').history).toEqual([expect.objectContaining({id,usage:receipt})]);
    expect(ledger.current('two').history.map(row => row.usage)).toEqual([null,null]);
    db.prepare('DELETE FROM provider_usage WHERE owner=?').run('one');
    expect(db.prepare('SELECT * FROM provider_receipts').all()).toEqual([]);
  } finally { db.close(); }
});

it('records terminal SSE evidence in the caller’s private request history through the Builder routes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ds-usage-receipts-'));
  const admin = randomBytes(32).toString('hex');
  let outcome: 'complete' | 'failed' | 'pending' = 'complete';
  const api = await createApi({
    root, token: admin, builderKey: randomBytes(32).toString('base64'),
    providerTransport: async (url, init) => {
      if (String(url).endsWith('/models')) return Response.json({data:[{id:'controlled'}]});
      if (outcome === 'failed') return new Response(null, {status:429});
      const text = 'data: {"choices":[{"delta":{"content":"Review"}}]}\n\n';
      if (outcome === 'pending') return new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(text));
          init?.signal?.addEventListener('abort', () => controller.error(new Error('cancelled')), {once:true});
        },
      }));
      return new Response(text + 'data: {"choices":[],"usage":{"prompt_tokens":12,"completion_tokens":3}}\n\ndata: [DONE]\n\n');
    },
  });
  async function call(token: string, method: 'GET' | 'POST' | 'PUT', path: string, payload?: object) {
    const reply = await api.inject({method, url:'/api'+path, headers:{authorization:'Bearer '+token}, payload});
    expect(reply.statusCode, reply.body).toBe(200);
    return reply.json();
  }
  try {
    const project = await call(admin,'POST','/projects',{name:'Usage evidence'});
    const base = '/projects/'+project.id;
    const add = async (name: string) => (await call(admin,'POST',base+'/members',{name,role:'contributor'})).token;
    const owner = await add('Owner'), peer = await add('Peer');
    const state = await call(owner,'POST',base+'/states',{name:'Draft',owner:'Owner'});
    const room = await call(owner,'POST',base+'/spaces',{state:state.id,revision:state.head,title:'Review',kind:'assistant'});
    const path = base+'/spaces/'+room.id;
    const key = randomBytes(24).toString('hex');
    await call(owner,'PUT','/builder/providers/openai',{key});
    const send = () => call(owner,'POST',path+'/messages',{text:'Review',provider:'openai',model:'controlled'});
    const latest = async () => (await call(owner,'GET','/builder/usage')).history[0];
    await send();
    await expect.poll(latest).toMatchObject({status:'complete',provider:'openai',usage:{source:'chat.completions.usage',inputTokens:12,outputTokens:3}});
    outcome = 'failed';
    await send();
    await expect.poll(latest).toMatchObject({status:'failed',usage:null});
    outcome = 'pending';
    await send();
    await expect.poll(async () => (await call(owner,'GET',path)).messages.at(-1)?.text).toBe('Review');
    await call(owner,'POST',path+'/cancel');
    await expect.poll(latest).toMatchObject({status:'cancelled',usage:null});
    expect((await call(peer,'GET','/builder/usage')).history).toEqual([]);
    const ledger = await call(owner,'GET','/builder/usage');
    expect(ledger.history).toHaveLength(3);
    expect(JSON.stringify(ledger)).not.toContain(key);
  } finally { await api.close(); await rm(root,{recursive:true,force:true}); }
});
