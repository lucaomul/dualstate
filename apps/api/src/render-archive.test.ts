import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { expect, it, vi } from 'vitest';
import { createApi } from './server.ts';
import { SavedPreviews } from './saved-previews.ts';

it('retains the approved sanitized React render across transient deletion, restart and reader revocation', async () => {
  const root = await mkdtemp(join(tmpdir(),'ds-approved-frame-'));
  const admin = 'local-admin-test-credential';
  const options = {root,token:admin,previewBroker:{port:10001,token:'w'.repeat(32)}};
  let api = await createApi(options);
  const call = (method:'POST'|'GET'|'PUT'|'DELETE'|'PATCH',url:string,payload?:object,token=admin) =>
    api.inject({method,url,payload,headers:{authorization:'Bearer ' + token}});
  try {
    const project = (await call('POST','/api/projects',{name:'Archive'})).json();
    const base = '/api/projects/' + project.id;
    const reader = (await call('POST',base + '/members',{name:'Cam',role:'reader'})).json();
    const other = (await call('POST','/api/projects',{name:'Isolated'})).json();
    const outsider = (await call('POST','/api/projects/' + other.id + '/members',{name:'Other',role:'maintainer'})).json();
    const state = (await call('POST',base + '/states',{name:'UI',owner:'Ada'})).json();
    await call('PUT',base + '/states/' + state.id + '/file',{path:'App.tsx',revision:state.head,content:'export default () => null;'});
    const report = (await call('POST',base + '/integrations',{states:[state.id]})).json();
    const target = base + '/integrations/' + report.id;
    const render = target + '/react-preview', archive = render + '/archive', body = {revision:report.candidate};
    const query = archive + '?revision=' + report.candidate;
    const confirm = {...body,confirm:true};
    vi.spyOn(globalThis,'fetch').mockResolvedValueOnce(Response.json({entry:'App.tsx',html:'<h1>Review</h1><script>unsafe()</script>'}));
    expect((await call('POST',render,body)).statusCode).toBe(200);
    expect((await call('POST',render + '/saved',body)).statusCode).toBe(200);
    expect((await call('POST',archive,confirm)).statusCode).toBe(409);
    expect((await call('POST',target + '/approve',{candidate:report.candidate})).statusCode).toBe(200);
    expect((await call('POST',archive,confirm,reader.token)).statusCode).toBe(403);
    expect((await call('GET',query,undefined,outsider.token)).statusCode).toBe(404);
    expect((await call('POST',archive,{revision:project.stable,confirm:true})).statusCode).toBe(409);
    const protectedFrame = await call('POST',archive,confirm);
    expect(protectedFrame.statusCode,protectedFrame.body).toBe(200);
    expect(protectedFrame.json()).toMatchObject({revision:report.candidate,report:report.id,project:project.id});
    expect(protectedFrame.json().document).not.toContain('unsafe()');
    await call('DELETE',render + '/saved',body);
    await api.close();
    api = await createApi(options);
    expect((await call('GET',query,undefined,reader.token)).json()).toEqual(protectedFrame.json());
    expect((await call('POST',archive,confirm)).json()).toEqual(protectedFrame.json());
    await call('PATCH',base + '/members/' + reader.member.id,{role:null});
    expect((await call('GET',query,undefined,reader.token)).statusCode).toBe(404);
    const db = new DatabaseSync(join(root,'saved-previews.sqlite'));
    try { db.prepare('UPDATE approved_frames SET output=? WHERE project=?').run('{}',project.id); }
    finally { db.close(); }
    expect((await call('GET',query)).statusCode).toBe(409);
  } finally { vi.restoreAllMocks(); await api.close(); await rm(root,{recursive:true,force:true}); }
});

it('refuses overflow while keeping the first protected render immutable', () => {
  const store = new SavedPreviews(':memory:');
  const revision = 'a'.repeat(40);
  const frame = {revision,entry:'App.tsx',document:'initial',runtime:'vite-react-ssr',limitations:[]};
  try {
    for (let i=0;i<16;i++) store.archive('project',String(i),revision,frame);
    expect(() => store.archive('project','outside',revision,frame)).toThrow('full');
    expect(store.archive('project','0',revision,{...frame,document:'changed'}).document).toBe('initial');
    expect(store.archived('other','0',revision)).toBeNull();
  } finally { store.close(); }
});
