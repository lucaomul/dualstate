import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createApi } from './server.ts';
import { git } from './git.ts';

it('rejects missing, replaced and indirect candidate pins before preview, checks, review or approval', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ds-pin-integrity-'));
  const options = { root, runner:{ profile:'sha256:' + 'a'.repeat(64), token:'r'.repeat(32), required:false } };
  let api = await createApi(options);
  const call = (method: 'POST' | 'PUT' | 'GET', url: string, payload?: object) => api.inject({method,url,payload});
  try {
    const project = (await call('POST','/api/projects',{ name:'Pins' })).json();
    const base = '/api/projects/' + project.id;
    const state = (await call('POST',base + '/states',{name:'Dev',owner:'Ada'})).json();
    const edit = await call('PUT',base + '/states/' + state.id + '/file',{path:'feature.ts',revision:state.head,content:'export const feature = true;'});
    expect(edit.statusCode,edit.body).toBe(200);
    const candidate = (await call('POST',base + '/integrations',{ states:[state.id] })).json();
    const endpoint = base + '/integrations/' + candidate.id;
    const ref = 'refs/dualstate/integrations/' + candidate.id;
    const repo = join(root,project.id,'git');
    await api.close();
    await git(repo,'update-ref','-d',ref,candidate.candidate);
    api = await createApi(options);
    const passport = () => call('GET',endpoint + '/passport');
    expect((await passport()).statusCode).toBe(409);
    await git(repo,'update-ref',ref,project.stable);
    for (const response of [
      await passport(),
      await call('GET',endpoint + '/application-preview/runtime?revision=' + candidate.candidate),
      await call('GET',endpoint + '/diff?path=feature.ts'),
      await call('POST',endpoint + '/checks',{candidate:candidate.candidate}),
      await call('POST',endpoint + '/review',{candidate:candidate.candidate,decision:'looks_good'}),
      await call('POST',endpoint + '/approve',{candidate:candidate.candidate}),
    ]) expect(response.statusCode,response.body).toBe(409);
    expect((await git(repo,'rev-parse','main')).trim()).toBe(project.stable);
    const mirror = 'refs/test/same-object';
    await git(repo,'update-ref',mirror,candidate.candidate);
    await git(repo,'symbolic-ref',ref,mirror);
    expect((await passport()).statusCode).toBe(409);
    await git(repo,'update-ref','--no-deref',ref,candidate.candidate);
    expect((await passport()).statusCode).toBe(200);
    const accepted = await call('POST',endpoint + '/approve',{candidate:candidate.candidate});
    expect(accepted.statusCode,accepted.body).toBe(200);
  } finally { await api.close(); await rm(root,{recursive:true,force:true}); }
});
