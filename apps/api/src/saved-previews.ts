import { DatabaseSync } from 'node:sqlite';
import { InputError } from './git.ts';
export interface RenderedOutput {
  revision: string;
  entry: string;
  document: string;
  runtime: string;
  limitations: string[];
}
export class SavedPreviews {
  private db: DatabaseSync;
  private purgeTimer: NodeJS.Timeout;
  constructor(file: string) {
    this.db = new DatabaseSync(file);
    this.db.exec(`PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS frames(project TEXT NOT NULL,revision TEXT NOT NULL,saved INTEGER NOT NULL,expires INTEGER NOT NULL,output TEXT NOT NULL,PRIMARY KEY(project,revision));
      CREATE INDEX IF NOT EXISTS frame_expiration ON frames(expires);`);
    this.clean();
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
  read(project: string, revision: string): RenderedOutput {
    const row = this.db
      .prepare('SELECT output FROM frames WHERE project=? AND revision=? AND expires>?')
      .get(project, revision, Date.now());
    if (!row) throw new InputError('No saved render is available for that revision', 404);
    return JSON.parse(String(row.output));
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
  remove(project: string, revision: string) {
    if (!this.db.prepare('DELETE FROM frames WHERE project=? AND revision=?').run(project, revision).changes)
      throw new InputError('Saved render not found', 404);
    return { removed: true };
  }
}
