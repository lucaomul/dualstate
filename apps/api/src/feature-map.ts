import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { ConfirmedFeature } from '../../../packages/shared/src/feature-map.ts';
import type { RepositoryProfile } from '../../../packages/shared/src/index.ts';
import { InputError } from './git.ts';

export class FeatureMap {
  private db: DatabaseSync;
  constructor(db: DatabaseSync) {
    this.db = db;
    db.exec(`CREATE TABLE IF NOT EXISTS confirmed_features(
      project TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL COLLATE NOCASE,
      state TEXT NOT NULL, revision TEXT NOT NULL, evidence TEXT NOT NULL,
      confirmedBy TEXT NOT NULL, confirmedAt TEXT NOT NULL, version INTEGER NOT NULL,
      PRIMARY KEY(project,id),UNIQUE(project,name))`);
  }
  list(project: string): ConfirmedFeature[] {
    const rows = this.db
      .prepare(
        'SELECT id,name,state,revision,evidence,confirmedBy,confirmedAt,version FROM confirmed_features WHERE project=? ORDER BY name,id',
      )
      .all(project);
    return rows.map(
      (row) => ({ ...row, evidence: JSON.parse(String(row.evidence)) }) as unknown as ConfirmedFeature,
    );
  }
  get(project: string, id: string) {
    const feature = this.list(project).find((row) => row.id === id);
    if (!feature) throw new InputError('Confirmed feature not found', 404);
    return feature;
  }
  private unique(project: string, name: string, except = '') {
    if (
      this.db
        .prepare('SELECT 1 FROM confirmed_features WHERE project=? AND name=? AND id<>?')
        .get(project, name, except)
    )
      throw new InputError('This project already has a feature with that name', 409);
  }
  confirm(
    project: string,
    state: string,
    profile: RepositoryProfile,
    paths: string[],
    name: string,
    actor: string,
  ) {
    const evidence = profile.signals.filter((signal) => paths.includes(signal.path));
    if (evidence.length !== new Set(paths).size)
      throw new InputError('Choose evidence from this revision’s repository profile', 422);
    this.unique(project, name);
    if (
      Number(this.db.prepare('SELECT COUNT(*) n FROM confirmed_features WHERE project=?').get(project)?.n) >= 100
    )
      throw new InputError('Project feature limit reached', 429);
    const id = randomUUID(),
      at = new Date().toISOString();
    this.db
      .prepare('INSERT INTO confirmed_features VALUES(?,?,?,?,?,?,?,?,1)')
      .run(project, id, name, state, profile.revision, JSON.stringify(evidence), actor, at);
    return this.get(project, id);
  }
  rename(project: string, id: string, name: string, version: number) {
    this.get(project, id);
    this.unique(project, name, id);
    const result = this.db
      .prepare('UPDATE confirmed_features SET name=?,version=version+1 WHERE project=? AND id=? AND version=?')
      .run(name, project, id, version);
    if (!result.changes) throw new InputError('The feature changed. Reload before editing.', 409);
    return this.get(project, id);
  }
}
