import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { BuilderUsage } from './builder-usage.ts';

it('shares a daily organization quota across Builder credentials and rolls back failed reservations', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const usage = new BuilderUsage(db);
    const budget = { organization: 'organization', limit: 1 };
    db.exec('BEGIN IMMEDIATE');
    usage.reserve('first', 'openai', 100, budget);
    db.exec('ROLLBACK');
    expect(usage.organizationUsed(budget.organization)).toBe(0);
    db.exec('BEGIN IMMEDIATE');
    usage.reserve('first', 'openai', 100, budget);
    db.exec('COMMIT');
    expect(() => usage.reserve('second', 'xai', 100, budget)).toThrow('organization daily Builder');
    usage.reserve('second', 'xai', 100, { organization: 'other', limit: 1 });
    db.prepare('DELETE FROM provider_usage WHERE owner=?').run('first');
    expect(usage.organizationUsed(budget.organization)).toBe(1);
  } finally { db.close(); }
});

it('retains actor-private counts and explicitly marks missing failure and cancellation receipts', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const ledger = new BuilderUsage(db);
    const id = ledger.reserve('one','openai',42);
    const receipt = {source:'chat.completions.usage' as const,inputTokens:10,outputTokens:4};
    ledger.finish(id,'complete',20,receipt);
    for (const status of ['failed','cancelled']) ledger.finish(ledger.reserve('two','gemini',9),status,0);
    expect(ledger.current('one').history).toEqual([expect.objectContaining({id,usage:receipt})]);
    expect(ledger.current('two').history.map(row => row.usage)).toEqual([null,null]);
    db.prepare('DELETE FROM provider_usage WHERE owner=?').run('one');
    expect(db.prepare('SELECT * FROM provider_receipts').all()).toEqual([]);
  } finally { db.close(); }
});
