import { existsSync, readdirSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it, vi } from 'vitest';
import { createApi } from './server.ts';
import { Workspace } from './workspace.ts';
import { git } from './git.ts';

it('removes the candidate pin when the creating contributor loses their grant before catalog commit', async () => {
  const root = await mkdtemp(join(tmpdir(),'ds-candidate-access-'));
  const admin = 'administrative-workspace-test-credential';
  const api = await createApi({root,token:admin});
  const call = (method:'POST'|'PUT'|'GET',url:string,payload?:object,token=admin) =>
    api.inject({method,url,payload,headers:{authorization:'Bearer ' + token}});
  try {
    const project = (await call('POST','/api/projects',{name:'Revocation'})).json();
    const base = '/api/projects/' + project.id;
    const contributor = (await call('POST',base + '/members',{name:'Ada',role:'contributor'})).json();
    const state = (await call('POST',base + '/states',{name:'Topic',owner:'Ada'},contributor.token)).json();
    expect((await call('PUT',base + '/states/' + state.id + '/file',{
      path:'work.ts',revision:state.head,content:'export const work = 1;',
    },contributor.token)).statusCode).toBe(200);
    const repo = join(root,project.id,'git');
    const pins = join(repo,'refs','dualstate','integrations');
    const original = Workspace.prototype.preview;
    let revoked = false;
    vi.spyOn(Workspace.prototype,'preview').mockImplementation(function (this: Workspace, id, states, selected, authorize) {
      return original.call(this,id,states,selected,() => {
        if (!revoked && existsSync(pins) && readdirSync(pins).length) {
          const access = new DatabaseSync(join(root,'access.sqlite'));
          try { access.prepare('DELETE FROM project_roles WHERE project=? AND member=?').run(id,contributor.member.id); }
          finally { access.close(); }
          revoked = true;
        }
        authorize!();
      });
    });
    const result = await call('POST',base + '/integrations',{states:[state.id]},contributor.token);
    expect(revoked).toBe(true);
    expect(result.statusCode,result.body).toBe(403);
    expect((await call('GET',base + '/integrations')).json()).toEqual([]);
    expect((await git(repo,'for-each-ref','refs/dualstate/integrations')).trim()).toBe('');
    expect((await git(repo,'rev-parse','main')).trim()).toBe(project.stable);
  } finally { vi.restoreAllMocks(); await api.close(); await rm(root,{recursive:true,force:true}); }
});
