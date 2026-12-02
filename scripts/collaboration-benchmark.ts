import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import * as Y from 'yjs';
import { Collaboration } from '../apps/api/src/collaboration.ts';

const directory = await mkdtemp(join(tmpdir(), 'dualstate-collaboration-benchmark-'));
const service = new Collaboration(join(directory, 'shared.sqlite'));
const doc = new Y.Doc();
try {
  const size = Number(process.argv[2] ?? 50_000);
  const samples = Number(process.argv[3] ?? 250);
  if (!Number.isInteger(size) || size < 0 || size > 200_000 || !Number.isInteger(samples) || samples < 1 || samples > 1_000) {
    throw new Error('Use an initial size of 0–200,000 and 1–1,000 samples.');
  }
  const key = { project: 'benchmark', state: 'shared', path: 'example.ts' };
  const initial = service.open(key, '// sample\n'.padEnd(size, ' '));
  Y.applyUpdate(doc, Buffer.from(initial.update!, 'base64'));
  let version = initial.version;
  const times = [];
  let updateBytes = 0;
  for (let index = 0; index < samples; index++) {
    const vector = Y.encodeStateVector(doc);
    doc.getText('source').insert(0, '// edit ' + index + '\n');
    const update = Buffer.from(Y.encodeStateAsUpdate(doc, vector)).toString('base64');
    const start = performance.now();
    const response = service.sync(key, update, version, Buffer.from(vector).toString('base64'));
    times.push(performance.now() - start);
    version = response.version;
    updateBytes = Buffer.byteLength(response.update!, 'base64');
  }
  times.sort((a, b) => a - b);
  const percentile = (fraction: number) => Number(times[Math.ceil(fraction * times.length) - 1].toFixed(2));
  console.log(JSON.stringify({ initialBytes: size, samples, p50Ms: percentile(.5), p95Ms: percentile(.95), updateBytes }));
} finally {
  doc.destroy();
  service.close();
  await rm(directory, { recursive: true, force: true });
}
