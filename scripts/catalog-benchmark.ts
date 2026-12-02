import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { Workspace } from '../apps/api/src/workspace.ts';

const directory = await mkdtemp(join(tmpdir(), 'dualstate-catalog-benchmark-'));
const projectCount = 8;
const statesPerProject = 8;
let workspace = new Workspace(directory);
try {
  for (let index = 0; index < projectCount; index++) {
    const project = await workspace.create('Project ' + index, []);
    for (let stateIndex = 0; stateIndex < statesPerProject; stateIndex++) {
      const state = await workspace.createState(project.id, 'State ' + stateIndex, 'Benchmark');
      await workspace.save(project.id, state.id, 'src/example.ts', 'export const value = ' + stateIndex + ';', state.head);
    }
  }
  workspace.close();
  workspace = new Workspace(directory);
  const runs: number[] = [];
  for (let iteration = 0; iteration < 4; iteration++) {
    const start = performance.now();
    const projects = await workspace.list();
    runs.push(Math.round(performance.now() - start));
    if (projects.length !== projectCount || projects.some(project => project.states.length !== statesPerProject ||
      project.states.some(state => state.changes.length !== 1))) throw new Error('Unexpected catalog result');
  }
  console.log(JSON.stringify({ node: process.version, projects: projectCount, states: projectCount * statesPerProject,
    coldMs: runs[0], warmMs: runs.slice(1) }));
} finally {
  workspace.close();
  await rm(directory, { force: true, recursive: true });
}
