import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApi } from './server.ts';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { ReviewQueue } from './review-queue.ts';

function fixture() {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE integrations(id TEXT PRIMARY KEY, project TEXT, report TEXT)');
  const queue = new ReviewQueue(db);
  const add = (id: string, project = 'team', options: object = {}) => {
    const data = {candidate: 'candidate', stable: 'base', approved: false, states: [{id:'s',head:'git',paths:['private.ts']}],
      conflicts: [], impact: null, ...options};
    db.prepare('INSERT INTO integrations VALUES(?,?,?)').run(id,project,JSON.stringify(data));
  };
  return {db,queue,add};
}

it('pages open and integrated reports independently and excludes other projects and detailed report bodies', () => {
  const {db,queue,add} = fixture();
  try {
    add('foreign', 'private');
    for (let index=1;index<=40;index++) add(String(index),'team',{approved:index%2===0});
    const page = queue.page('team','open',3);
    expect(page.items.map(row=>row.id)).toEqual(['39','37','35']);
    add('new');
    expect(queue.page('team','open',2,page.next!).items.map(row=>row.id)).toEqual(['33','31']);
    expect(queue.page('team','integrated',2).items.map(row=>row.id)).toEqual(['40','38']);
    expect(queue.page('team','open',3,'3')).toMatchObject({items:[{id:'1'}],next:null});
    expect(()=>queue.page('team','open',2,'foreign')).toThrow('not found');
    expect(JSON.stringify(page)).not.toContain('private.ts');
  } finally {db.close();}
});

it('summarizes only reviews that match the candidate and preserves unavailable diagnostics', () => {
  const {db,queue,add} = fixture();
  try {
    add('old-review','team',{approved:undefined,reviews:[{decision:'needs_changes',revision:'old'}]});
    add('feedback','team',{reviews:[{decision:'needs_changes',revision:'candidate'}],impact:{diagnostics:[{message:'private message'}]}});
    add('conflict','team',{candidate:null,conflicts:['private.ts']});
    const rows=queue.page('team','open',3).items;
    expect(rows).toMatchObject([{conflicts:1,diagnostics:null},{changesRequested:true,diagnostics:1},{changesRequested:false,diagnostics:null}]);
    expect(JSON.stringify(rows)).not.toContain('private message');
  } finally {db.close();}
});

it('allows a project reader to inspect the inbox, rejects a foreign cursor and enforces revocation', async () => {
  const root = await mkdtemp(join(tmpdir(),'dualstate-review-inbox-'));
  const token = randomBytes(32).toString('hex');
  const api = await createApi({root,token});
  async function write(path: string, payload: object, method: 'POST'|'PATCH'|'PUT' = 'POST') {
    const res = await api.inject({method, url:'/api'+path, payload, headers:{authorization:'Bearer '+token}});
    expect(res.statusCode,res.body).toBe(200);
    return res.json();
  }
  try {
    const projects = [];
    for (const name of ['Own','Foreign']) {
      const p = await write('/projects',{name});
      const path = '/projects/' + p.id;
      const state = await write(path+'/states',{name:'State',owner:'Developer'});
      await write(path+'/states/'+state.id+'/file',{path:'entry.ts',content:'export const value = 1;',revision:state.head},'PUT');
      const report = await write(path+'/integrations',{states:[state.id]});
      projects.push({path,report});
    }
    const [mine, other] = projects;
    const reader = await write(mine.path+'/members',{name:'Member',role:'reader'});
    const read = (url: string) => api.inject({url:'/api'+url,headers:{authorization:'Bearer '+reader.token}});
    const page = await read(mine.path+'/review-queue');
    expect(page.json().items.map((r:{id:string})=>r.id)).toEqual([mine.report.id]);
    expect((await read(other.path+'/review-queue')).statusCode).toBe(404);
    expect((await read(mine.path+'/review-queue?before='+other.report.id)).statusCode).toBe(404);
    expect((await read(mine.path+'/review-queue?limit=31')).statusCode).toBe(400);
    await write(mine.path+'/members/'+reader.member.id,{role:null},'PATCH');
    expect((await read(mine.path+'/review-queue')).statusCode).toBe(404);
  } finally {
    await api.close();
    await rm(root,{force:true,recursive:true});
  }
});
