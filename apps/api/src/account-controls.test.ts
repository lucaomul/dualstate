import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { afterEach, expect, it, vi } from 'vitest';
import { AccountStore, accountIdentity, personalScope } from './account-store.ts';
import { createApi } from './server.ts';
import { SupabaseAuth } from './supabase-auth.ts';

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const dispose of cleanup.splice(0).reverse()) await dispose();
});
async function fixture(hosted = false) {
  const root = await mkdtemp(join(tmpdir(), 'dualstate-account-'));
  const admin = randomBytes(32).toString('hex'),
    issuer = 'https://issuer.example.test/auth/v1';
  const pair = await generateKeyPair('ES256'),
    jwk = { ...(await exportJWK(pair.publicKey)), kid: 'one', alg: 'ES256' };
  const supabase = new SupabaseAuth({ issuer, audience: 'authenticated', administrators: [] }, async () =>
    Response.json({ keys: [jwk] }),
  );
  const options = {
    root,
    ...(hosted ? { supabase } : { token: admin }),
    builderKey: randomBytes(32).toString('base64'),
  };
  let api = await createApi(options);
  cleanup.push(async () => {
    await api.close();
    await rm(root, { recursive: true, force: true });
  });
  function sql(file: string) {
    return new DatabaseSync(join(root, file + '.sqlite'));
  }
  async function call(
    token: string,
    method: 'POST' | 'GET' | 'PUT' | 'DELETE' | 'PATCH',
    path: string,
    payload?: object,
    status = 200,
  ) {
    const res = await api.inject({
      method,
      url: '/api' + path,
      headers: { authorization: 'Bearer ' + token },
      payload,
    });
    expect(res.statusCode, res.body).toBe(status);
    return res.json();
  }
  async function people() {
    const project = (await call(admin, 'POST', '/projects', { name: 'Shared repository' })).id;
    const add = (name: string) =>
      call(admin, 'POST', '/projects/' + project + '/members', { name, role: 'contributor' });
    return { project, a: await add('Ari'), b: await add('Bo'), c: await add('Cam') };
  }
  const sign = (sub: string) =>
    new SignJWT({ role: 'authenticated' })
      .setIssuer(issuer)
      .setAudience('authenticated')
      .setSubject(sub)
      .setProtectedHeader({ alg: 'ES256', kid: 'one' })
      .setExpirationTime('5m')
      .sign(pair.privateKey);
  return {
    sql,
    call,
    people,
    sign,
    admin,
    issuer,
    async restart() {
      await api.close();
      api = await createApi(options);
    },
  };
}

it('requires a named member, enforces unique versioned handles and scopes the export to the caller', async () => {
  const { call, people, admin } = await fixture();
  const { project, a, b } = await people();
  await call('', 'GET', '/account', undefined, 401);
  await call(admin, 'GET', '/account', undefined, 403);
  const original = await call(a.token, 'GET', '/account');
  expect(original).toMatchObject({ version: 0, handle: null, id: a.member.id });
  const put = { name: 'Ari Lee', handle: 'Ari_Lee', version: 0 };
  expect(await call(a.token, 'PUT', '/account', put)).toMatchObject({
    handle: 'ari_lee',
    name: 'Ari Lee',
    version: 1,
  });
  await call(a.token, 'PUT', '/account', { ...put, handle: 'ariana' }, 409);
  await call(b.token, 'PUT', '/account', put, 409);
  await call(b.token, 'PUT', '/account', { ...put, handle: 'admin' }, 400);
  await call(b.token, 'PUT', '/account', { ...put, id: a.member.id }, 400);
  await call(a.token, 'POST', '/pip/memories', { note: 'Prefer small reviews', source: 'Personal setting' });
  await call(a.token, 'PUT', '/projects/' + project + '/pip/briefing/policy', { start: 21, end: 6, snooze: 0 });
  expect((await call(b.token, 'GET', '/account/export?actor=' + a.member.id)).briefingPreferences).toEqual([]);
  const mine = await call(a.token, 'GET', '/account/export');
  expect(mine.briefingPreferences).toEqual([{ project, start: 21, end: 6, snooze: 0 }]);
  expect(mine.profile.handle).toBe('ari_lee');
  expect(mine.projectGrants).toEqual([{ project, role: 'contributor' }]);
  expect(mine.personalMemories.map((m: { note: string }) => m.note)).toEqual(['Prefer small reviews']);
  expect((await call(b.token, 'GET', '/account/export')).personalMemories).toEqual([]);
  expect(JSON.stringify(mine)).not.toContain(a.token);
  const dir = await call(b.token, 'GET', '/projects/' + project + '/spaces/people');
  expect(dir).toContainEqual({ id: a.member.id, name: 'Ari Lee', handle: 'ari_lee' });
});

it('requires two parties for ownership, permits cancellation and immediately removes the former owner’s authority', async () => {
  const { call, people, sql } = await fixture();
  const { a, b, c } = await people();
  const org = '/organizations/' + (await call(a.token, 'POST', '/organizations', { name: 'Collective' })).id;
  for (const other of [b, c]) {
    const { code } = await call(a.token, 'POST', org + '/invitations');
    await call(other.token, 'POST', '/organizations/join', { code });
  }
  await call(a.token, 'POST', '/account/closure', undefined, 409);
  const path = org + '/ownership',
    recipient = b.member.id;
  await call(c.token, 'POST', path, { recipient }, 403);
  const first = await call(a.token, 'POST', path, { recipient });
  expect((await call(c.token, 'GET', org)).transfer).toBeNull();
  await call(c.token, 'POST', path + '/' + first.id + '/accept', { confirm: true }, 404);
  await call(b.token, 'DELETE', path + '/' + first.id);
  await call(b.token, 'POST', path + '/' + first.id + '/accept', { confirm: true }, 404);
  const expired = await call(a.token, 'POST', path, { recipient });
  const db = sql('access');
  db.prepare('UPDATE org_transfers SET expires=0 WHERE id=?').run(expired.id);
  db.close();
  await call(b.token, 'POST', path + '/' + expired.id + '/accept', { confirm: true }, 404);
  const connections = sql('installations');
  const bind = () =>
    connections
      .prepare('INSERT INTO github_bindings VALUES(?,?,?,?,?,?)')
      .run(org.split('/').pop()!, 201, '2', 'fixture-org', a.member.id, new Date().toISOString());
  const disconnect = () => connections.prepare('DELETE FROM github_bindings WHERE installation=201').run();
  bind();
  await call(a.token, 'POST', path, { recipient }, 409);
  disconnect();
  const current = await call(a.token, 'POST', path, { recipient });
  expect((await call(b.token, 'GET', '/account/export')).ownershipTransfers).toEqual([
    expect.objectContaining({ org: org.split('/').pop(), direction: 'incoming' }),
  ]);
  expect((await call(c.token, 'GET', '/account/export')).ownershipTransfers).toEqual([]);
  bind();
  await call(b.token, 'POST', path + '/' + current.id + '/accept', { confirm: true }, 409);
  disconnect();
  connections.close();
  await call(b.token, 'POST', path + '/' + current.id + '/accept', { confirm: false }, 400);
  expect(await call(b.token, 'POST', path + '/' + current.id + '/accept', { confirm: true })).toEqual({
    owner: recipient,
  });
  await call(b.token, 'POST', path + '/' + current.id + '/accept', { confirm: true }, 404);
  await call(a.token, 'POST', org + '/invitations', undefined, 403);
  await call(b.token, 'POST', org + '/invitations');
  expect((await call(a.token, 'GET', '/account')).ownsOrganization).toBe(false);
});

it('revokes local access and erases private storage while preserving a teammate’s record', async () => {
  const { call, people, sql, restart } = await fixture();
  const { a, b, project } = await people();
  for (const user of [a, b])
    await call(user.token, 'POST', '/pip/memories', { note: 'Personal review preference', source: 'Me' });
  await call(a.token, 'PUT', '/builder/usage', { maximum: 3 });
  const db = sql('builder');
  await call(a.token, 'PUT', '/account/presence-visibility', { mode: 'hidden' });
  await call(b.token, 'PUT', '/account/presence-visibility', { mode: 'online' });
  const owner = accountIdentity(a.member.id);
  db.prepare('INSERT INTO credentials VALUES(?,?,?)').run(owner, 'openai', 'test-ciphertext');
  db.prepare('INSERT INTO rooms VALUES(?,?,?,?,?,?,?)').run(
    randomUUID(),
    project,
    'state',
    'rev',
    a.member.id,
    'assistant',
    'My conversation',
  );
  expect((await call(a.token, 'GET', '/account/export')).builder.connectedProviders).toEqual(['openai']);
  expect(JSON.stringify(await call(a.token, 'GET', '/account/export'))).not.toContain('test-ciphertext');
  const first = await call(a.token, 'POST', '/account/closure');
  const second = await call(a.token, 'POST', '/account/closure');
  await call(a.token, 'DELETE', '/account', { ...first, confirmation: 'CLOSE' }, 400);
  await call(a.token, 'DELETE', '/account', { challenge: first.challenge, confirmation: 'CLOSE' }, 409);
  await call(b.token, 'DELETE', '/account', { challenge: second.challenge, confirmation: 'CLOSE' }, 409);
  expect(
    await call(a.token, 'DELETE', '/account', { challenge: second.challenge, confirmation: 'CLOSE' }),
  ).toMatchObject({ closed: true, cleanupPending: false,erasure:{local:'complete',upstream:'not_applicable'} });
  await call(a.token, 'GET', '/account/export', undefined, 401);
  for (const table of ['rooms', 'credentials', 'request_limits'])
    expect(db.prepare('SELECT count(*) n FROM ' + table).get()?.n).toBe(0);
  db.close();
  await restart();
  await call(a.token, 'GET', '/account', undefined, 401);
  expect((await call(b.token, 'GET', '/account/export')).personalMemories).toHaveLength(1);
  const privacy = sql('collaboration');
  expect(privacy.prepare('SELECT actor,mode FROM presence_privacy').all()).toEqual([{ actor: b.member.id, mode: 'online' }]);
  privacy.close();
  const access = sql('access');
  expect(access.prepare('SELECT scope FROM closed_identities').all()).toEqual([{ scope: personalScope(owner) }]);
  expect(access.prepare('SELECT * FROM account_cleanup').all()).toEqual([]);
  access.close();
});

it('retries private erasure on restart and denies new signed sessions for a closed hosted identity', async () => {
  const { call, sign, sql, restart, issuer } = await fixture(true);
  const sub = randomUUID(),
    token = await sign(sub);
  const member = await call(token, 'PUT', '/account', { name: 'Dee', handle: 'dee', version: 0 });
  await call(token, 'POST', '/pip/memories', { note: 'Personal memory', source: 'Member' });
  // Simulate a power loss after access revocation committed, before private stores were purged.
  const db = sql('access'),
    store = new AccountStore(db),
    identity = accountIdentity(member.id, { issuer, subject: sub });
  store.close(member.id, identity);
  expect(() =>
    store.drain(() => {
      throw Error('temporary storage failure');
    }),
  ).toThrow();
  expect(db.prepare('SELECT * FROM account_cleanup').all().length).toBeGreaterThan(0);
  db.close();
  await restart();
  await call(await sign(sub), 'GET', '/projects', undefined, 401);
  expect((await call(await sign(randomUUID()), 'GET', '/account')).version).toBe(0);
  const companion = sql('companion');
  expect(companion.prepare('SELECT * FROM memories').all()).toEqual([]);
  companion.close();
  const ledger = sql('access');
  expect(ledger.prepare('SELECT * FROM account_cleanup').all()).toEqual([]);
  ledger.close();
});

it('exports every private conversation page without another owner or revoked project granting access',async()=>{
 const {call,people,sql,restart}=await fixture();const {a,b,project}=await people();const db=sql('builder');
 const room=randomUUID();db.prepare('INSERT INTO rooms VALUES(?,?,?,?,?,?,?)').run(room,project,'state','revision',a.member.id,'assistant','Private export');
 const insert=db.prepare('INSERT INTO messages(room,actor,name,role,text,revision,status) VALUES(?,?,?,?,?,?,?)');
 for(let i=0;i<5;i++)insert.run(room,a.member.id,'Author','user','Private '+i,'revision','complete');
 const messages=db.prepare('SELECT id FROM messages WHERE room=? ORDER BY id').all(room);
 db.prepare('INSERT INTO builder_attempts VALUES(?,?,?,?,?)').run(messages[1].id,messages[0].id,'controlled-model',1,1);
 db.prepare('INSERT INTO builder_failures VALUES(?,?)').run(messages[1].id,'stale_revision');
 db.prepare('INSERT INTO builder_change_scopes VALUES(?,?)').run(messages[1].id,JSON.stringify(['src/api.ts']));
 db.close();await restart();
 await call(a.token,'GET','/operations/account-deletions',undefined,403);
 await call(a.token,'GET','/operations/account-deletions/'+room,undefined,403);
 const route='/projects/'+project+'/spaces/'+room+'/export';
 const first=await call(a.token,'GET',route);expect(first.items).toHaveLength(4);expect(first.items[1].attempt).toMatchObject({model:'controlled-model',draft:1,impact:1,failure:'stale_revision',paths:JSON.stringify(['src/api.ts'])});expect(first.next).toBeGreaterThan(0);
 const second=await call(a.token,'GET',route+'?after='+first.next);expect(second.items.map((row:{text:string})=>row.text)).toEqual(['Private 4']);expect(second.next).toBeNull();
 await call(b.token,'GET',route,undefined,404);
 await call(a.token,'GET',route+'?limit=100',undefined,400);
 expect(JSON.stringify(first)).not.toContain('cipher');
});

it('exports usage beyond the summary limit without another account’s receipts or credentials',async()=>{
 const {call,people,sql,restart}=await fixture();const {a,b}=await people();const db=sql('builder');
 const insert=db.prepare('INSERT INTO provider_usage VALUES(?,?,?,?,?,?,?)');
 const ids=[];for(let i=0;i<55;i++){const id=randomUUID();ids.push(id);insert.run(id,accountIdentity(a.member.id),new Date().toISOString().slice(0,10),'openai','complete',10,20);}
 insert.run(randomUUID(),accountIdentity(b.member.id),new Date().toISOString().slice(0,10),'xai','failed',2,0);db.close();
 const url='/builder/usage/export';let page=await call(a.token,'GET',url+'?limit=20');const result=[...page.items];
 await restart();while(page.next){page=await call(a.token,'GET',url+'?after='+page.next);result.push(...page.items);}
 expect(result.map((row:{id:string})=>row.id)).toEqual(ids.sort());expect((await call(b.token,'GET',url)).items).toHaveLength(1);
 expect(JSON.stringify(result)).not.toMatch(/owner|cipher|authorization/);
 await call(a.token,'GET',url+'?after=invalid',undefined,400);await call(a.token,'GET',url+'?limit=21',undefined,400);
});

it('discovers and exports more than 100 authorized private rooms with bound restart-safe index cursors',async()=>{
 const {call,people,sql,restart,admin}=await fixture();const {a,b,project}=await people();const projects=[project];
 for(let i=0;i<2;i++){const p=await call(admin,'POST','/projects',{name:'Export '+i});projects.push(p.id);await call(admin,'PATCH','/projects/'+p.id+'/members/'+a.member.id,{role:'reader'});}
 const db=sql('builder'),insert=db.prepare('INSERT INTO rooms VALUES(?,?,?,?,?,?,?)'),ids=[];
 for(const p of projects)for(let i=0;i<40;i++){const id=randomUUID();ids.push(id);insert.run(id,p,'state','revision',a.member.id,'assistant','Private');}
 insert.run(randomUUID(),project,'state','revision',b.member.id,'assistant','Other owner');insert.run(randomUUID(),project,'state','revision',a.member.id,'direct','Shared');
 const inaccessible=await call(admin,'POST','/projects',{name:'Other tenant'});insert.run(randomUUID(),inaccessible.id,'state','revision',a.member.id,'assistant','Inaccessible');db.close();
 const manifest=await call(a.token,'GET','/account/export/manifest');expect(manifest.completion).toBe('partial');expect(manifest.collections.map((r:{id:string})=>r.id)).toContain('provider-usage');expect((await call(a.token,'GET','/account/export')).manifest).toBe('/api/account/export/manifest');
 const url='/account/export/conversations';const first=await call(a.token,'GET',url+'?limit=20');expect(first.items).toHaveLength(20);expect(first.next).toBeTruthy();
 await call(b.token,'GET',url+'?cursor='+first.next,undefined,400);await call(a.token,'GET',url+'?cursor='+first.next+'x',undefined,400);await call(a.token,'GET',url+'?cursor='+first.next+'&limit=19',undefined,400);
 await call(a.token,'GET','/account/export/projects?cursor='+first.next,undefined,400);
 const clock=vi.spyOn(Date,'now').mockReturnValue(Date.now()+3600001);try{await call(a.token,'GET',url+'?cursor='+first.next,undefined,400);}finally{clock.mockRestore();}
 await restart();const result=[...first.items];let cursor=first.next;while(cursor){const page=await call(a.token,'GET',url+'?cursor='+cursor);result.push(...page.items);cursor=page.next;}
 expect(result.map((r:{id:string})=>r.id)).toEqual(ids.sort());expect(JSON.stringify(result)).not.toMatch(/cipher|secret|grant_json/);
 await call(admin,'PATCH','/projects/'+projects[1]+'/members/'+a.member.id,{role:null});const page=await call(a.token,'GET',url+'?cursor='+first.next);expect(page.items.every((r:{project:string})=>r.project!==projects[1])).toBe(true);
 const index=await call(a.token,'GET','/account/export/projects');expect(index.items.map((r:{project:string})=>r.project)).not.toContain(projects[1]);
 const challenge=await call(a.token,'POST','/account/closure');await call(a.token,'DELETE','/account',{challenge:challenge.challenge,confirmation:'CLOSE'});await call(a.token,'GET',url+'?cursor='+first.next,undefined,401);
});

it('exports retained personal Pip responses and memory audit without other users or projects',async()=>{
 const {call,people,sql,restart,admin}=await fixture();const {a,b,project}=await people();const db=sql('pip');
 const insert=db.prepare('INSERT INTO pip_responses VALUES(?,?,?,?)'),history=db.prepare('INSERT INTO pip_history(project,actor,entity,action,at) VALUES(?,?,?,?,?)');
 for(let i=0;i<45;i++){insert.run(project,a.member.id,String(i).padStart(3,'0'),'acknowledged');history.run(project,a.member.id,'finding-'+i,'acknowledged','2026-01-01');}
 insert.run(project,b.member.id,'other','dismissed');insert.run(randomUUID(),a.member.id,'other-tenant','dismissed');history.run(project,b.member.id,'other-user','dismissed','now');history.run(project,a.member.id,'shared-work','task_created','now');db.close();
 const url='/projects/'+project+'/pip/responses/export',first=await call(a.token,'GET',url+'?limit=20');await restart();let cursor=first.next;const result=[...first.items];while(cursor){const page=await call(a.token,'GET',url+'?cursor='+cursor);result.push(...page.items);cursor=page.next;}expect(result).toHaveLength(45);expect(result.map((r:{finding:string})=>r.finding)).not.toContain('other');
 await call(b.token,'GET',url+'?cursor='+first.next,undefined,400);await call(a.token,'GET',url+'?cursor='+first.next+'bad',undefined,400);
 await call(a.token,'GET','/projects/'+project+'/pip/history/export?cursor='+first.next,undefined,400);
 let page=await call(a.token,'GET','/projects/'+project+'/pip/history/export');const audit=[...page.items];while(page.next){page=await call(a.token,'GET','/projects/'+project+'/pip/history/export?cursor='+page.next);audit.push(...page.items);}expect(audit).toHaveLength(45);expect(audit.some((r:{entity:string})=>r.entity==='shared-work')).toBe(false);
 for(let i=0;i<3;i++)await call(a.token,'POST','/pip/memories',{note:'Private note '+i,source:'Me'});await call(b.token,'POST','/pip/memories',{note:'Other memory',source:'Other'});
 const memory=await call(a.token,'GET','/account/export/memory-history?limit=2');expect(memory.items).toHaveLength(2);expect(memory.next).toBeTruthy();expect((await call(a.token,'GET','/account/export/memory-history?cursor='+memory.next)).items).toHaveLength(1);await call(b.token,'GET','/account/export/memory-history?cursor='+memory.next,undefined,400);
 await call(admin,'PATCH','/projects/'+project+'/members/'+a.member.id,{role:null});await call(a.token,'GET',url+'?cursor='+first.next,undefined,404);
});

it('exports durable application evidence read-only with explicit incomplete, rejection and generation states',async()=>{
 const {call,people,sql,restart,admin}=await fixture();const {a,b,project}=await people();const state=await call(a.token,'POST','/projects/'+project+'/states',{name:'Applications',owner:'Ari'});
 const room=randomUUID(),db=sql('builder');db.prepare('INSERT INTO rooms VALUES(?,?,?,?,?,?,?)').run(room,project,state.id,state.head,a.member.id,'assistant','Evidence');
 const ids=[];for(const status of ['applied','draft','rejected','interrupted','applied'])ids.push(Number(db.prepare('INSERT INTO messages(room,actor,name,role,text,revision,status) VALUES(?,?,?,?,?,?,?)').run(room,a.member.id,'Builder','assistant','hidden prompt must not appear',state.head,status).lastInsertRowid));db.close();
 const workspace=sql('workspace'),receipt={state:state.id,base:state.head,revision:state.head,actor:a.member.id,acceptedAt:new Date().toISOString(),files:[{kind:'update',path:'src/api.ts'}]};
 const insert=workspace.prepare('INSERT INTO builder_applications VALUES(?,?,?,?,?)');insert.run(project,state.id,room+'-'+ids[0],JSON.stringify(receipt),1);insert.run(project,state.id,room+'-'+ids[1],JSON.stringify(receipt),0);
 const snapshot=workspace.prepare('SELECT * FROM builder_applications ORDER BY proposal').all();
 const url='/account/export/builder-applications',first=await call(a.token,'GET',url+'?limit=2');expect(first.items.map((row:{application:{status:string}})=>row.application.status)).toEqual(['completed','recorded_incomplete']);expect(first.items[1].application.recovery).toBe('requires_explicit_validation');
 await call(b.token,'GET',url+'?cursor='+first.next,undefined,400);await call(a.token,'GET',url+'?cursor='+first.next+'bad',undefined,400);await call(a.token,'GET','/account/export/conversations?cursor='+first.next,undefined,400);
 expect(JSON.stringify(first)).not.toMatch(/hidden prompt|credentials|grant_json/);await restart();
 const second=await call(a.token,'GET',url+'?cursor='+first.next);expect(second.items[0]).toMatchObject({proposalStatus:'rejected',application:{status:'not_recorded'}});expect(second.items[1]).toMatchObject({proposalStatus:'interrupted',interruptedStage:'builder_generation'});
 const third=await call(a.token,'GET',url+'?cursor='+second.next);expect(third.items[0]).toMatchObject({proposalStatus:'applied',application:{status:'not_recorded'}});expect(third.next).toBeNull();
 const transcript=await call(a.token,'GET','/projects/'+project+'/spaces/'+room+'/export');expect(transcript.items[1].application.status).toBe('recorded_incomplete');
 expect(workspace.prepare('SELECT * FROM builder_applications ORDER BY proposal').all()).toEqual(snapshot);expect((await call(a.token,'GET','/projects/'+project)).states.find((row:{id:string})=>row.id===state.id).head).toBe(state.head);
 workspace.prepare('UPDATE builder_applications SET receipt=? WHERE proposal=?').run(JSON.stringify({...receipt,actor:b.member.id}),room+'-'+ids[0]);await call(a.token,'GET',url,undefined,409);
 workspace.prepare('UPDATE builder_applications SET receipt=? WHERE proposal=?').run('{bad',room+'-'+ids[0]);await call(a.token,'GET',url,undefined,409);
 workspace.prepare('UPDATE builder_applications SET receipt=? WHERE proposal=?').run(JSON.stringify(receipt),room+'-'+ids[0]);
 await call(admin,'PATCH','/projects/'+project+'/members/'+a.member.id,{role:null});await call(a.token,'GET','/projects/'+project+'/spaces/'+room+'/export',undefined,404);expect((await call(a.token,'GET',url+'?cursor='+first.next)).items).toEqual([]);workspace.close();
});

it('exports only own authored shared messages with current audience and project access',async()=>{
 const {call,people,sql,restart,admin}=await fixture();const {a,b,c,project}=await people();const db=sql('builder');
 const rooms:string[]=[];for(const kind of ['discussion','direct','assistant','direct']){const id=randomUUID();rooms.push(id);db.prepare('INSERT INTO rooms VALUES(?,?,?,?,?,?,?)').run(id,project,'state','revision',kind==='direct'?b.member.id:a.member.id,kind,kind);}
 db.prepare('INSERT INTO direct_recipients VALUES(?,?)').run(rooms[1],a.member.id);db.prepare('INSERT INTO direct_recipients VALUES(?,?)').run(rooms[3],c.member.id);
 const insert=db.prepare('INSERT INTO messages(room,actor,name,role,text,revision,status) VALUES(?,?,?,?,?,?,?)');
 for(let i=0;i<25;i++)insert.run(rooms[i%2],a.member.id,'Author','user','Own message '+i,'revision','complete');
 insert.run(rooms[0],b.member.id,'Other','user','Other author','revision','complete');insert.run(rooms[0],a.member.id,'AI','assistant','Not human authored','revision','complete');insert.run(rooms[2],a.member.id,'Author','user','Private assistant','revision','complete');insert.run(rooms[3],a.member.id,'Author','user','Former direct audience','revision','complete');db.close();
 const url='/account/export/authored-messages',first=await call(a.token,'GET',url+'?limit=20');expect(first.items).toHaveLength(20);await call(b.token,'GET',url+'?cursor='+first.next,undefined,400);await call(a.token,'GET',url+'?cursor='+first.next+'bad',undefined,400);
 await restart();const next=await call(a.token,'GET',url+'?cursor='+first.next);expect(next.items).toHaveLength(5);expect(next.next).toBeNull();expect([...first.items,...next.items].every((row:{text:string})=>row.text.startsWith('Own message'))).toBe(true);
 // Retaining authorship does not grant access after removal from a direct conversation's audience.
 const changed=sql('builder');changed.prepare('UPDATE direct_recipients SET actor=? WHERE room=?').run(c.member.id,rooms[1]);changed.close();
 expect((await call(a.token,'GET',url)).items.every((row:{room:string})=>row.room===rooms[0])).toBe(true);
 await call(admin,'PATCH','/projects/'+project+'/members/'+a.member.id,{role:null});expect((await call(a.token,'GET',url+'?cursor='+first.next)).items).toEqual([]);
});

it('journals actual application completion, idempotent replay, rejection and interrupted preparation',async()=>{
 const {call,people,sql,restart}=await fixture();const {a,b,project}=await people();const state=await call(a.token,'POST','/projects/'+project+'/states',{name:'Journal',owner:'Ari'});
 const room=randomUUID(),db=sql('builder');db.prepare('INSERT INTO rooms VALUES(?,?,?,?,?,?,?)').run(room,project,state.id,state.head,a.member.id,'assistant','Journal');
 const text=JSON.stringify({changes:[{kind:'add',path:'new.ts',content:'export const value=1;'}]});
 const insert=db.prepare('INSERT INTO messages(room,actor,name,role,text,revision,status) VALUES(?,?,?,?,?,?,?)');
 const message=Number(insert.run(room,a.member.id,'Builder','assistant',text,state.head,'draft').lastInsertRowid);db.prepare('INSERT INTO builder_change_scopes VALUES(?,?)').run(message,JSON.stringify(['new.ts']));
 const second=Number(insert.run(room,a.member.id,'Builder','assistant',text,state.head,'draft').lastInsertRowid);db.prepare('INSERT INTO builder_change_scopes VALUES(?,?)').run(second,JSON.stringify(['new.ts']));db.close();
 const base='/projects/'+project+'/spaces/'+room+'/proposals/';const applied=await call(a.token,'POST',base+message+'/apply',{revision:state.head,confirm:true});await call(a.token,'POST',base+message+'/apply',{revision:state.head,confirm:true});await call(a.token,'POST',base+second+'/apply',{revision:state.head,confirm:true},409);
 const url=base+message+'/applications/export',first=await call(a.token,'GET',url+'?limit=1');expect(first.items[0]).toMatchObject({status:'completed',replayed:0,application:{receipt:{revision:applied.revision}}});
 await call(b.token,'GET',url+'?cursor='+first.next,undefined,404);await call(a.token,'GET',url+'?cursor='+first.next+'bad',undefined,400);
 expect((await call(a.token,'GET',base+second+'/applications/export')).items[0].status).toBe('rejected');
 const workspace=sql('workspace');workspace.prepare("INSERT INTO builder_application_journal(project,state,proposal,actor,base,status,receipt,started) VALUES(?,?,?,?,?,'running',?,?)").run(project,state.id,room+'-'+message,a.member.id,state.head,JSON.stringify(applied.receipt),Date.now());workspace.close();await restart();
 const next=await call(a.token,'GET',url+'?cursor='+first.next);expect(next.items[0]).toMatchObject({status:'completed',replayed:1});
 const last=await call(a.token,'GET',url+'?cursor='+next.next);expect(last.items[0]).toMatchObject({status:'interrupted',application:{status:'recorded_incomplete',recovery:'requires_explicit_validation'}});
 const after=sql('workspace');expect(after.prepare('SELECT status FROM builder_application_journal ORDER BY id DESC LIMIT 1').get()?.status).toBe('interrupted');after.close();
});

it('exports own organization posts and reviews with live membership, team and project fences',async()=>{
 const {call,people,sql,restart,admin}=await fixture();const {a,b,project}=await people();
 const org='/organizations/'+(await call(b.token,'POST','/organizations',{name:'Export org'})).id;
 const invitation=await call(b.token,'POST',org+'/invitations');await call(a.token,'POST','/organizations/join',{code:invitation.code});
 const team=(await call(b.token,'POST',org+'/teams',{name:'Restricted'})).id;await call(b.token,'PUT',org+'/teams/'+team+'/members',{actor:a.member.id,enabled:true});
 const foreign='/organizations/'+(await call(b.token,'POST','/organizations',{name:'Unrelated org'})).id;
 const access=sql('access'),post=access.prepare('INSERT INTO channel_posts(org,channel,parent,nonce,author,name,at,updated,title,text,mention) VALUES(?,?,NULL,?,?,?,?,?,?,?,NULL)');
 const orgId=org.split('/').at(-1)!,foreignId=foreign.split('/').at(-1)!;
 for(let i=0;i<25;i++)post.run(orgId,i<20?'general':team,randomUUID(),a.member.id,'Author',Date.now(),Date.now(),'Own title','Own post '+i);
 post.run(orgId,'general',randomUUID(),b.member.id,'Other',Date.now(),Date.now(),'Other title','Other body');post.run(foreignId,'general',randomUUID(),a.member.id,'Author',Date.now(),Date.now(),'Forbidden','Other tenant');
 const url='/account/export/organization-posts',first=await call(a.token,'GET',url+'?limit=20');expect(first.items).toHaveLength(20);expect(first.next).toBeTruthy();await call(b.token,'GET',url+'?cursor='+first.next,undefined,400);await call(a.token,'GET',url+'?cursor='+first.next+'bad',undefined,400);
 const clock=vi.spyOn(Date,'now').mockReturnValue(Date.now()+3600001);try{await call(a.token,'GET',url+'?cursor='+first.next,undefined,400);}finally{clock.mockRestore();}
 await restart();expect((await call(a.token,'GET',url+'?cursor='+first.next)).items).toHaveLength(5);
 await call(b.token,'PUT',org+'/teams/'+team+'/members',{actor:a.member.id,enabled:false});expect((await call(a.token,'GET',url+'?cursor='+first.next)).items).toEqual([]);
 // The organization owner is not implicitly a member of its restricted team.
 post.run(orgId,team,randomUUID(),b.member.id,'Owner',Date.now(),Date.now(),'Owner post','Not authorized');expect((await call(b.token,'GET',url)).items.every((r:{channel:string})=>r.channel==='general')).toBe(true);
 const {Organizations}=await import('./organizations.ts');const orgs=new Organizations(access);orgs.configureSeatLimit(()=>1);expect(orgs.exportAuthoredPosts(a.member.id,0,20).items).toEqual([]);access.close();
 const state=await call(a.token,'POST','/projects/'+project+'/states',{name:'Review export',owner:'Ari'});await call(a.token,'PUT','/projects/'+project+'/states/'+state.id+'/file',{path:'export.txt',revision:state.head,content:'Review export fixture'});const report=await call(a.token,'POST','/projects/'+project+'/integrations',{states:[state.id]});
 const workspace=sql('workspace'),row=workspace.prepare('SELECT report FROM integrations WHERE id=?').get(report.id)!,data=JSON.parse(String(row.report));
 data.notes=Array.from({length:25},(_,i)=>({text:'Own note '+i,at:new Date().toISOString(),actor:{id:a.member.id,name:'Author'},report:report.id,revision:state.head}));data.notes.push({text:'Other author',at:'now',actor:{id:b.member.id,name:'Other'}});data.reviews=[{decision:'looks_good',at:new Date().toISOString(),revision:state.head,actor:{id:a.member.id,name:'Author'}},{decision:'needs_changes',at:'now',revision:state.head,actor:{id:b.member.id,name:'Other'}}];
 workspace.prepare('UPDATE integrations SET report=? WHERE id=?').run(JSON.stringify(data),report.id);workspace.close();
 const reviewUrl='/account/export/reviews',reviews=await call(a.token,'GET',reviewUrl+'?limit=20');expect(reviews.items).toHaveLength(20);await call(b.token,'GET',reviewUrl+'?cursor='+reviews.next,undefined,400);await call(a.token,'GET',reviewUrl+'?cursor='+reviews.next+'bad',undefined,400);await call(a.token,'GET',url+'?cursor='+reviews.next,undefined,400);
 await restart();const rest=await call(a.token,'GET',reviewUrl+'?cursor='+reviews.next);expect(rest.items).toHaveLength(6);expect([...reviews.items,...rest.items].some((r:{text:string})=>r.text==='Other author')).toBe(false);expect(rest.items.find((r:{kind:string})=>r.kind==='review').decision).toBe('looks_good');expect(JSON.stringify(reviews)).not.toMatch(/credentials|grant_json|needs_changes/);
 await call(admin,'PATCH','/projects/'+project+'/members/'+a.member.id,{role:null});expect((await call(a.token,'GET',reviewUrl+'?cursor='+reviews.next)).items).toEqual([]);
 await call(b.token,'DELETE',org+'/members/'+a.member.id);expect((await call(a.token,'GET',url)).items).toEqual([]);
 const challenge=await call(a.token,'POST','/account/closure');await call(a.token,'DELETE','/account',{challenge:challenge.challenge,confirmation:'CLOSE'});await call(a.token,'GET',url,undefined,401);await call(a.token,'GET',reviewUrl,undefined,401);
});
