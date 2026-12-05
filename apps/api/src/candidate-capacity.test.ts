import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { createApi } from './server.ts';
import { expireCandidate } from './candidate-maintenance.ts';
import { git } from './git.ts';

it('enforces live pin and object budgets across concurrent requests, restart and superseded pin expiry', async () => {
  const root = await mkdtemp(join(tmpdir(),'ds-admission-'));
  const options = {root,candidateCapacity:{pins:1}};
  let api = await createApi(options);
  const post = (url:string,payload:object) => api.inject({method:'POST',url,payload});
  try {
    const project = (await post('/api/projects',{name:'Bounded project'})).json();
    const base = '/api/projects/' + project.id;
    const repo = join(root,project.id,'git');
    const state = (await post(base + '/states',{name:'Work',owner:'Ada'})).json();
    const edit = (revision:string, content:string) => api.inject({method:'PUT',url:base + '/states/' + state.id + '/file',
      payload:{path:'work.ts',revision,content}});
    const firstEdit = await edit(state.head,'export const n = 1;');
    const preview = () => post(base + '/integrations',{states:[state.id]});
    const results = await Promise.all([preview(),preview()]);
    expect(results.map(r => r.statusCode).sort()).toEqual([200,409]);
    const first = results.find(r => r.statusCode === 200)!.json();
    expect((await preview()).statusCode).toBe(507);
    expect((await edit(firstEdit.json().revision,'export const n = 2;')).statusCode).toBe(200);
    await api.close();
    api = await createApi(options);
    expect((await preview()).statusCode).toBe(507);
    expect((await api.inject(base + '/integrations')).json()).toHaveLength(1);
    expect((await git(repo,'rev-parse','refs/dualstate/integrations/' + first.id)).trim()).toBe(first.candidate);
    await api.close();
    await expireCandidate(root,project.id,first.id,first.candidate,new Date().toISOString());
    api = await createApi({root,candidateCapacity:{pins:1,objectKiB:1}});
    const pressure = await preview();
    expect(pressure.statusCode,pressure.body).toBe(507);
    expect(pressure.body).toContain('Git object');
    expect((await git(repo,'for-each-ref','refs/dualstate/integrations/')).trim()).toBe('');
    await api.close();
    api = await createApi(options);
    const retry = await preview();
    expect(retry.statusCode,retry.body).toBe(200);
    const kept = retry.json();
    expect((await post(base + '/integrations/' + kept.id + '/approve',{candidate:kept.candidate})).statusCode).toBe(200);
    expect((await preview()).statusCode).toBe(507);
    expect((await git(repo,'rev-parse','main')).trim()).toBe(kept.candidate);
    expect((await git(repo,'rev-parse','refs/dualstate/integrations/' + kept.id)).trim()).toBe(kept.candidate);
  } finally { await api.close(); await rm(root,{recursive:true,force:true}); }
});

it('reports bounded project usage only to current maintainers', async () => {
  const root = await mkdtemp(join(tmpdir(),'ds-admission-status-'));
  const admin = 'capacity-test-administrator';
  const api = await createApi({root,token:admin,candidateCapacity:{pins:1}});
  const headers = {authorization:'Bearer ' + admin};
  try {
    const project = (await api.inject({method:'POST',url:'/api/projects',headers,payload:{name:'Status'}})).json();
    const base = '/api/projects/' + project.id;
    const url = base + '/integrations/capacity';
    const member = (await api.inject({method:'POST',url:base + '/members',headers,payload:{name:'Member',role:'reader'}})).json();
    const query = () => api.inject({url,headers:{authorization:'Bearer ' + member.token}});
    expect((await query()).statusCode).toBe(403);
    const update = (role:string|null) => api.inject({method:'PATCH',url:base + '/members/' + member.member.id,headers,payload:{role}});
    await update('maintainer');
    const available = await query();
    expect(available.headers['cache-control']).toBe('private, no-store');
    expect(available.json()).toMatchObject({canAdmit:true,pins:{count:0,truncated:false,limit:1}});
    expect(available.json().objects.totalKiB).toBeGreaterThan(0);
    const repo = join(root,project.id,'git');
    for (const id of ['one','two']) await git(repo,'update-ref','refs/dualstate/integrations/' + id,project.stable);
    const full = await query();
    expect(full.json()).toMatchObject({canAdmit:false,pins:{count:1,limit:1,truncated:true}});
    await update(null);
    expect((await query()).statusCode).toBe(404);
  } finally { await api.close(); await rm(root,{recursive:true,force:true}); }
});
