import { InputError } from './git.ts';
import type { BuilderToolReceipt } from '../../../packages/shared/src/builder.ts';
import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { NativeCall } from './builder-native.ts';

export class ToolReceipts {
  private db:DatabaseSync;
  constructor(db:DatabaseSync) {
    this.db=db;
    db.exec(`CREATE TABLE IF NOT EXISTS builder_tool_receipts(id TEXT PRIMARY KEY,response INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      call TEXT NOT NULL,name TEXT NOT NULL,revision TEXT NOT NULL,arguments TEXT NOT NULL,result TEXT,sha256 TEXT,status TEXT NOT NULL,
      started INTEGER NOT NULL,finished INTEGER,error TEXT);
      CREATE INDEX IF NOT EXISTS tool_receipt_response ON builder_tool_receipts(response,started);
      UPDATE builder_tool_receipts SET status='interrupted',finished=started WHERE status='running';`);
  }
  start(response:number|bigint, revision:string, call:NativeCall) {
    this.db.prepare('DELETE FROM builder_tool_receipts WHERE started<? AND status<>?').run(Date.now()-30*86400000,'running');
    this.db.exec(`DELETE FROM builder_tool_receipts WHERE id IN (SELECT id FROM builder_tool_receipts WHERE status<>'running' ORDER BY started DESC,rowid DESC LIMIT -1 OFFSET max(0,999-(SELECT count(*) FROM builder_tool_receipts WHERE status='running')))`);
    if(Number(this.db.prepare('SELECT count(*) n FROM builder_tool_receipts').get()?.n)>=1000)throw new InputError('Tool receipt capacity reached',429);
    const id=randomUUID();
    this.db.prepare('INSERT INTO builder_tool_receipts VALUES(?,?,?,?,?,?,NULL,NULL,?,?,NULL,NULL)')
      .run(id,response,call.id,call.name,revision,JSON.stringify(call.arguments??null),'running',Date.now());
    return id;
  }
  finish(id:string,status:'complete'|'failed'|'cancelled',result:unknown,error:string|null=null) {
    const text=result===undefined?null:JSON.stringify(result);
    this.db.prepare('UPDATE builder_tool_receipts SET status=?,result=?,sha256=?,finished=?,error=? WHERE id=? AND status=?')
      .run(status,text,text?createHash('sha256').update(text).digest('hex'):null,Date.now(),error,id,'running');
  }
  list(response:number|bigint):BuilderToolReceipt[] {
    return this.db.prepare('SELECT id,call,name,revision,arguments,result,sha256,status,started,finished,error FROM builder_tool_receipts WHERE response=? ORDER BY started,rowid LIMIT 8').all(response)
      .map(row=>{
        if(row.result&&createHash('sha256').update(String(row.result)).digest('hex')!==row.sha256)throw new InputError('Tool receipt failed integrity verification',409);
        return {id:String(row.id),call:String(row.call),name:String(row.name),revision:String(row.revision),
        arguments:JSON.parse(String(row.arguments)),result:row.result?JSON.parse(String(row.result)):null,sha256:row.sha256?String(row.sha256):null,
        status:String(row.status) as BuilderToolReceipt['status'],started:Number(row.started),finished:row.finished===null?null:Number(row.finished),error:row.error?String(row.error):null};});
  }
}
