import { expect, it } from 'vitest';
import { analyze } from './impact.ts';

it('resolves exact and wildcard aliases from the closest checked-in project config', () => {
  const sources = new Map([
    ['tsconfig.json', '{"compilerOptions":{"baseUrl":".","paths":{"@shared/*":["shared/*"],"@shared/model":["shared/model.ts"]}}}'],
    ['shared/model.ts', 'export interface Session { token: string }'],
    ['shared/fallback.ts', 'export const found = true;'],
    ['root.ts', "import { found } from '@shared/fallback'; export const root = found;"],
    ['apps/frontend/tsconfig.json', '{// scoped config\n"compilerOptions":{"paths":{"@shared/*":["./lib/*"]}}}'],
    ['apps/frontend/lib/model.ts', 'export interface Session { token: string }'],
    ['apps/frontend/screen.ts', "import type { Session } from '@shared/model'; export const use = (x: Session): string => x.token;"],
    ['apps/service/index.ts', "import type { Session } from '@shared/model'; export const read = (x: Session) => x.token;"],
  ]);
  const modified = new Map(sources).set('apps/frontend/lib/model.ts', 'export interface Session { token: number }');
  const impact = analyze(sources, modified, ['apps/frontend/lib/model.ts']);
  expect(impact.edges).toEqual(expect.arrayContaining([
    { from: 'root.ts', to: 'shared/fallback.ts' },
    { from: 'apps/frontend/screen.ts', to: 'apps/frontend/lib/model.ts' },
    { from: 'apps/service/index.ts', to: 'shared/model.ts' },
  ]));
  expect(impact.affected).toEqual([{ path: 'apps/frontend/screen.ts', distance: 1 }]);
  expect(impact.diagnostics).toEqual([expect.objectContaining({ path: 'apps/frontend/screen.ts', code: 2322 })]);
});

it('traces config edits to consumers, reports unresolved aliases, and never reads an escaped target', () => {
  const base = new Map([
    ['pkg/tsconfig.json', '{"compilerOptions":{"paths":{"@name":["./contract.ts"]}}}'],
    ['pkg/contract.ts', 'export const value = 1;'],
    ['pkg/consumer.ts', "import { value } from '@name'; export const derived = value;"],
    ['pkg/consumer.test.ts', "import { derived } from './consumer'; export const observed = derived;"],
  ]);
  const after = new Map(base).set('pkg/tsconfig.json', '{"compilerOptions":{"paths":{"@name":["../../contract.ts","/pkg/contract.ts"]}}}');
  const report = analyze(base, after, ['pkg/tsconfig.json']);
  expect(report.edges).not.toContainEqual({ from: 'pkg/consumer.ts', to: 'pkg/contract.ts' });
  expect(report.affected).toContainEqual({ path: 'pkg/consumer.ts', distance: 1 });
  expect(report.tests).toEqual(['pkg/consumer.test.ts']);
  expect(report.diagnostics).toEqual([expect.objectContaining({ path: 'pkg/consumer.ts', code: 2307 })]);
  expect(report.unsupported).toEqual([]);
});

it('reports new configuration syntax errors without loading config extensions', () => {
  const before = new Map([['tsconfig.json', '{"extends":"some-unavailable-package/tsconfig"}']]);
  const after = new Map([['tsconfig.json', '{"compilerOptions":']]);
  const report = analyze(before, after, ['tsconfig.json']);
  expect(report.diagnostics).toEqual([expect.objectContaining({ path: 'tsconfig.json', line: 1 })]);
});
