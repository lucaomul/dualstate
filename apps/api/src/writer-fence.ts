import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { lockWorkspace } from './maintenance.ts';

export const writerFenceFile = 'writer-fence.sqlite';

export function parseWriterEpoch(value: string) {
  if (!/^(0|[1-9][0-9]*)$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new Error('Writer epoch must be a nonnegative safe integer');
  }
  return Number(value);
}

function readFence(db: DatabaseSync) {
  const row = db.prepare('SELECT epoch, active FROM writer_fence WHERE id=1').get();
  if (!row || typeof row.epoch !== 'number' || !Number.isSafeInteger(row.epoch) ||
      row.epoch < 1 || (row.active !== 0 && row.active !== 1)) {
    throw new Error('Workspace writer fence is invalid');
  }
  return { epoch: row.epoch, active: row.active === 1 };
}

function openExisting(root: string, readOnly: boolean) {
  const path = join(root, writerFenceFile);
  let file;
  try {
    file = lstatSync(path);
  } catch (issue) {
    if ((issue as { code?: string }).code === 'ENOENT') return;
    throw issue;
  }
  if (!file.isFile()) throw new Error('Workspace writer fence must be a regular file');
  return new DatabaseSync(path, { readOnly });
}

/** The local lock serializes startup, maintenance, and promotion on a storage-fenced volume. */
export function acquireWorkspaceWriter(root: string, expected?: number) {
  const unlock = lockWorkspace(root);
  try {
    const db = openExisting(root, true);
    if (!db) {
      if (expected !== undefined) throw new Error('Workspace writer fence has not been activated');
      return { unlock, epoch: undefined };
    }
    try {
      const current = readFence(db);
      if (!current.active || expected !== current.epoch) {
        throw new Error('Workspace writer epoch is stale, missing, or awaiting activation');
      }
      return { unlock, epoch: current.epoch };
    } finally { db.close(); }
  } catch (issue) {
    unlock();
    throw issue;
  }
}

/** Invoke after the old host is fenced from the volume. This operation does not fence hosts. */
export function activateWriterEpoch(root: string, previous: number, next: number) {
  if (!Number.isSafeInteger(previous) || previous < 0 || !Number.isSafeInteger(next) || next <= previous) {
    throw new Error('The new writer epoch must exceed the previous epoch');
  }
  const unlock = lockWorkspace(root);
  try {
    const existing = openExisting(root, false);
    if (!existing && previous !== 0) throw new Error('Writer epoch does not match the volume');
    const db = existing ?? new DatabaseSync(join(root, writerFenceFile));
    try {
      if (existing) {
        if (readFence(db).epoch !== previous) throw new Error('Writer epoch does not match the volume');
        db.prepare('UPDATE writer_fence SET epoch=?,active=1 WHERE id=1').run(next);
      } else {
        db.exec(`BEGIN IMMEDIATE;
          CREATE TABLE writer_fence(id INTEGER PRIMARY KEY CHECK(id=1), epoch INTEGER NOT NULL CHECK(epoch>0),
            active INTEGER NOT NULL CHECK(active IN (0,1))); `);
        db.prepare('INSERT INTO writer_fence VALUES(1,?,1)').run(next);
        db.exec('COMMIT');
      }
      return { epoch: next };
    } finally { db.close(); }
  } finally { unlock(); }
}

/** A fenced backup preserves its recorded floor but requires deliberate reactivation. */
export function suspendRestoredWriter(root: string) {
  const db = openExisting(root, false);
  if (!db) return;
  try {
    readFence(db);
    db.exec('UPDATE writer_fence SET active=0 WHERE id=1');
  } finally { db.close(); }
}
