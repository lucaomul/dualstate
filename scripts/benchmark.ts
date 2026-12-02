import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { Workspace } from '../apps/api/src/workspace.ts';

const directory = await mkdtemp(join(tmpdir(), 'dualstate-benchmark-'));
const workspace = new Workspace(directory);
try {
  const project = await workspace.create('Benchmark', Array.from({ length: 100 }, (_, index) => ({
    path: 'src/module' + index + '.ts',
    content: index === 0 ? 'export const value = 1;\n' :
      `import { value as prev } from './module${index - 1}'; export const value = prev + 1;\n`,
  })));
  const state = await workspace.createState(project.id, 'Benchmark state', 'Benchmark');
  const draft = { path: 'src/module0.ts', revision: state.head, content: 'export const value = 2;\n' };
  const observations: number[] = [];
  for (let iteration = 0; iteration < 6; iteration++) {
    const start = performance.now();
    const result = await workspace.impact(project.id, state.id, draft);
    observations.push(performance.now() - start);
    if (result.affected.length !== 99 || result.diagnostics.length) throw new Error('Unexpected benchmark result');
  }
  console.log(JSON.stringify({ node: process.version, modules: 100, affected: 99,
    coldMs: Math.round(observations[0]), warmMs: observations.slice(1).map(Math.round) }));
} finally {
  workspace.close();
  await rm(directory, { force: true, recursive: true });
}
