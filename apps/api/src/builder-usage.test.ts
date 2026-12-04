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
