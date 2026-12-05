import { createHash } from 'node:crypto';
import { z } from 'zod';
import { DatabaseSync } from 'node:sqlite';
import { InputError } from './git.ts';
export interface RenderedOutput {
  revision: string;
  entry: string;
  document: string;
  runtime: string;
  limitations: string[];
}
const outputSchema = z.object({
  revision: z.string(), entry: z.string(), document: z.string(), runtime: z.literal('vite-react-ssr'),
  limitations: z.array(z.string()).max(32),
});
const digest = (output: string) => createHash('sha256').update(output).digest('hex');

export class SavedPreviews {
  private db: DatabaseSync;
  private purgeTimer: NodeJS.Timeout;
  constructor(file: string) {
    this.db = new DatabaseSync(file);
    this.db.exec(`PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS frames(project TEXT NOT NULL,revision TEXT NOT NULL,saved INTEGER NOT NULL,expires INTEGER NOT NULL,output TEXT NOT NULL,PRIMARY KEY(project,revision));
      CREATE INDEX IF NOT EXISTS frame_expiration ON frames(expires);
      CREATE TABLE IF NOT EXISTS approved_frames(
        project TEXT NOT NULL, report TEXT NOT NULL, revision TEXT NOT NULL, saved INTEGER NOT NULL,
        output TEXT NOT NULL, sha256 TEXT NOT NULL, PRIMARY KEY(project,report)
      ) STRICT;`);
    this.clean();
    // Preserve the five-column frames table for older writers and offline rollback.
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const firstMigration = this.db.prepare('PRAGMA user_version').get()?.user_version === 0 &&
        !this.db.prepare("SELECT 1 FROM sqlite_schema WHERE name='frame_integrity'").get();
      this.db.exec(`CREATE TABLE IF NOT EXISTS frame_integrity(project TEXT, revision TEXT, sha256 TEXT, legacy INTEGER,
        PRIMARY KEY(project,revision));
        CREATE TRIGGER IF NOT EXISTS frame_deleted AFTER DELETE ON frames BEGIN
          DELETE FROM frame_integrity WHERE project=old.project AND revision=old.revision; END;`);
      if (firstMigration) {
        const legacy = this.db.prepare(`SELECT project,revision,output FROM frames
          WHERE length(CAST(output AS BLOB))<=524288 ORDER BY saved DESC,rowid DESC LIMIT 128`).iterate();
        const insert = this.db.prepare('INSERT INTO frame_integrity VALUES(?,?,?,1)');
        for (const row of legacy) insert.run(row.project, row.revision, digest(String(row.output)));
      }
      if (this.db.prepare('PRAGMA user_version').get()?.user_version === 0) this.db.exec('PRAGMA user_version=1');
      this.db.exec('COMMIT');
    } catch (issue) { this.db.exec('ROLLBACK'); this.db.close(); throw issue; }
    this.purgeTimer = setInterval(() => this.clean(), 3600000).unref();
  }
  close() {
    clearInterval(this.purgeTimer);
    this.db.close();
  }
  clean() {
    this.db.prepare('DELETE FROM frames WHERE expires<=?').run(Date.now());
  }
  private metadata(project: string, revision: string) {
    return this.db
      .prepare('SELECT saved,expires FROM frames WHERE project=? AND revision=? AND expires>?')
      .get(project, revision, Date.now());
  }
  expiration(project: string, revision: string) {
    return Number(this.metadata(project, revision)?.expires) || null;
  }
  inventory(project: string) {
    return this.db.prepare(`SELECT revision,saved,expires,sha256 FROM frames JOIN frame_integrity USING(project,revision)
      WHERE project=? AND expires>? ORDER BY saved DESC, frames.rowid DESC LIMIT 16`).all(project, Date.now());
  }
  lookup(project: string, revision: string) {
    const row = this.db.prepare(`SELECT CASE WHEN length(CAST(output AS BLOB))<=524288 THEN output END AS output,
      saved,expires,sha256,legacy FROM frames LEFT JOIN frame_integrity USING(project,revision)
      WHERE project=? AND revision=? AND expires>?`).get(project, revision, Date.now());
    if (!row) throw new InputError('No saved render is available for that revision', 404);
    const raw = row.output;
    if (typeof raw === 'string' && digest(raw) === row.sha256) {
      try {
        const output = outputSchema.parse(JSON.parse(raw));
        if (output.revision === revision) return { output, legacy: !!row.legacy, saved: Number(row.saved), expires: Number(row.expires), sha256: String(row.sha256) };
      } catch { /* Fail closed for malformed historical data. */ }
    }
    throw new InputError('Saved render failed integrity verification', 409);
  }
  read(project: string, revision: string): RenderedOutput {
    return this.lookup(project, revision).output;
  }
  save(project: string, revision: string, result: RenderedOutput) {
    if (result.revision !== revision) throw new InputError('Render revision changed', 409);
    const output = JSON.stringify(result);
    if (Buffer.byteLength(output) > 524288) throw new InputError('Rendered snapshot exceeds the retention limit', 413);
    this.clean();
    const at = Date.now(),
      expires = at + 7 * 86_400_000;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('INSERT OR REPLACE INTO frames VALUES(?,?,?,?,?)').run(project, revision, at, expires, output);
      this.db.prepare('INSERT OR REPLACE INTO frame_integrity VALUES(?,?,?,0)').run(project, revision, digest(output));
      this.db
        .prepare(
          'DELETE FROM frames WHERE project=? AND rowid NOT IN (SELECT rowid FROM frames WHERE project=? ORDER BY saved DESC,rowid DESC LIMIT 16)',
        )
        .run(project, project);
      this.db.exec(
        'DELETE FROM frames WHERE rowid NOT IN (SELECT rowid FROM frames ORDER BY saved DESC,rowid DESC LIMIT 128)',
      );
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    return { revision, saved: at, expires };
  }
  archived(project: string, report: string, revision: string) {
    const row = this.db.prepare(`SELECT revision,saved,sha256,
      CASE WHEN length(CAST(output AS BLOB))<=524288 THEN output END AS output
      FROM approved_frames WHERE project=? AND report=?`).get(project,report);
    if (!row) return null;
    const raw = row.output;
    if (row.revision === revision && typeof raw === 'string' &&
        digest(JSON.stringify([project,report,revision,row.saved,raw])) === row.sha256) {
      try {
        const output = outputSchema.parse(JSON.parse(raw));
        if (output.revision === revision) return { ...output, project, report, saved:Number(row.saved), sha256:String(row.sha256) };
      } catch { /* Corrupt archived bytes cannot be replayed. */ }
    }
    throw new InputError('Archived render failed integrity verification',409);
  }

  archive(project: string, report: string, revision: string, output: RenderedOutput) {
    const raw = JSON.stringify(outputSchema.parse(output));
    if (output.revision !== revision) throw new InputError('Render revision changed',409);
    if (Buffer.byteLength(raw) > 524288) throw new InputError('Archived render exceeds 512 KiB',413);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (!this.archived(project,report,revision)) {
        const counts = this.db.prepare('SELECT count(*) AS total,count(*) FILTER (WHERE project=?) AS local FROM approved_frames').get(project)!;
        if (Number(counts.local) >= 16 || Number(counts.total) >= 128)
          throw new InputError('Protected render storage is full',507);
        const saved = Date.now();
        const sha = digest(JSON.stringify([project,report,revision,saved,raw]));
        this.db.prepare('INSERT INTO approved_frames VALUES(?,?,?,?,?,?)').run(project,report,revision,saved,raw,sha);
      }
      const result = this.archived(project,report,revision)!;
      this.db.exec('COMMIT');
      return result;
    } catch (issue) { this.db.exec('ROLLBACK'); throw issue; }
  }

  remove(project: string, revision: string) {
    if (!this.db.prepare('DELETE FROM frames WHERE project=? AND revision=?').run(project, revision).changes)
      throw new InputError('Saved render not found', 404);
    return { removed: true };
  }
}
