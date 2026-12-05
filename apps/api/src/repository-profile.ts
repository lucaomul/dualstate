import { posix } from 'node:path';
import type { RepositoryProfile } from '../../../packages/shared/src/index.ts';

const extensions = new Map([
  ['.ts', 'TypeScript'], ['.tsx', 'TypeScript'], ['.mts', 'TypeScript'], ['.cts', 'TypeScript'],
  ['.js', 'JavaScript'], ['.jsx', 'JavaScript'], ['.mjs', 'JavaScript'], ['.cjs', 'JavaScript'], ['.html', 'HTML'],
  ['.css', 'CSS'], ['.scss', 'SCSS'], ['.py', 'Python'], ['.go', 'Go'], ['.rs', 'Rust'], ['.java', 'Java'],
  ['.lua', 'Lua'], ['.astro', 'Astro'], ['.vue', 'Vue'], ['.svelte', 'Svelte'],
]);
const knownTools = new Map([
  ['next', 'Next.js'], ['react', 'React'], ['vite', 'Vite'], ['vue', 'Vue'], ['svelte', 'Svelte'],
  ['@sveltejs/kit', 'SvelteKit'], ['astro', 'Astro'], ['express', 'Express'], ['fastify', 'Fastify'],
]);
const configuration = /^(?:fxmanifest\.lua|pyproject\.toml|go\.mod|Cargo\.toml|svelte\.config\.[cm]?js|package\.json|(?:package-lock|tsconfig(?:\.[\w-]+)?)\.json|(?:vite|next|astro|vitest|playwright)\.config\.(?:[cm]?[jt]s)|pnpm-lock\.yaml|yarn\.lock)$/;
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

interface PackageRoot {
  path: string;
  text?: string;
}

export function repositoryProfile(revision: string, paths: string[], packageJson: string | undefined,
  nested: PackageRoot[] = [], packagesOmitted = 0): RepositoryProfile {
  const languages = new Map<string, number>();
  const signals: RepositoryProfile['signals'] = [];
  const frameworks: RepositoryProfile['frameworks'] = [];
  const scopes = new Map<string, Set<string>>();
  const manifests = new Set(paths.filter(path => posix.basename(path) === 'package.json'));
  function inspect({path, text}: PackageRoot): 'parsed' | 'unreadable' {
    if (text === undefined) return 'unreadable';
    try {
      const tools = dependencies(text);
      scopes.set(path, tools);
      for (const [dependency, name] of knownTools)
        if (tools.has(dependency)) frameworks.push({name, dependency, manifest:path});
      return 'parsed';
    } catch { return 'unreadable'; }
  }
  const manifest = manifests.has('package.json') ? inspect({path:'package.json', text:packageJson}) : 'missing';
  const packages = nested.map(root => ({path:root.path, status:inspect(root)}));
  let signalsOmitted = 0;
  for (const path of paths) {
    const language = extensions.get(posix.extname(path).toLowerCase());
    if (language) languages.set(language, (languages.get(language) ?? 0) + 1);
    let dir = posix.dirname(path);
    while (dir !== '.' && !manifests.has(dir + '/package.json')) dir = posix.dirname(dir);
    const tools = scopes.get(posix.join(dir, 'package.json'));
    const local = posix.relative(dir,path);
    let kind: RepositoryProfile['signals'][number]['kind'] | undefined;
    if (configuration.test(posix.basename(path))) kind = 'configuration';
    else if (testFile.test(path)) kind = 'test';
    else if (entry.test(local)) kind = 'entry';
    else if ((tools?.has('next') && /^(?:src\/)?(?:app\/(?:[^/]+\/)*(?:page|route)|pages\/(?:[^/]+\/)*[^/_][^/]*)\.[jt]sx?$/.test(local)) ||
        (tools?.has('astro') && /^src\/pages\/.+\.(?:astro|mdx?|[jt]s)$/.test(local)) ||
        (tools?.has('@sveltejs/kit') && /^src\/routes\/(?:[^/]+\/)*\+(?:page\.svelte|server\.[jt]s)$/.test(local))) kind = 'route';
    if (!kind) continue;
    if (signals.length < 200) signals.push({kind,path});
    else signalsOmitted++;
  }
  return { revision, files: paths.length, languages: [...languages].map(([name, files]) => ({ name, files }))
    .sort((a, b) => b.files - a.files || a.name.localeCompare(b.name)), frameworks, manifest, signals, signalsOmitted,
    ...(packages.length || packagesOmitted ? {packages,packagesOmitted} : {}) };
}
