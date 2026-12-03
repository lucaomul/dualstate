import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { Workspace } from '../apps/api/src/workspace.ts';

const root = await mkdtemp(join(tmpdir(), 'ds-forecast-benchmark-'));
const workspace = new Workspace(root);
try {
  const project = await workspace.create('Combination benchmark', [
    { path: 'types.ts', content: 'export interface Row { id: string }' },
  ]);
  const inputs = [];
  for (const name of ['client', 'service', 'list', 'detail']) {
    const state = await workspace.createState(project.id, name, 'Benchmark');
    const edit = await workspace.save(project.id, state.id, name + '.ts',
      "import type { Row } from './types'; export const rows: Row[] = [];", state.head);
    inputs.push({ id: state.id, head: edit.revision });
  }
  for (const count of [2, 3, 4]) {
    const runs = [];
    for (let attempt = 0; attempt < 4; attempt++) {
      const start = performance.now();
      const result = await workspace.forecast(project.id, project.stable, inputs.slice(0, count), () => {});
      if (result.reused !== (attempt > 0)) throw new Error('Unexpected cache result');
      runs.push(Math.round((performance.now() - start) * 10) / 10);
    }
    console.log(JSON.stringify({ states: count, coldMs: runs[0], cachedMs: runs.slice(1) }));
  }
} finally {
  workspace.close();
  await rm(root, { force: true, recursive: true });
}
