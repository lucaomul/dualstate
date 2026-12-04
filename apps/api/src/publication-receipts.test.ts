import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import type { PublicationEvidence } from '../../../packages/shared/src/publication-evidence.ts';
import { PublicationReceipts, evidenceFingerprint } from './publication-receipts.ts';

function fixture() {
  const db = new DatabaseSync(':memory:');
  db.exec(
    "PRAGMA foreign_keys=ON; CREATE TABLE projects(id TEXT PRIMARY KEY); CREATE TABLE integrations(id TEXT PRIMARY KEY,project TEXT); INSERT INTO projects VALUES('a'),('b'); INSERT INTO integrations VALUES('r','a'),('s','b');",
  );
  let now = Date.now();
  const store = new PublicationReceipts(db, () => now);
  const actor = { id: 'person', name: 'Reviewer' };
  const receipt: PublicationEvidence = {
    kind: 'reviews',
    revision: 'a'.repeat(40),
    page: 1,
    more: false,
    observedAt: new Date(now).toISOString(),
    otherRevisions: 1,
    items: [{ id: 31, reviewer: 'private-external-name', state: 'APPROVED', submittedAt: null }],
  };
  return {
    db,
    actor,
    receipt,
    store,
    advance: (days: number) => {
      now += days * 86400000;
    },
  };
}
it('shares only a verified aggregate, deduplicates repeated readings and rejects changed evidence', () => {
  const { db, actor, receipt, store } = fixture();
  try {
    const digest = evidenceFingerprint(receipt);
    expect(()=>store.share('b','r',actor,receipt,digest)).toThrow();
    const record = store.share('a', 'r', actor, receipt, digest);
    expect(record).toMatchObject({
      counts: [{ outcome: 'approved', count: 1 }],
      otherRevisions: 1,
      sharedBy: actor,
    });
    expect(JSON.stringify(record)).not.toContain('private-external-name');
    const later = { ...receipt, observedAt: new Date(Date.now() + 1000).toISOString() };
    expect(store.share('a', 'r', actor, later, digest).id).toBe(record.id);
    expect(() => store.share('a', 'r', actor, { ...receipt, more: true }, digest)).toThrow('changed');
    expect(store.list('b', 'r', receipt.revision)).toEqual([]);
    expect(store.list('a', 's', receipt.revision)).toEqual([]);
    expect(store.list('a', 'r', 'b'.repeat(40))).toEqual([]);
    expect(() => store.remove('b', 'r', record.id)).toThrow('not found');
    store.remove('a', 'r', record.id);
    expect(store.list('a', 'r', receipt.revision)).toEqual([]);
  } finally {
    db.close();
  }
});
it('bounds retention to six inspected pages per candidate and expires persisted summaries', () => {
  const { db, actor, receipt, store, advance } = fixture();
  try {
    for (let i = 1; i <= 8; i++) {
      const page = { ...receipt, page: i };
      store.share('a', 'r', actor, page, evidenceFingerprint(page));
    }
    expect(store.list('a', 'r', receipt.revision).map((row) => row.page)).toEqual([8, 7, 6, 5, 4, 3]);
    const reopened = new PublicationReceipts(db);
    expect(reopened.list('a', 'r', receipt.revision)).toHaveLength(6);
    advance(31);
    expect(store.list('a', 'r', receipt.revision)).toEqual([]);
    expect(db.prepare('SELECT COUNT(*) n FROM publication_receipts').get()?.n).toBe(0);
  } finally {
    db.close();
  }
});
