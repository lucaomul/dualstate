import { z } from 'zod';
import type { PreviewRuntimeAvailability } from '../../../packages/shared/src/index.ts';

const toolVersions = z.record(z.string(), z.string());
const manifest = z.object({ dependencies: toolVersions.optional(), devDependencies: toolVersions.optional() });
type RuntimeCapability = Omit<Extract<PreviewRuntimeAvailability, { runtime: 'vite' }>, 'revision'>;

interface PreviewRuntimeAdapter {
  inspect(manifest: string | undefined, lockfile: boolean): RuntimeCapability | undefined;
}

const vite: PreviewRuntimeAdapter = {
  inspect(text, lockfile) {
    if (!text) return undefined;
    let json: unknown;
    try { json = JSON.parse(text); } catch { return undefined; }
    const result = manifest.safeParse(json);
    if (!result.success) return undefined;
    const tools = { ...result.data.dependencies, ...result.data.devDependencies };
    if (!Object.hasOwn(tools, 'vite')) return undefined;
    return { runtime: 'vite', status: 'worker_unavailable', framework: Object.hasOwn(tools, 'svelte') ? 'Svelte + Vite' : Object.hasOwn(tools, 'vue') ? 'Vue + Vite' : Object.hasOwn(tools, 'react') ? 'React + Vite' : 'Vite',
      lockfile };
  },
};

export function previewRuntime(revision: string, text?: string, lockfile = false): PreviewRuntimeAvailability {
  return { revision, ...(vite.inspect(text, lockfile) ?? { runtime: null, status: 'unsupported' }) };
}
