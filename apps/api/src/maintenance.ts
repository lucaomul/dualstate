import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const workspaceLockFile = '.maintenance.sqlite';

export function lockWorkspace(root: string) {
  return lockMaintenanceFile(join(root, workspaceLockFile));
}

export function lockMaintenanceFile(file: string) {
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA busy_timeout=0; BEGIN IMMEDIATE;');
  } catch (issue) {
    db.close();
    if ((issue as { errcode?: number }).errcode === 5 || (issue instanceof Error && issue.message.includes('locked'))) {
      throw new Error('The workspace is in use. Stop the API or wait for maintenance to finish.', { cause: issue });
    }
    throw issue;
  }
  return () => db.close();
}
