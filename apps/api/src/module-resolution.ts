import ts from 'typescript';
import { posix } from 'node:path';
import type { Impact } from '../../../packages/shared/src/index.ts';
import { isProjectConfig } from './analysis-paths.ts';

interface Mapping { prefix: string; suffix: string; wildcard: boolean; targets: string[] }
interface Config { path: string; directory: string; baseUrl?: string; mappings: Mapping[] }
const substitutions: Record<string, string[]> = {
  '.js': ['.ts', '.tsx', '.d.ts'], '.jsx': ['.tsx'], '.mjs': ['.mts', '.d.mts'], '.cjs': ['.cts', '.d.cts'],
};
const extensions = ['.ts', '.tsx', '.d.ts', '.js', '.jsx', '.mts', '.cts', '.mjs', '.cjs'];
const object = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

function joinSource(directory: string, value: string) {
  if (posix.isAbsolute(value) || value.includes('\\')) return undefined;
  const path = posix.join(directory, value);
  if (path === '..' || path.startsWith('../')) return undefined;
  return path;
}

export function moduleResolution(snapshot: Map<string, string>, files: Map<string, string>) {
  const configs = new Map<string, Config>();
  const diagnostics: Impact['diagnostics'] = [];
  for (const [path, content] of snapshot) {
    if (!isProjectConfig(path)) continue;
    const directory = posix.dirname(path);
    const parsed = ts.parseConfigFileTextToJson(path, content);
    if (parsed.error) {
      const { file, start, code, messageText } = parsed.error;
      diagnostics.push({ path, code, line: file && start !== undefined ? file.getLineAndCharacterOfPosition(start).line + 1 : 1,
        message: ts.flattenDiagnosticMessageText(messageText, '\n') });
    }
    const options = object(object(parsed.config)?.compilerOptions);
    const mappings = Object.entries(object(options?.paths) ?? {}).flatMap(([key, value]) => {
      const parts = key.split('*');
      if (parts.length > 2 || !Array.isArray(value) || !key) return [];
      const targets = value.filter((target): target is string =>
        typeof target === 'string' && target.length > 0 && target.split('*').length <= parts.length);
      return targets.length ? [{ prefix: parts[0], suffix: parts[1] ?? '', wildcard: parts.length === 2, targets }] : [];
    }).sort((a, b) => Number(a.wildcard) - Number(b.wildcard) || b.prefix.length - a.prefix.length);
    const baseUrl = typeof options?.baseUrl === 'string' ? joinSource(directory, options.baseUrl) : undefined;
    // Keep even empty configs: the nearest project config defines the alias boundary.
    configs.set(directory, { path, directory, baseUrl, mappings });
  }

  const nearest = new Map<string, Config | undefined>();
  function configFor(from: string) {
    if (configs.size === 0) return undefined;
    let directory = posix.dirname(from);
    if (nearest.has(directory)) return nearest.get(directory);
    const start = directory;
    while (!configs.has(directory) && directory !== '.') {
      const parent = posix.dirname(directory);
      if (parent === directory) break;
      directory = parent;
    }
    const config = configs.get(directory);
    nearest.set(start, config);
    return config;
  }

  function probe(raw: string | undefined) {
    if (!raw) return undefined;
    const extension = posix.extname(raw);
    if (extension) return [raw, ...(substitutions[extension] ?? []).map(ext => raw.slice(0, -extension.length) + ext)]
      .find(path => files.has(path));
    return [raw, ...extensions.flatMap(ext => [raw + ext, raw + '/index' + ext])].find(path => files.has(path));
  }

  function resolve(from: string, specifier: string) {
    if (specifier === '.' || specifier === '..' || specifier.startsWith('./') || specifier.startsWith('../')) {
      return probe(joinSource(posix.dirname(from), specifier));
    }
    const config = configFor(from);
    if (!config) return undefined;
    const match = config.mappings.find(({ prefix, suffix, wildcard }) => wildcard
      ? specifier.length >= prefix.length + suffix.length && specifier.startsWith(prefix) && specifier.endsWith(suffix)
      : specifier === prefix);
    if (match) {
      const wildcard = specifier.slice(match.prefix.length, specifier.length - match.suffix.length);
      for (const pattern of match.targets) {
        const target = probe(joinSource(config.baseUrl ?? config.directory, pattern.replace('*', () => wildcard)));
        if (target) return target;
      }
    }
    return config.baseUrl ? probe(joinSource(config.baseUrl, specifier)) : undefined;
  }
  return { resolve, configFor, diagnostics };
}
