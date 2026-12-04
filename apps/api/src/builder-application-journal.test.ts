import {DatabaseSync} from 'node:sqlite';
import {expect,it} from 'vitest';
import {ApplicationJournal} from './builder-application-journal.ts';
it('bounds retained attempts without evicting an in-flight operation and survives restart',()=>{
 const db=new DatabaseSync(':memory:');try{
 const journal=new ApplicationJournal(db),active=journal.start('p','s','proposal','actor','base');
 for(let i=0;i<130;i++){const id=journal.start('p','s','proposal','actor','base');journal.fail(id,409);}
 expect(db.prepare('SELECT count(*) n FROM builder_application_journal').get()?.n).toBe(100);expect(db.prepare('SELECT status FROM builder_application_journal WHERE id=?').get(active)?.status).toBe('running');
 const recovered=new ApplicationJournal(db);expect(recovered.page('p','s','proposal','actor','base',0,20).items[0].status).toBe('interrupted');
 expect(recovered.page('p','s','proposal','other','base',0,20).items).toEqual([]);expect(recovered.page('other','s','proposal','actor','base',0,20).items).toEqual([]);
 }finally{db.close();}
});
it('rejects corrupted receipt and source bindings without modifying the audit record',()=>{
 const db=new DatabaseSync(':memory:');try{const journal=new ApplicationJournal(db),id=journal.start('p','s','proposal','actor','base');
 db.prepare("UPDATE builder_application_journal SET receipt='' WHERE id=?").run(id);expect(()=>journal.page('p','s','proposal','actor','base',0,20)).toThrow('failed validation');
 expect(()=>journal.page('p','s','proposal','actor','different',0,20)).toThrow('source binding');expect(db.prepare('SELECT receipt FROM builder_application_journal WHERE id=?').get(id)?.receipt).toBe('');
 }finally{db.close();}
});
