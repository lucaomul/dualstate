import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { expect, it } from 'vitest';
import * as Y from 'yjs';
import type { Integration, Project, SharedDocument, SourceFile, State, WorkspaceAccess, WorkspaceMember } from '../../../packages/shared/src/index.ts';
import { createApi } from './server.ts';
import { SupabaseAuth } from './supabase-auth.ts';

const issuer = 'https://auth.example.test/auth/v1';
const legacy = 'local-admin-token-in-migration-fixture';
const file = { path: 'example.ts' };
const initial = 'export const original = 1;\n';
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'dualstate-supabase-'));
  const key = await generateKeyPair('ES256');
  const jwk = { ...(await exportJWK(key.publicKey)), alg: 'ES256', kid: 'active' };
  const adminUser = randomUUID();
  const supabase = new SupabaseAuth({ issuer, audience: 'authenticated', administrators: [adminUser] }, async input => {
    expect(String(input)).toBe(issuer + '/.well-known/jwks.json');
    return Response.json({ keys: [jwk] });
  });
  const sign = (subject = randomUUID(), seconds = 120) => new SignJWT({
    role: 'authenticated', is_anonymous: false, user_metadata: { name: 'Untrusted profile', admin: true },
  }).setIssuer(issuer).setAudience('authenticated').setSubject(subject)
    .setExpirationTime(Math.floor(Date.now() / 1000) + seconds).setProtectedHeader({ alg: 'ES256', kid: 'active' }).sign(key.privateKey);
  const admin = await sign(adminUser);
  const api = await createApi({ root, supabase });
  const raw = (method: Method, path: string, token?: string, payload?: object) => api.inject({
    method, url: '/api' + path,
    headers: token ? { authorization: 'Bearer ' + token, 'x-user-id': adminUser, 'x-user-role': 'admin' } : {},
    payload,
  });
  async function response<T>(method: Method, path: string, token: string, payload?: object, status = 200): Promise<T> {
    const result = await raw(method, path, token, payload);
    expect(result.statusCode, result.body).toBe(status);
    return result.json<T>();
  }
  async function add(project: string, role: 'reader' | 'contributor' | 'maintainer', name: string) {
    const subject = randomUUID();
    const provisioned = await response<{ member: WorkspaceMember; token?: string }>('POST', project + '/members', admin, { name, role, subject });
    expect(provisioned.token).toBeUndefined();
    return { subject, token: await sign(subject), member: provisioned.member };
  }
  return { root, api, admin, sign, raw, response, add,
    close: async () => { await api.close(); await rm(root, { force: true, recursive: true }); } };
}

it('keeps identity separate from rights, scopes private projects, and revokes Supabase membership immediately', async () => {
  const f = await fixture();
  try {
    expect((await f.raw('GET', '/access/session')).statusCode).toBe(401);
    expect((await f.raw('GET', '/access/session', legacy)).statusCode).toBe(401);
    const outsider = await f.sign();
    const identity = await f.response<WorkspaceAccess>('GET', '/access/session', outsider);
    expect(identity).toMatchObject({ admin: false, roles: {}, actor: { name: 'Workspace member' } });
    expect(await f.response('GET', '/projects', outsider)).toEqual([]);
    expect((await f.raw('GET', '/events', outsider)).statusCode).toBe(403);
    expect((await f.raw('POST', '/projects', outsider, { name: 'Blocked' })).statusCode).toBe(403);

    const a = await f.response<Project>('POST', '/projects', f.admin, { name: 'Private A', files: [{ ...file, content: initial }] });
    const b = await f.response<Project>('POST', '/projects', f.admin, { name: 'Private B', files: [{ path: 'index.html', content: '<p>Private</p>' }] });
    const pa = '/projects/' + a.id, pb = '/projects/' + b.id;
    const reader = await f.add(pa, 'reader', 'Reader A');
    const other = await f.add(pb, 'contributor', 'Editor B');
    const state = await f.response<State>('POST', pa + '/states', f.admin, { name: 'A feature', owner: 'Admin' });
    const edit = pa + '/states/' + state.id + '/file';
    expect((await f.raw('PUT', edit, reader.token, { ...file, content: 'export const attempt = 2;', revision: state.head })).statusCode).toBe(403);
    expect((await f.raw('GET', '/projects/not-a-uuid', reader.token)).statusCode).toBe(404);
    expect((await f.raw('GET', '/projects/not-a-uuid', f.admin)).statusCode).toBe(400);
    expect((await f.raw('GET', pb + '/states/stable/application-preview?revision=' + b.stable, reader.token)).statusCode).toBe(404);
    expect((await f.raw('GET', pa + '/states/' + state.id + '/collaboration/document?path=example.ts', other.token)).statusCode).toBe(404);
    expect((await f.raw('POST', pa + '/states', other.token, { name: 'Blocked', owner: 'Other' })).statusCode).toBe(404);
    expect((await f.raw('PATCH', pa + '/members/' + reader.member.id, reader.token, { role: 'maintainer' })).statusCode).toBe(403);
    expect((await f.raw('PUT', '/access/members/' + reader.member.id + '/identity', reader.token, { subject: other.subject })).statusCode).toBe(403);

    const invite = await f.response<{ code: string }>('POST', pb + '/invitations', f.admin, { name: 'Reader joins B', role: 'reader' });
    expect((await f.raw('POST', '/access/invitations/accept', undefined, { code: invite.code })).statusCode).toBe(401);
    expect(await f.response('POST', '/access/invitations/accept', reader.token, { code: invite.code })).toEqual({ project: b.id });
    expect((await f.raw('POST', '/access/invitations/accept', reader.token, { code: invite.code })).statusCode).toBe(404);
    expect((await f.response<Project[]>('GET', '/projects', reader.token)).map(project => project.id)).toEqual([b.id,a.id]);
    await f.response('PATCH', pa + '/members/' + reader.member.id, f.admin, { role: null });
    expect((await f.raw('GET', edit + '?path=example.ts', reader.token)).statusCode).toBe(404);
    await f.response('DELETE','/access/members/' + reader.member.id + '/identity',f.admin);
    expect(await f.response('GET', '/projects', reader.token)).toEqual([]);
    expect((await f.raw('POST','/access/members/' + reader.member.id + '/rotate',f.admin)).statusCode).toBe(409);
  } finally { await f.close(); }
}, 30_000);

it('preserves local member IDs and grants when an operator links an existing workspace to Supabase', async () => {
  const f = await fixture();
  try {
    await f.api.close();
    const local = await createApi({ root: f.root, token: legacy });
    const injectLocal = (method: 'POST', url: string, payload: object) =>
      local.inject({ method, url: '/api' + url, headers: { authorization: 'Bearer ' + legacy }, payload });
    let project: Project;
    let member: { member: WorkspaceMember; token: string };
    try {
      project = (await injectLocal('POST','/projects',{name:'Before switch'})).json();
      member = (await injectLocal('POST','/projects/' + project.id + '/members',{name:'Existing owner',role:'maintainer'})).json();
    } finally { await local.close(); }
    const subject = randomUUID();
    const user = await f.sign(subject);
    const adminSubject = randomUUID();
    const jwt = await generateKeyPair('ES256');
    const jwk = { ...(await exportJWK(jwt.publicKey)), alg:'ES256', kid:'migration' };
    const mode = new SupabaseAuth({issuer,audience:'authenticated',administrators:[adminSubject]},async()=>Response.json({keys:[jwk]}));
    await expect(createApi({root:f.root, token:legacy, supabase:mode})).rejects.toThrow('Local administrator tokens');
    const switched = await createApi({ root:f.root, supabase:mode });
    const sign = (sub:string)=>new SignJWT({role:'authenticated'}).setSubject(sub).setIssuer(issuer).setAudience('authenticated')
      .setExpirationTime('1m').setProtectedHeader({alg:'ES256',kid:'migration'}).sign(jwt.privateKey);
    const extAdmin=await sign(adminSubject);
    const credential=await sign(subject);
    const call=(method:Method,path:string,token:string,payload?:object)=>switched.inject({ method,url:'/api'+path,headers:{authorization:'Bearer '+token},payload });
    try {
      expect((await call('GET','/projects',user)).statusCode).toBe(401);
      expect((await call('GET','/projects',member.token)).statusCode).toBe(401);
      expect((await call('GET','/projects',credential)).json()).toEqual([]);
      const link='/access/members/'+member.member.id+'/identity';
      expect((await call('PUT',link,extAdmin,{subject})).statusCode).toBe(200);
      expect((await call('PUT',link,extAdmin,{subject:randomUUID()})).statusCode).toBe(409);
      const session=(await call('GET','/access/session',credential)).json<WorkspaceAccess>();
      expect(session.actor.id).toBe(member.member.id);
      expect(session.roles).toEqual({[project.id]:'maintainer'});
      expect((await call('GET','/projects',credential)).json<Project[]>()[0].id).toBe(project.id);
    } finally { await switched.close(); }
  } finally { await rm(f.root,{recursive:true,force:true}); }
}, 30_000);

it('converges two authenticated text clients, then rejects their expired or revoked sessions', async () => {
  const f = await fixture();
  const left = new Y.Doc(), right = new Y.Doc(), merged = new Y.Doc();
  try {
    const project = await f.response<Project>('POST','/projects',f.admin,{name:'Shared work',files:[{...file,content:initial}]});
    const p = '/projects/' + project.id;
    const alice = await f.add(p,'contributor','Avery');
    const bob = await f.add(p,'contributor','Blair');
    const state = await f.response<State>('POST',p+'/states',alice.token,{name:'Work',owner:'Avery'});
    const room = p+'/states/'+state.id+'/collaboration/document';
    const opened = await f.response<SharedDocument>('POST',room,alice.token,file);
    for(const doc of [left,right]) Y.applyUpdate(doc,Buffer.from(opened.update!,'base64'));
    const vector = Y.encodeStateVector(left);
    left.getText('source').insert(0,'// Avery\n');
    right.getText('source').insert(0,'// Blair\n');
    const update=(doc:Y.Doc)=>({...file, known:opened.version, client:randomUUID(),
      update:Buffer.from(Y.encodeStateAsUpdate(doc,vector)).toString('base64')});
    await Promise.all([
      f.response('PUT',room,alice.token,update(left)),
      f.response('PUT',room,bob.token,update(right)),
    ]);
    const result=await f.response<SharedDocument>('GET',room+'?path=example.ts',alice.token);
    Y.applyUpdate(merged,Buffer.from(result.update!,'base64'));
    expect(merged.getText('source').toString()).toContain('// Avery\n');
    expect(merged.getText('source').toString()).toContain('// Blair\n');
    expect((await f.raw('POST',room+'/publish',alice.token,{...file,version:opened.version})).statusCode).toBe(409);
    expect((await f.raw('PUT',room,await f.sign(bob.subject,-1),update(right))).statusCode).toBe(401);
    await f.response('PATCH',p+'/members/'+bob.member.id,f.admin,{role:null});
    expect((await f.raw('GET',room+'?path=example.ts',bob.token)).statusCode).toBe(404);
    expect((await f.raw('POST',room+'/publish',bob.token,{...file,version:result.version})).statusCode).toBe(404);
    await f.response('POST',room+'/publish',alice.token,{...file,version:result.version});
    const source=await f.response<SourceFile>('GET',p+'/states/'+state.id+'/file?path=example.ts',alice.token);
    expect(source.content).toBe(merged.getText('source').toString());
    const stable=await f.response<SourceFile>('GET',p+'/states/stable/file?path=example.ts',alice.token);
    expect(stable.content).toBe(initial);
  } finally { for(const doc of [left,right,merged]) doc.destroy(); await f.close(); }
}, 30_000);

it('serializes competing maintainer approvals against stable and rejects stale input revisions', async () => {
  const f = await fixture();
  try {
    const proj=await f.response<Project>('POST','/projects',f.admin,{name:'Concurrent',files:[{...file,content:initial}]});
    const p='/projects/'+proj.id;
    const a=await f.add(p,'maintainer','Avery'), b=await f.add(p,'maintainer','Blair'), reader=await f.add(p,'reader','Casey');
    const left=await f.response<State>('POST',p+'/states',a.token,{name:'First',owner:'Avery'});
    const right=await f.response<State>('POST',p+'/states',b.token,{name:'Second',owner:'Blair'});
    const edit=(state:State)=>p+'/states/'+state.id+'/file';
    await f.response('PUT',edit(left),a.token,{...file,content:'export const left = 2;',revision:left.head});
    await f.response('PUT',edit(right),b.token,{...file,content:'export const right = 3;',revision:right.head});
    const preview=(state:State,token:string)=>f.response<Integration>('POST',p+'/integrations',token,{states:[state.id]});
    const approve=(report:Integration,token:string)=>f.raw('POST',p+'/integrations/'+report.id+'/approve',token,{candidate:report.candidate});
    const old=await preview(left,a.token);
    expect((await approve(old,reader.token)).statusCode).toBe(403);
    const current=await f.response<SourceFile>('GET',edit(left)+'?path=example.ts',a.token);
    await f.response('PUT',edit(left),a.token,{...file,content:'export const left = 4;',revision:current.revision});
    expect((await approve(old,a.token)).statusCode).toBe(409);
    const one=await preview(left,a.token), two=await preview(right,b.token);
    const results=await Promise.all([approve(one,a.token),approve(two,b.token)]);
    expect(results.map(x=>x.statusCode).sort()).toEqual([200,409]);
    const success=results.find(x=>x.statusCode===200)!.json<Integration>();
    expect((await f.response<Project>('GET',p,a.token)).stable).toBe(success.candidate);
    expect(success.approval?.actor.id).toBe(success.id===one.id ? a.member.id : b.member.id);
  } finally { await f.close(); }
}, 30_000);

it('filters live workspace events by current membership and closes streams on expiry or revocation', async () => {
  const f = await fixture();
  try {
    const project = await f.response<Project>('POST','/projects',f.admin,{name:'Subscribed'});
    const unrelated = await f.response<Project>('POST','/projects',f.admin,{name:'Unrelated'});
    const p = '/projects/' + project.id;
    const subscriber = await f.add(p,'reader','Avery');
    const address = await f.api.listen({ host:'127.0.0.1', port:0 });
    async function open(token:string) {
      const result = await fetch(address + '/api/events', {
        headers:{authorization:'Bearer '+token}, signal:AbortSignal.timeout(8500),
      });
      expect(result.status).toBe(200);
      const reader = result.body!.pipeThrough(new TextDecoderStream()).getReader();
      expect((await reader.read()).value).toContain(': connected');
      return reader;
    }
    const short = await f.sign(subscriber.subject, 5);
    const expiring = await open(short);
    await f.response('POST','/projects/'+unrelated.id+'/states',f.admin,{name:'Outside',owner:'Admin'});
    await f.response('POST',p+'/states',f.admin,{name:'Inside',owner:'Admin'});
    let events = '';
    for (;;) {
      const { done, value } = await expiring.read();
      if (done) break;
      events += value;
    }
    expect(events.match(/data: workspace/g)).toHaveLength(1);
    expect((await f.raw('GET',p,short)).statusCode).toBe(401);

    const revoked = await open(subscriber.token);
    await f.response('PATCH',p+'/members/'+subscriber.member.id,f.admin,{role:null});
    expect(await revoked.read()).toMatchObject({done:true});
    expect((await f.raw('GET',p,subscriber.token)).statusCode).toBe(404);
  } finally { await f.close(); }
}, 30_000);
