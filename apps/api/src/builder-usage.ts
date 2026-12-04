import {z} from 'zod';
import type { ProviderTokenUsage } from '../../../packages/shared/src/builder.ts';
import type { DatabaseSync } from 'node:sqlite';
import { InputError } from './git.ts';
import { randomUUID } from 'node:crypto';
export class BuilderUsage {
  private db: DatabaseSync;
  constructor(db: DatabaseSync) {
    this.db = db;
    db.exec(`CREATE TABLE IF NOT EXISTS request_limits(owner TEXT PRIMARY KEY,maximum INTEGER NOT NULL CHECK(maximum BETWEEN 0 AND 100));
      CREATE TABLE IF NOT EXISTS provider_usage(id TEXT PRIMARY KEY,owner TEXT NOT NULL,day TEXT NOT NULL,provider TEXT NOT NULL,
        status TEXT NOT NULL,input_bytes INTEGER NOT NULL,output_bytes INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS provider_receipts(id TEXT PRIMARY KEY, source TEXT NOT NULL, input INTEGER NOT NULL, output INTEGER NOT NULL);
      CREATE TRIGGER IF NOT EXISTS forget_provider_receipt AFTER DELETE ON provider_usage BEGIN
        DELETE FROM provider_receipts WHERE id=old.id; END;
      CREATE INDEX IF NOT EXISTS usage_day ON provider_usage(owner,day);
      UPDATE provider_usage SET status='interrupted' WHERE status='started';`);
    this.db.exec('CREATE TABLE IF NOT EXISTS organization_builder_usage(organization TEXT, day TEXT, requests INTEGER NOT NULL, PRIMARY KEY(organization,day))');
    this.clean();
  }
  private clean() {
    const cutoff = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
    this.db.prepare('DELETE FROM provider_usage WHERE day<?').run(cutoff);
    this.db.prepare('DELETE FROM organization_builder_usage WHERE day<?').run(cutoff);
  }
  set(owner: string, maximum: number) {
    this.db.prepare('INSERT OR REPLACE INTO request_limits VALUES(?,?)').run(owner, maximum);
    return this.current(owner);
  }
  current(owner: string) {
    const day = new Date().toISOString().slice(0, 10);
    const maximum = Number(
      this.db.prepare('SELECT maximum FROM request_limits WHERE owner=?').get(owner)?.maximum ?? 25,
    );
    const rows = this.db
      .prepare(
        'SELECT provider,status,count(*) requests,sum(input_bytes) inputBytes,sum(output_bytes) outputBytes FROM provider_usage WHERE owner=? AND day=? GROUP BY provider,status ORDER BY provider,status',
      )
      .all(owner, day);
    const history = this.db.prepare(`SELECT u.id,day,provider,status,source,input,output FROM provider_usage u
      LEFT JOIN provider_receipts USING(id) WHERE owner=? AND day>=? ORDER BY u.rowid DESC LIMIT 50`)
      .all(owner, new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10))
      .map(({source,input,output,...row}) => ({...row, usage: source ? {source, inputTokens: input, outputTokens: output} : null}));
    return { day, maximum, history, used: rows.reduce((n, r) => n + Number(r.requests), 0), rows };
  }
  exportPage(owner:string,input:unknown){
    const {after,limit}=z.object({after:z.uuid().optional(),limit:z.coerce.number().int().min(1).max(20).default(20)}).strict().parse(input);
    const cutoff=new Date(Date.now()-30*86400000).toISOString().slice(0,10);
    const rows=this.db.prepare(`SELECT u.id,u.day,u.provider,u.status,u.input_bytes AS inputBytes,u.output_bytes AS outputBytes,r.source,r.input AS inputTokens,r.output AS outputTokens
      FROM provider_usage u LEFT JOIN provider_receipts r ON r.id=u.id WHERE u.owner=? AND u.day>=? AND u.id>? ORDER BY u.id COLLATE BINARY LIMIT ?`).all(owner,cutoff,after??'',limit+1);
    return {version:1,items:rows.slice(0,limit),next:rows.length>limit?String(rows[limit-1].id):null,retentionDays:30,consistency:'live-keyset'};
  }
  organizationUsed(organization: string, day = new Date().toISOString().slice(0, 10)) {
    return Number(this.db.prepare('SELECT requests n FROM organization_builder_usage WHERE organization=? AND day=?').get(organization, day)?.n ?? 0);
  }
  reserve(owner: string, provider: string, bytes: number, budget?: { organization: string; limit: number }) {
    // Caller holds the same SQLite write transaction as the conversation append.
    this.clean();
    const { used, maximum, day } = this.current(owner);
    if (used >= maximum) throw new InputError('Your daily Builder request limit has been reached', 429);
    if (budget && this.organizationUsed(budget.organization, day) >= budget.limit)
      throw new InputError('The organization daily Builder request limit has been reached', 429);
    const id = randomUUID();
    this.db.prepare("INSERT INTO provider_usage VALUES(?,?,?,?,'started',?,0)").run(id, owner, day, provider, bytes);
    if (budget) this.db.prepare(`INSERT INTO organization_builder_usage VALUES(?,?,1)
      ON CONFLICT(organization,day) DO UPDATE SET requests=requests+1`).run(budget.organization, day);
    return id;
  }
  finish(id: string, status: string, bytes: number, usage: ProviderTokenUsage | null = null) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const updated = this.db.prepare('UPDATE provider_usage SET status=?,output_bytes=? WHERE id=?').run(status, bytes, id);
      if (updated.changes && usage) this.db.prepare('INSERT OR REPLACE INTO provider_receipts VALUES(?,?,?,?)')
        .run(id, usage.source, usage.inputTokens, usage.outputTokens);
      this.db.exec('COMMIT');
    } catch (issue) { this.db.exec('ROLLBACK'); throw issue; }
  }
}
