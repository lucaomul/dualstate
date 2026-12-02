import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { Workspace } from '../apps/api/src/workspace.ts';

const moduleCount = Number(process.argv[2] ?? 100);
const iterations = Number(process.argv[3] ?? 6);
if (!Number.isInteger(moduleCount) || moduleCount < 2 || moduleCount > 2_000 ||
    !Number.isInteger(iterations) || iterations < 2 || iterations > 20) {
  throw new Error('Usage: node scripts/benchmark.ts [2–2000 modules] [2–20 iterations]');
}
const directory = await mkdtemp(join(tmpdir(), 'dualstate-benchmark-'));
const workspace = new Workspace(directory);
try {
  const project = await workspace.create('Benchmark', Array.from({ length: moduleCount }, (_, index) => ({
    path: 'src/module' + index + '.ts',
    content: index === 0 ? 'export const value: number = 1;\n' :
      `import { value as prev } from './module${Math.floor((index - 1) / 8)}'; export const value: number = prev + 1;\n`,
  })));
  const state = await workspace.createState(project.id, 'Benchmark state', 'Benchmark');
  const draft = { path: 'src/module0.ts', revision: state.head, content: 'export const value: number = 2;\n' };
  const observations: number[] = [];
  for (let iteration = 0; iteration < iterations; iteration++) {
    const start = performance.now();
    const result = await workspace.impact(project.id, state.id, draft);
    observations.push(performance.now() - start);
    if (result.affected.length !== moduleCount - 1 || result.diagnostics.length) throw new Error('Unexpected benchmark result');
  }
  console.log(JSON.stringify({ node: process.version, modules: moduleCount, affected: moduleCount - 1, shape: '8-way dependency fanout',
    coldMs: Math.round(observations[0]), warmMs: observations.slice(1).map(Math.round) }));
} finally {
  workspace.close();
  await rm(directory, { force: true, recursive: true });
}
