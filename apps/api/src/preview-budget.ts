import type { DatabaseSync } from 'node:sqlite';
import { InputError } from './git.ts';

/** Count dispatches to the isolated live browser. Session input and HMR never enter this counter. */
export class PreviewStartBudget {
  private lastPrune = '';

  private readonly db: DatabaseSync;
  private readonly clock: () => number;

  constructor(db: DatabaseSync, clock = Date.now) {
    this.db = db;
    this.clock = clock;
    db.exec(`CREATE TABLE IF NOT EXISTS live_preview_starts (
      day TEXT NOT NULL, scope TEXT NOT NULL, starts INTEGER NOT NULL CHECK(starts > 0),
      PRIMARY KEY(day, scope)
    ) WITHOUT ROWID`);
  }

  private scope(project: string, organization: string | undefined) {
    return organization ? 'organization/' + organization : 'project/' + project;
  }

  private exhausted() {
    return new InputError('Daily interactive preview start limit reached. Try again after 00:00 UTC.', 429);
  }

  used(project: string, organization?: string) {
    const day = new Date(this.clock()).toISOString().slice(0, 10);
    return Number(this.db.prepare('SELECT starts FROM live_preview_starts WHERE day=? AND scope=?')
      .get(day, this.scope(project, organization))?.starts ?? 0);
  }

  check(project: string, organization: string | undefined, limit: number) {
    if (this.used(project, organization) >= limit) throw this.exhausted();
  }

  admit(project: string, organization: string | undefined, limit: number) {
    if (limit === 0) throw this.exhausted();
    const day = new Date(this.clock()).toISOString().slice(0, 10);
    const scope = this.scope(project, organization);
    if (day !== this.lastPrune) {
      this.db.prepare('DELETE FROM live_preview_starts WHERE day < ?').run(day);
      this.lastPrune = day;
    }
    // A single conditional write arbitrates simultaneous starts, including the last available slot.
    const admission = this.db.prepare(`INSERT INTO live_preview_starts(day,scope,starts) VALUES(?,?,1)
      ON CONFLICT(day,scope) DO UPDATE SET starts=starts+1 WHERE starts < ?`).run(day, scope, limit);
    if (!admission.changes) throw this.exhausted();
  }
}
