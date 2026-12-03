import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { Workspace } from '../apps/api/src/workspace.ts';

const sizes = process.argv.slice(2).map(Number);
if (!sizes.length || sizes.some(size => !Number.isInteger(size) || size < 2 || size > 1_000)) {
  throw new Error('Usage: node scripts/preflight-benchmark.ts [2–1000 modules] …');
}
const rounds = 3;
for (const size of sizes) {
  const traces: Record<string, number[]> = {};
  async function measure<T>(operation: string, run: () => Promise<T>) {
    const start = performance.now();
    const result = await run();
    (traces[operation] ??= []).push(Math.round(performance.now() - start));
    return result;
  }
  for (let round = 0; round < rounds; round++) {
    const root = await mkdtemp(join(tmpdir(), 'dualstate-preflight-perf-'));
    const workspace = new Workspace(root);
    try {
      const modules = Array.from({ length: size }, (_, index) => ({
        path: 'src/module' + index + '.ts',
        content: index === 0 ? 'export const value: number = 1;\n' :
          `import { value as prev } from './module${Math.floor((index - 1) / 8)}'; export const value: number = prev + 1;\n`,
      }));
      const project = await measure('initialize', () => workspace.create('Fixture', [
        ...modules, { path: 'index.html', content: '<!doctype html><h1>Preview</h1>' },
      ]));
      await measure('repositoryProfile', () => workspace.discoverRepository(project.id, 'stable', project.stable));
      const first = await measure('state', () => workspace.createState(project.id, 'First', 'Fixture'));
      const second = await workspace.createState(project.id, 'Second', 'Fixture');
      const path = modules[0].path;
      const proposed = { path, content: 'export const value: number = 2;\n', revision: first.head };
      const impact = await measure('draftImpact', () => workspace.impact(project.id, first.id, proposed));
      if (impact.affected.length !== size - 1 || impact.diagnostics.length) throw new Error('Unexpected impact result');
      const saved = await workspace.save(project.id, first.id, path, proposed.content, first.head);
      await measure('staticPreview', () => workspace.applicationPreview(project.id, { state: first.id }, 'index.html', saved.revision));
      const candidate = await measure('cleanCandidate', () => workspace.preview(project.id, [first.id]));
      if (!candidate.candidate) throw new Error('Expected a clean candidate');
      await measure('passport', () => workspace.passport(project.id, candidate.id));
      await workspace.save(project.id, second.id, path, 'export const value: number = 3;\n', second.head);
      const conflict = await measure('conflictingCandidate', () => workspace.preview(project.id, [first.id, second.id]));
      if (!conflict.conflicts.includes(path)) throw new Error('Expected a Git conflict');
    } finally { workspace.close(); await rm(root, { force: true, recursive: true }); }
  }
  const memory = process.memoryUsage();
  console.log(JSON.stringify({ node: process.version, modules: size, rounds, milliseconds: traces, parentRssMiB: Math.round(memory.rss / 1024 ** 2) }));
}
