// Build from the trusted DualState lockfile installation. No project files enter this image.
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, resolve, relative, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
const base = process.argv[2];
if (!base || !/^[a-z0-9][a-z0-9./:_-]*$/.test(base)) throw new Error('Supply a trusted local Linux Node 24 image tag');
const context = await mkdtemp(join(tmpdir(), 'dualstate-react-image-'));
const root = resolve('node_modules'),
  seen = new Set();
async function copyPackage(name, start) {
  let dir = start;
  while (dir.startsWith(root) && !existsSync(join(dir, name, 'package.json'))) dir = dirname(dirname(dir));
  const source = join(dir, name);
  if (!dir.startsWith(root) || seen.has(source)) return;
  seen.add(source);
  const target = join(context, 'node_modules', relative(root, source));
  await mkdir(dirname(target), { recursive: true });
  await cp(source, target, {
    recursive: true,
    filter: (file) => file === source || !relative(source, file).split('/').includes('node_modules'),
  });
  const manifest = JSON.parse(await readFile(join(source, 'package.json'), 'utf8'));
  for (const dep of Object.keys({ ...manifest.dependencies, ...manifest.optionalDependencies })) {
    await copyPackage(dep, existsSync(join(source, 'node_modules', dep)) ? join(source, 'node_modules') : root);
  }
}
try {
  for (const name of ['vite', 'react', 'react-dom']) await copyPackage(name, root);
  await cp('runner/react/render.mjs', join(context, 'render.mjs'));
  await writeFile(
    join(context, 'Dockerfile'),
    'FROM ' +
      base +
      '\nCOPY node_modules /opt/react/node_modules\nCOPY render.mjs /opt/react/render.mjs\nUSER root\nRUN chmod -R a+rX /opt/react\nUSER 65532:65532\n',
  );
  execFileSync('docker', ['build', '--network=none', '--pull=false', '-t', 'dualstate-react:local', context], {
    stdio: 'inherit',
  });
} finally {
  await rm(context, { recursive: true, force: true });
}
