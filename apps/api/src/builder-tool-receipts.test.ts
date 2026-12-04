import {DatabaseSync} from 'node:sqlite';
import {expect,it} from 'vitest';
import {ToolReceipts} from './builder-tool-receipts.ts';

it('bounds all retained receipts while preserving every in-flight call under concurrent streams',()=>{
 const db=new DatabaseSync(':memory:');
 db.exec('PRAGMA foreign_keys=ON;CREATE TABLE messages(id INTEGER PRIMARY KEY);INSERT INTO messages VALUES(1),(2),(3),(4)');
 try{
 const store=new ToolReceipts(db),call={id:'provider-call',name:'read_source',arguments:{path:'api.ts'}};
 for(let i=0;i<1000;i++){const id=store.start(1,'revision',call);store.finish(id,'complete',{value:i});}
 const active=[2,3,4,1].map(response=>store.start(response,'revision',call));
 expect(db.prepare('SELECT count(*) total,sum(status=\'running\') running FROM builder_tool_receipts').get()).toMatchObject({total:1000,running:4});
 for(const id of active)expect(db.prepare('SELECT status FROM builder_tool_receipts WHERE id=?').get(id)?.status).toBe('running');
 for(const id of active)store.finish(id,'complete',{ok:true});
 expect(db.prepare('SELECT count(*) total FROM builder_tool_receipts').get()?.total).toBe(1000);
 }finally{db.close();}
});
it('fails closed at capacity when no completed record can be evicted',()=>{
 const db=new DatabaseSync(':memory:');db.exec('CREATE TABLE messages(id INTEGER PRIMARY KEY);INSERT INTO messages VALUES(1)');
 try{
 const store=new ToolReceipts(db),call={id:'call',name:'read_source',arguments:{}};
 for(let i=0;i<1000;i++)store.start(1,'revision',call);
 expect(()=>store.start(1,'revision',call)).toThrow('capacity');
 expect(db.prepare('SELECT count(*) n FROM builder_tool_receipts').get()?.n).toBe(1000);
 }finally{db.close();}
});
