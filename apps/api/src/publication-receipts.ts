import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  PublicationEvidence,
  SharedPublicationEvidence,
} from '../../../packages/shared/src/publication-evidence.ts';
import { InputError } from './git.ts';

export function evidenceFingerprint(page: PublicationEvidence) {
  // Observation time changes every read. Compare the actual records and page boundaries the person inspected.
  const items = [...page.items].sort((a, b) => a.id - b.id);
  return createHash('sha256')
    .update(
      JSON.stringify([
        page.kind,
        page.revision,
        page.page,
        page.more,
        page.kind === 'reviews' ? page.otherRevisions : 0,
        items,
      ]),
    )
    .digest('hex');
}
export class PublicationReceipts {
  private db: DatabaseSync;
  private now: () => number;
  private nextPrune = 0;
  constructor(db: DatabaseSync, now = Date.now) {
    this.db = db;
    this.now = now;
    db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS receipt_candidate ON integrations(project,id);
      CREATE TABLE IF NOT EXISTS publication_receipts(
      id TEXT PRIMARY KEY, project TEXT NOT NULL REFERENCES projects(id), report TEXT NOT NULL,
      revision TEXT NOT NULL, fingerprint TEXT NOT NULL, expires INTEGER NOT NULL, summary TEXT NOT NULL,
      UNIQUE(project,report,fingerprint), FOREIGN KEY(project,report) REFERENCES integrations(project,id) ON DELETE CASCADE);
      CREATE INDEX IF NOT EXISTS receipt_report ON publication_receipts(project,report,revision);
      CREATE INDEX IF NOT EXISTS receipt_expiry ON publication_receipts(expires)`);
    this.prune();
  }
  private prune(force = false) {
    const now = this.now();
    if (!force && now < this.nextPrune) return;
    this.db.prepare('DELETE FROM publication_receipts WHERE expires<=?').run(now);
    this.nextPrune = now + 60000;
  }
  list(project: string, report: string, revision: string | null): SharedPublicationEvidence[] {
    this.prune();
    if (!revision) return [];
    return this.db
      .prepare(
        'SELECT summary FROM publication_receipts WHERE project=? AND report=? AND revision=? AND expires>? ORDER BY rowid DESC',
      )
      .all(project, report, revision, this.now())
      .map((row) => JSON.parse(String(row.summary)));
  }
  share(
    project: string,
    report: string,
    viewer: { id: string; name: string },
    page: PublicationEvidence,
    expected: string,
  ) {
    const fingerprint = evidenceFingerprint(page);
    if (fingerprint !== expected)
      throw new InputError('GitHub evidence changed. Read the current page before sharing.', 409);
    this.prune(true);
    const old = this.db
      .prepare('SELECT summary FROM publication_receipts WHERE project=? AND report=? AND fingerprint=?')
      .get(project, report, fingerprint);
    if (old) return JSON.parse(String(old.summary)) as SharedPublicationEvidence;
    const counts = new Map<string, number>();
    const outcomes =
      page.kind === 'checks'
        ? page.items.map((r) => r.conclusion ?? r.status)
        : page.items.map((r) => r.state.toLowerCase());
    for (const outcome of outcomes) counts.set(outcome, 1 + (counts.get(outcome) ?? 0));
    const expires = this.now() + 30 * 86400000;
    const snapshot: SharedPublicationEvidence = {
      id: randomUUID(),
      kind: page.kind,
      revision: page.revision,
      page: page.page,
      more: page.more,
      observedAt: page.observedAt,
      sharedBy: viewer,
      expiresAt: new Date(expires).toISOString(),
      counts: Array.from(counts, ([outcome, count]) => ({ outcome, count })).sort((a, b) =>
        a.outcome.localeCompare(b.outcome),
      ),
      otherRevisions: page.kind === 'reviews' ? page.otherRevisions : 0,
    };
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare('INSERT INTO publication_receipts VALUES(?,?,?,?,?,?,?)')
        .run(snapshot.id, project, report, page.revision, fingerprint, expires, JSON.stringify(snapshot));
      this.db
        .prepare(
          'DELETE FROM publication_receipts WHERE id IN (SELECT id FROM publication_receipts WHERE project=? AND report=? ORDER BY rowid DESC LIMIT -1 OFFSET 6)',
        )
        .run(project, report);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    return snapshot;
  }
  remove(project: string, report: string, id: string) {
    if (
      !this.db
        .prepare('DELETE FROM publication_receipts WHERE project=? AND report=? AND id=?')
        .run(project, report, id).changes
    )
      throw new InputError('Shared evidence not found', 404);
    return { removed: true };
  }
}
