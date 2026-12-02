import ts from 'typescript';
import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import type { Impact } from '../../../packages/shared/src/index.ts';

interface Parsed { imports: string[]; exports: string[]; symbols: Map<string, string> }
export interface LanguageAdapter {
  supports(path: string): boolean;
  parse(path: string, content: string): Parsed;
}
const tsAdapter: LanguageAdapter = {
  supports: path => /\.(?:[cm]?[jt]s|[jt]sx)$/.test(path),
  parse(path, content) {
    const source = ts.createSourceFile(path, content, ts.ScriptTarget.Latest, true);
    const imports = new Set<string>();
    const exports = new Set<string>();
    const symbols = new Map<string, string>();
    const record = (name: string, node: ts.Node) => {
      symbols.set(name, [symbols.get(name), node.getText(source)].filter(Boolean).join('\n'));
    };
    for (const statement of source.statements) {
      if ((ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) &&
          statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier)) {
        imports.add(statement.moduleSpecifier.text);
      }
      if (ts.isExportDeclaration(statement) && statement.exportClause) {
        const clause = statement.exportClause;
        if (ts.isNamedExports(clause)) for (const item of clause.elements) exports.add(item.name.text);
        else exports.add(clause.name.text);
      }
      if (ts.isExportAssignment(statement) && !statement.isExportEquals) exports.add('default');
      const modifiers = ts.canHaveModifiers(statement) ? ts.getModifiers(statement) : undefined;
      const exported = modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword);
      const isDefault = modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.DefaultKeyword);
      if (exported && isDefault) exports.add('default');
      const names = ts.isVariableStatement(statement)
        ? statement.declarationList.declarations.map(node => node.name)
        : 'name' in statement && statement.name ? [statement.name] : [];
      for (const name of names) {
        if (!ts.isIdentifier(name as ts.Node)) continue;
        const identifier = (name as ts.Identifier).text;
        record(identifier, statement);
        if (exported && !isDefault) exports.add(identifier);
      }
    }
    function visit(node: ts.Node) {
      if (ts.isCallExpression(node) && node.arguments.length === 1 && ts.isStringLiteralLike(node.arguments[0]) &&
          (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
            (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) {
        imports.add(node.arguments[0].text);
      }
      if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference) &&
          ts.isStringLiteralLike(node.moduleReference.expression)) imports.add(node.moduleReference.expression.text);
      ts.forEachChild(node, visit);
    }
    visit(source);
    return { imports: [...imports], exports: [...exports], symbols };
  },
};
const cache = new Map<string, Parsed>();
function parse(path: string, content: string) {
  const key = `${path}:${createHash('sha256').update(content).digest('hex')}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const parsed = tsAdapter.parse(path, content);
  if (cache.size >= 300) cache.delete(cache.keys().next().value!);
  cache.set(key, parsed);
  return parsed;
}

function resolve(from: string, specifier: string, files: Map<string, string>) {
  if (!specifier.startsWith('.')) return undefined;
  const raw = posix.normalize(posix.join(posix.dirname(from), specifier));
  const extension = posix.extname(raw);
  const substitutions: Record<string, string[]> = {
    '.js': ['.ts', '.tsx', '.d.ts'], '.jsx': ['.tsx'], '.mjs': ['.mts', '.d.mts'], '.cjs': ['.cts', '.d.cts'],
  };
  if (extension) return [raw, ...(substitutions[extension] ?? []).map(ext => raw.slice(0, -extension.length) + ext)]
    .find(path => files.has(path));
  const extensions = ['.ts', '.tsx', '.d.ts', '.js', '.jsx', '.mts', '.cts', '.mjs', '.cjs'];
  return [raw, ...extensions.flatMap(ext => [raw + ext, raw + '/index' + ext])].find(path => files.has(path));
}

function contracts(files: Map<string, string>, prior = files) {
  const options: ts.CompilerOptions = {
    strict: true, noEmit: true, allowJs: true, checkJs: false, noLib: true, types: [],
    jsx: ts.JsxEmit.Preserve, target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext,
  };
  const host: ts.CompilerHost = {
    getSourceFile: (name, version) => files.has(name)
      ? ts.createSourceFile(name, files.get(name)!, version) : undefined,
    getDefaultLibFileName: () => '', writeFile: () => undefined, getCurrentDirectory: () => '',
    getDirectories: () => [], fileExists: name => files.has(name), readFile: name => files.get(name),
    getCanonicalFileName: name => name, useCaseSensitiveFileNames: () => true, getNewLine: () => '\n',
    resolveModuleNames: (names, containing) => names.map(name => {
      const resolved = resolve(containing, name, files);
      return resolved ? { resolvedFileName: resolved } : undefined;
    }),
  };
  const program = ts.createProgram([...files.keys()], options, host);
  const supported = new Set([2305, 2459, 2322, 2345, 2353, 2554, 2741, 2739, 2724, 2614, 1192]);
  return [...program.getSyntacticDiagnostics(), ...program.getSemanticDiagnostics().filter(d => {
    if (supported.has(d.code)) return true;
    if (d.code !== 2307 || !d.file || d.start === undefined || !d.length) return false;
    const specifier = d.file.text.slice(d.start + 1, d.start + d.length - 1);
    return Boolean(resolve(d.file.fileName, specifier, prior));
  })]
    .flatMap(d => d.file && d.start !== undefined ? [{
      path: d.file.fileName, line: d.file.getLineAndCharacterOfPosition(d.start).line + 1,
      code: d.code, message: ts.flattenDiagnosticMessageText(d.messageText, '\n'),
    }] : []);
}

export function analyze(before: Map<string, string>, after: Map<string, string>, changed: string[]): Impact {
  const sources = new Map([...after].filter(([path]) => tsAdapter.supports(path)));
  const modules = [...sources].map(([path, content]) => ({ path, ...parse(path, content) }));
  const edges = modules.flatMap(({ path, imports }) => imports.flatMap(specifier => {
    const target = resolve(path, specifier, sources);
    return target ? [{ from: path, to: target }] : [];
  }));
  // Include prior edges so deleting a module still identifies its former consumers.
  const prior = new Map([...before].filter(([path]) => tsAdapter.supports(path)));
  const reverse = new Map<string, Set<string>>();
  const oldEdges = [...prior].flatMap(([path, content]) => parse(path, content).imports.flatMap(specifier => {
    const target = resolve(path, specifier, prior);
    return target ? [{ from: path, to: target }] : [];
  }));
  for (const { from, to } of [...edges, ...oldEdges]) {
    const consumers = reverse.get(to) ?? new Set<string>();
    consumers.add(from);
    reverse.set(to, consumers);
  }
  const queue = changed.map(path => ({ path, distance: 0 }));
  const visited = new Set(changed);
  for (const { path, distance } of queue) for (const consumer of reverse.get(path) ?? []) {
    if (visited.has(consumer)) continue;
    visited.add(consumer);
    queue.push({ path: consumer, distance: distance + 1 });
  }
  const symbols: Impact['symbols'] = [];
  const removedExports: Impact['removedExports'] = [];
  for (const path of changed.filter(tsAdapter.supports)) {
    const left = parse(path, before.get(path) ?? '');
    const right = parse(path, after.get(path) ?? '');
    for (const name of new Set([...left.symbols.keys(), ...right.symbols.keys()])) {
      if (left.symbols.get(name) === right.symbols.get(name)) continue;
      symbols.push({ path, name, kind: !left.symbols.has(name) ? 'added' : !right.symbols.has(name) ? 'removed' : 'modified' });
    }
    for (const name of left.exports) if (!right.exports.includes(name)) removedExports.push({ path, name });
  }
  const key = (d: Impact['diagnostics'][number]) => JSON.stringify([d.path, d.code, d.message]);
  const baseline = new Map<string, number>();
  for (const diagnostic of contracts(prior)) {
    const id = key(diagnostic);
    baseline.set(id, (baseline.get(id) ?? 0) + 1);
  }
  const diagnostics = contracts(sources, prior).filter(diagnostic => {
    const id = key(diagnostic);
    const count = baseline.get(id) ?? 0;
    if (!count) return true;
    baseline.set(id, count - 1);
    return false;
  });
  return {
    changed, symbols, removedExports, modules: modules.map(({ path, imports, exports }) => ({ path, imports, exports })),
    edges, affected: queue.filter(row => row.distance > 0),
    tests: queue.map(row => row.path).filter(path => /(?:\.(?:test|spec)\.|(?:^|\/)__tests__\/)/.test(path)),
    diagnostics,
    unsupported: changed.filter(path => !tsAdapter.supports(path)),
  };
}
