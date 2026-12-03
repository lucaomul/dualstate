// Executed only inside the disposable sandbox. The selected application's module is untrusted.
import { symlink, lstat } from 'node:fs/promises';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
const root = '/work/source';
await symlink('/opt/react/node_modules', root + '/node_modules');
const entry = ['src/App.tsx', 'src/App.jsx', 'App.tsx', 'App.jsx'];
const checks = await Promise.all(
  entry.map((path) =>
    lstat(root + '/' + path)
      .then((s) => s.isFile())
      .catch(() => false),
  ),
);
const target = entry[checks.indexOf(true)];
if (!target) process.exit(21);
const server = await createServer({
  root,
  configFile: false,
  envFile: false,
  logLevel: 'silent',
  cacheDir: '/work/cache',
  server: { middlewareMode: true, hmr: false, watch: null },
  appType: 'custom',
});
try {
  const component = (await server.ssrLoadModule('/' + target)).default;
  const html = renderToStaticMarkup(React.createElement(component));
  process.stdout.write(JSON.stringify({ html, entry: target }));
} finally {
  await server.close();
}
