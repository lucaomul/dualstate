import { createHash, timingSafeEqual } from 'node:crypto';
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
  const historyExists = db.prepare("SELECT 1 FROM sqlite_schema WHERE name='writer_promotions' AND type='table'").get();
  const receipt = historyExists && db.prepare('SELECT credential FROM writer_promotions WHERE epoch=?').get(row.epoch);
  if (historyExists && !receipt) throw new Error('Workspace writer promotion receipt is missing');
  const credential = receipt ? receipt.credential : null;
  if (credential !== null && (typeof credential !== 'string' || !/^[a-f0-9]{64}$/.test(credential))) {
    throw new Error('Workspace writer promotion receipt is invalid');
  }
  return { epoch: row.epoch, active: row.active === 1, credential };
}

function credentialDigest(value: string) {
  if (!/^[a-f0-9]{64}$/.test(value)) throw new Error('Writer activation credential must be 32 bytes encoded as lowercase hex');
  return createHash('sha256').update(value, 'utf8').digest('hex');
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
export function acquireWorkspaceWriter(root: string, expected?: number, credential?: string) {
  const unlock = lockWorkspace(root);
  try {
    const db = openExisting(root, true);
    if (!db) {
      if (expected !== undefined || credential !== undefined) throw new Error('Workspace writer fence has not been activated');
      return { unlock, epoch: undefined };
    }
    try {
      const current = readFence(db);
      if (!current.active || expected !== current.epoch) {
        throw new Error('Workspace writer epoch is stale, missing, or awaiting activation');
      }
      if (current.credential !== null && (!credential ||
        !timingSafeEqual(Buffer.from(current.credential, 'hex'), Buffer.from(credentialDigest(credential), 'hex')))) {
        throw new Error('Workspace writer activation credential does not match');
      }
      if (current.credential === null && credential !== undefined) throw new Error('Workspace writer epoch has no bound credential');
      return { unlock, epoch: current.epoch };
    } finally { db.close(); }
  } catch (issue) {
    unlock();
    throw issue;
  }
}

/** Invoke after the old host is fenced from the volume. This operation does not fence hosts. */
export function activateWriterEpoch(root: string, previous: number, next: number, credential?: string) {
  if (!Number.isSafeInteger(previous) || previous < 0 || !Number.isSafeInteger(next) || next <= previous) {
    throw new Error('The new writer epoch must exceed the previous epoch');
  }
  const digest = credential === undefined ? null : credentialDigest(credential);
  const unlock = lockWorkspace(root);
  try {
    const existing = openExisting(root, false);
    if (!existing && previous !== 0) throw new Error('Writer epoch does not match the volume');
    const db = existing ?? new DatabaseSync(join(root, writerFenceFile));
    try {
      db.exec('BEGIN IMMEDIATE');
      const empty = !db.prepare("SELECT 1 FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' LIMIT 1").get();
      const current = empty && previous === 0 ? undefined : readFence(db);
      if (current && current.epoch !== previous) throw new Error('Writer epoch does not match the volume');
      if (current?.credential && digest === null) throw new Error('A credential-bound writer cannot be promoted without a new credential');
      db.exec(`CREATE TABLE IF NOT EXISTS writer_fence(id INTEGER PRIMARY KEY CHECK(id=1),
          epoch INTEGER NOT NULL CHECK(epoch>0), active INTEGER NOT NULL CHECK(active IN (0,1)));
        CREATE TABLE IF NOT EXISTS writer_promotions(epoch INTEGER PRIMARY KEY CHECK(epoch>0),
          previous INTEGER NOT NULL CHECK(previous>=0 AND previous<epoch), activated INTEGER NOT NULL,
          credential TEXT UNIQUE);`);
      if (digest && db.prepare('SELECT 1 FROM writer_promotions WHERE credential=?').get(digest)) {
        throw new Error('Writer promotion requires a previously unused credential');
      }
      db.prepare('INSERT INTO writer_promotions VALUES(?,?,?,?)').run(next, previous, Date.now(), digest);
      db.prepare('INSERT INTO writer_fence VALUES(1,?,1) ON CONFLICT(id) DO UPDATE SET epoch=excluded.epoch,active=1').run(next);
      db.exec('COMMIT');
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
