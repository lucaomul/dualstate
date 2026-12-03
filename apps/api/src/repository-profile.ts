import { posix } from 'node:path';
import type { RepositoryProfile } from '../../../packages/shared/src/index.ts';

const extensions = new Map([
  ['.ts', 'TypeScript'], ['.tsx', 'TypeScript'], ['.mts', 'TypeScript'], ['.cts', 'TypeScript'],
  ['.js', 'JavaScript'], ['.jsx', 'JavaScript'], ['.mjs', 'JavaScript'], ['.cjs', 'JavaScript'], ['.html', 'HTML'],
  ['.css', 'CSS'], ['.scss', 'SCSS'], ['.py', 'Python'], ['.go', 'Go'], ['.rs', 'Rust'], ['.java', 'Java'],
  ['.vue', 'Vue'], ['.svelte', 'Svelte'],
]);
const knownTools = new Map([
  ['next', 'Next.js'], ['react', 'React'], ['vite', 'Vite'], ['vue', 'Vue'], ['svelte', 'Svelte'],
  ['@sveltejs/kit', 'SvelteKit'], ['astro', 'Astro'], ['express', 'Express'], ['fastify', 'Fastify'],
]);
const configuration = /^(?:package\.json|(?:package-lock|tsconfig(?:\.[\w-]+)?)\.json|(?:vite|next|astro|vitest|playwright)\.config\.(?:[cm]?[jt]s)|pnpm-lock\.yaml|yarn\.lock)$/;
const entry = /^(?:index\.html|(?:src\/)?(?:main|index)\.(?:[cm]?[jt]s|[jt]sx))$/;
const testFile = /(?:\.(?:spec|test)\.[^/]+$|(?:^|\/)__tests__\/)/;

function dependencies(value: string) {
  const json: unknown = JSON.parse(value);
  if (!json || typeof json !== 'object' || Array.isArray(json)) throw new SyntaxError('Expected an object manifest');
  const packages = new Set<string>();
  for (const section of ['dependencies', 'devDependencies'] as const) {
    const field = (json as Record<string, unknown>)[section];
    if (!field || typeof field !== 'object' || Array.isArray(field)) continue;
    for (const [name, version] of Object.entries(field)) if (typeof version === 'string') packages.add(name);
  }
  return packages;
}

export function repositoryProfile(revision: string, paths: string[], packageJson: string | undefined): RepositoryProfile {
  const languages = new Map<string, number>();
  const signals: RepositoryProfile['signals'] = [];
  let manifest: RepositoryProfile['manifest'] = paths.includes('package.json') ? 'unreadable' : 'missing';
  let packages = new Set<string>();
  if (packageJson !== undefined) {
    try { packages = dependencies(packageJson); manifest = 'parsed'; } catch { /* Invalid project data is reported as unreadable. */ }
  }
  const frameworks = [...knownTools].flatMap(([dependency, name]) =>
    packages.has(dependency) ? [{ name, manifest: 'package.json', dependency }] : []);
  let signalsOmitted = 0;
  for (const path of paths) {
    const language = extensions.get(posix.extname(path).toLowerCase());
    if (language) languages.set(language, (languages.get(language) ?? 0) + 1);
    let kind: RepositoryProfile['signals'][number]['kind'] | undefined;
    if (configuration.test(posix.basename(path))) kind = 'configuration';
    else if (testFile.test(path)) kind = 'test';
    else if (entry.test(path)) kind = 'entry';
    else if ((packages.has('next') && /^(?:src\/)?(?:app\/(?:[^/]+\/)*(?:page|route)|pages\/(?:[^/]+\/)*[^/_][^/]*)\.[jt]sx?$/.test(path)) ||
        (packages.has('astro') && /^src\/pages\/.+\.(?:astro|mdx?|[jt]s)$/.test(path))) kind = 'route';
    if (!kind) continue;
    if (signals.length < 200) signals.push({ kind, path });
    else signalsOmitted++;
  }
  return { revision, files: paths.length, languages: [...languages].map(([name, files]) => ({ name, files }))
    .sort((a, b) => b.files - a.files || a.name.localeCompare(b.name)), frameworks, manifest, signals, signalsOmitted };
}
