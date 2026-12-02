import { createBackup, restoreBackup, verifyBackup } from './backup.ts';

process.umask(0o077);
const [operation, source, destination, extra] = process.argv.slice(2);
try {
  if (extra || !source || !['create', 'verify', 'restore'].includes(operation) ||
      (operation === 'verify' ? Boolean(destination) : !destination)) {
    throw new Error('Usage: backup create <offline-data> <new-backup> | verify <backup> | restore <backup> <new-data>');
  }
  if (operation === 'verify') {
    const { files } = await verifyBackup(source);
    console.log(JSON.stringify({ verified: true, files }));
  } else {
    const result = await (operation === 'create' ? createBackup : restoreBackup)(source, destination!);
    console.log(JSON.stringify(result));
  }
} catch (issue) {
  console.error(issue instanceof Error ? issue.message : 'Backup operation failed');
  process.exitCode = 1;
}
