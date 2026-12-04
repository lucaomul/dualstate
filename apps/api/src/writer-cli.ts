import { realpathSync } from 'node:fs';
import { activateWriterEpoch, parseWriterEpoch } from './writer-fence.ts';

process.umask(0o077);
const [operation, directory, previous, next, extra] = process.argv.slice(2);
try {
  if (operation !== 'activate' || !directory || previous === undefined || next === undefined || extra !== undefined) {
    throw new Error('Usage: writer activate <offline-data> <previous-epoch> <new-epoch>');
  }
  const result = activateWriterEpoch(realpathSync(directory), parseWriterEpoch(previous), parseWriterEpoch(next),
    process.env.DUALSTATE_WRITER_CREDENTIAL || undefined);
  console.log(JSON.stringify(result));
} catch (issue) {
  console.error(issue instanceof Error ? issue.message : 'Writer activation failed');
  process.exitCode = 1;
}
