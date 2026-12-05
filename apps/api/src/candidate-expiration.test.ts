import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { expireCandidate, inspectCandidateRefs } from './candidate-maintenance.ts';
import { git } from './git.ts';
import { createApi } from './server.ts';

it('expires only superseded unprotected pins, keeps their history and resumes interrupted cleanup', async () => {
  const root = await mkdtemp(join(tmpdir(),'ds-candidate-retention-'));
  let api = await createApi({root});
  const call = (method: 'GET'|'POST'|'PUT', url: string, payload?: object) => api.inject({method,url,payload});
  try {
    const project = (await call('POST','/api/projects',{name:'Retention'})).json();
    const base = '/api/projects/' + project.id;
    const candidate = async (name:string) => {
      const state = (await call('POST',base + '/states',{name,owner:'Ada'})).json();
      const edit = await call('PUT',base + '/states/' + state.id + '/file',{
        path:name + '.ts', content:'export const value = 42;', revision:state.head,
      });
      expect(edit.statusCode,edit.body).toBe(200);
      const built = await call('POST',base + '/integrations',{states:[state.id]});
      expect(built.statusCode,built.body).toBe(200);
      return built.json();
    };
    const stale = await candidate('old'), winner = await candidate('winner'), changed = await candidate('changed');
    const before = () => new Date().toISOString();
    const expire = () => expireCandidate(root,project.id,stale.id,stale.candidate,before());
    await expect(expire()).rejects.toThrow('in use');
    await api.close();
    await expect(expire()).rejects.toThrow('current candidate');
    api = await createApi({root});
    const input = changed.states[0];
    const moved = await call('PUT',base + '/states/' + input.id + '/file',{
      path:'changed.ts',content:'export const value = 99;',revision:input.head,
    });
    expect(moved.statusCode,moved.body).toBe(200);
    await api.close();
    expect((await expireCandidate(root,project.id,changed.id,changed.candidate,before())).expiredCandidate.revision).toBe(changed.candidate);
    api = await createApi({root});
    expect((await call('POST',base + '/integrations/' + winner.id + '/approve',{candidate:winner.candidate})).statusCode).toBe(200);
    await api.close();
    await expect(expireCandidate(root,project.id,winner.id,winner.candidate,before())).rejects.toThrow('protected');
    await expect(expireCandidate(root,project.id,stale.id,stale.candidate,'2000-01-01T00:00:00Z')).rejects.toThrow('within retention');
    await expect(expireCandidate(root,project.id,stale.id,winner.candidate,before())).rejects.toThrow('revision changed');

    const checks = new DatabaseSync(join(root,'checks.sqlite'));
    try {
      checks.prepare("INSERT INTO candidate_checks(id,project,report,revision,profile,status,created) VALUES('pending',?,?,?,'image','queued',0)")
        .run(project.id,stale.id,stale.candidate);
      await expect(expire()).rejects.toThrow('active work');
      checks.exec("UPDATE candidate_checks SET status='cancelled' WHERE id='pending'");
    } finally { checks.close(); }
    const receipt = await expire();
    const repo = join(root,project.id,'git');
    const ref = 'refs/dualstate/integrations/' + stale.id;
    expect((await git(repo,'for-each-ref',ref)).trim()).toBe('');
    // Reproduce a stop after committing the receipt but before deleting the pin.
    await git(repo,'update-ref',ref,stale.candidate);
    expect((await inspectCandidateRefs(root,project.id,true)).entries).toContainEqual({
      id:stale.id, revision:stale.candidate,status:'pending_expiration',
    });
    expect(await expire()).toEqual(receipt);
    expect(await expire()).toEqual(receipt);
    expect((await git(repo,'rev-parse','main')).trim()).toBe(winner.candidate);
    api = await createApi({root});
    const endpoint = base + '/integrations/' + stale.id;
    expect((await call('GET',endpoint)).json()).toMatchObject({candidate:null,expiredCandidate:receipt.expiredCandidate});
    expect((await call('GET',endpoint + '/passport')).json()).toMatchObject({merge:{status:'expired',revision:stale.candidate},preview:{runtime:null}});
    expect((await call('GET',endpoint + '/application-preview/runtime?revision=' + stale.candidate)).statusCode).toBe(410);
    const items = (await call('GET',base + '/review-queue?view=expired')).json().items;
    expect(items).toHaveLength(2);
    expect(items).toContainEqual(expect.objectContaining({id:stale.id,expiredRevision:stale.candidate}));
    expect((await call('GET',base + '/review-queue')).json().items).toEqual([]);
  } finally { await api.close(); await rm(root,{recursive:true,force:true}); }
});
