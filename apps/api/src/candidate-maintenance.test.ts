import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { inspectCandidateRefs } from './candidate-maintenance.ts';
import { git } from './git.ts';
import { createApi } from './server.ts';

it('reclaims only unowned refs after interrupted creation and preserves stable and recorded candidates',async()=>{
  const root=await mkdtemp(join(tmpdir(),'ds-candidate-sweep-'));
  try {
    const api=await createApi({root});
    const {id:project,stable}= (await api.inject({method:'POST',url:'/api/projects',payload:{name:'Sweep'}})).json();
    try {await expect(inspectCandidateRefs(root,project,true)).rejects.toThrow('in use');}
    finally {await api.close();}
    const repo=join(root,project,'git'), prefix='refs/dualstate/integrations/';
    const tree=(await git(repo,'rev-parse',stable+'^{tree}')).trim();
    const orphan=(await git(repo,'commit-tree',tree,'-p',stable,'-m','orphan')).trim();
    const owned=(await git(repo,'commit-tree',tree,'-p',stable,'-m','recorded')).trim();
    const ids=Array.from({length:5},()=>randomUUID());
    const commits=[orphan,stable,owned,owned,orphan];
    for(let i=0;i<ids.length;i++) await git(repo,'update-ref',prefix+ids[i],commits[i]);
    const db=new DatabaseSync(join(root,'workspace.sqlite'));
    for(const id of [ids[2],ids[4]]) db.prepare('INSERT INTO integrations VALUES(?,?,?)').run(id,project,JSON.stringify({id,candidate:owned}));
    db.close();
    const inspect=await inspectCandidateRefs(root,project,false);
    expect(ids.map(id=>inspect.entries.find(row=>row.id===id)?.status)).toEqual(['orphan','protected','owned','protected','mismatched']);
    expect((await inspectCandidateRefs(root,project,true)).entries.filter(row=>row.status==='removed')).toEqual([{id:ids[0],revision:orphan,status:'removed'}]);
    expect((await inspectCandidateRefs(root,project,true)).entries).toHaveLength(4);
    expect((await git(repo,'rev-parse','main')).trim()).toBe(stable);
    const extra = Array.from({length: 100}, () => randomUUID());
    for (const id of extra) await git(repo, 'update-ref', prefix + id, stable);
    const first = await inspectCandidateRefs(root, project, false);
    expect(first.entries).toHaveLength(100);
    expect(first.next).toBe(first.entries[99].id);
    const second = await inspectCandidateRefs(root, project, false, first.next!);
    expect(second.next).toBeNull();
    expect(second.entries).toHaveLength(4);
    expect(new Set([...first.entries, ...second.entries].map(row => row.id)).size).toBe(104);

  } finally {await rm(root,{recursive:true,force:true});}
});
