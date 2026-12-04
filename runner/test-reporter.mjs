import { relative } from 'node:path';

export default async function* report(source) {
  yield 'DUALSTATE_TEST {"kind":"framework","name":"node"}\n';
  for await (const event of source) {
    const { type, data } = event;
    let item;
    if (type === 'test:summary' && data.file === undefined) item = { kind: 'end' };
    if ((type === 'test:pass' || type === 'test:fail') && data.details?.type !== 'suite' && data.file) {
      const file = relative(process.cwd(), data.file);
      const error = data.details?.error;
      item = { kind: 'test', file, name: String(data.name).slice(0, 180), line: data.line ?? 0,
        status: data.skip || data.todo ? 'skipped' : type === 'test:pass' ? 'passed' : 'failed',
        durationMs: Math.max(0, Math.round(data.details?.duration_ms ?? 0)),
        ...(error && { error: String(error.cause?.message ?? error.message).slice(0, 480) }) };
    }
    if (type === 'test:stdout' || type === 'test:stderr')
      item = { kind: 'output', text: String(data.message).slice(0, 512) };
    if (item) yield 'DUALSTATE_TEST ' + JSON.stringify(item) + '\n';
  }
}
