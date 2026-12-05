import { z } from 'zod';
import type { PreviewRuntimeAvailability } from '../../../packages/shared/src/index.ts';
import { git, type tree } from './git.ts';

const toolVersions = z.record(z.string(), z.string());
const manifest = z.object({ dependencies: toolVersions.optional(), devDependencies: toolVersions.optional() });
const regularModes = new Set(['100644', '100755']);

export async function previewRuntime(repo: string, revision: string, files: Awaited<ReturnType<typeof tree>>): Promise<PreviewRuntimeAvailability> {
  const unsupported = (manifestDiagnostic: Extract<PreviewRuntimeAvailability, { runtime: null }>['manifestDiagnostic']) =>
    ({ revision, runtime: null, status: 'unsupported', manifestDiagnostic } as const);
  const entry = files.find(file => file.path === 'package.json');
  if (!entry) return unsupported('missing');
  if (!regularModes.has(entry.mode)) return unsupported('not_regular');
  if (entry.size > 64 * 1024) return unsupported('too_large');

  const text = await git(repo, 'cat-file', 'blob', entry.oid);
  let json: unknown;
  try { json = JSON.parse(text); } catch { return unsupported('invalid'); }
  const result = manifest.safeParse(json);
  if (!result.success) return unsupported('invalid');
  const tools = { ...result.data.dependencies, ...result.data.devDependencies };
  if (!Object.hasOwn(tools, 'vite')) return unsupported('vite_not_declared');

  const framework = ['svelte', 'vue', 'react'].find(name => Object.hasOwn(tools, name));
  return { revision, runtime: 'vite', status: 'worker_unavailable',
    framework: framework ? framework[0].toUpperCase() + framework.slice(1) + ' + Vite' : 'Vite',
    lockfile: files.some(file => file.path === 'package-lock.json' && regularModes.has(file.mode)) };
}
