// Runs inside one offline gVisor sandbox. Only the trusted broker writes to stdin.
import ts from 'typescript';
import { randomUUID, createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, readdir, writeFile, rm, symlink, stat } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { join, dirname } from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
const root = '/work/source',
  stage = '/work/incoming',
  origin = 'http://127.0.0.1:4173';
let browser,
  server,
  page,
  revision = '',
  managedEntry,
  profile,
  update = 'initial';
const hotEvents = new EventEmitter();
const issues = [],
  locations = new Map();
let inspected;
const attr = 'data-ds-source';
const instrument = {
  name: 'dualstate-source-locations',
  enforce: 'pre',
  transform(code, id) {
    if (!id.startsWith(root + '/') || id.includes('/node_modules/') || !/[.][jt]sx$/.test(id) || code.length > 262144)
      return;
    const path = id.slice(root.length + 1),
      file = ts.createSourceFile(path, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const oid = createHash('sha1')
      .update('blob ' + Buffer.byteLength(code) + '\0')
      .update(code)
      .digest('hex');
    const edits = [];
    function visit(node) {
      if (edits.length >= 2000 || locations.size >= 30000) return;
      if (
        (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
        ts.isIdentifier(node.tagName) &&
        /^[a-z]/.test(node.tagName.text)
      ) {
        const token = randomUUID(),
          line = file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
        locations.set(token, { path, line, oid, tag: node.tagName.text });
        edits.push({ at: node.tagName.end, token });
      }
      ts.forEachChild(node, visit);
    }
    visit(file);
    for (const e of edits.reverse()) code = code.slice(0, e.at) + ' ' + attr + '="' + e.token + '"' + code.slice(e.at);
    return { code, map: null };
  },
};

const log = (message) => {
  issues.push(String(message).slice(0, 600));
  if (issues.length > 10) issues.shift();
};
const exists = (path) =>
  stat(path).then(
    (s) => s.isFile(),
    () => false,
  );
async function files(dir, prefix = '') {
  const paths = [];
  for (const entry of await readdir(join(dir, prefix), { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    const path = join(prefix, entry.name);
    if (entry.isDirectory()) paths.push(...(await files(dir, path)));
    else if (entry.isFile()) paths.push(path);
  }
  return paths;
}
async function mount(encoded) {
  await rm(stage, { recursive: true, force: true });
  await mkdir(stage, { recursive: true });
  await mkdir(root, { recursive: true });
  const tar = spawn('tar', ['-xf', '-', '-C', stage, '--no-same-owner', '--no-same-permissions'], {
    stdio: ['pipe', 'ignore', 'ignore'],
  });
  const completed = once(tar, 'close');
  tar.stdin.on('error', () => {});
  tar.stdin.end(Buffer.from(encoded, 'base64'));
  if ((await completed)[0] !== 0) throw new Error('Archive extraction failed');
  const incoming = new Set(await files(stage)),
    changed = [];
  for (const path of await files(root))
    if (!incoming.has(path)) {
      await rm(join(root, path), { force: true });
      changed.push(path);
    }
  for (const path of incoming) {
    const dest = join(root, path),
      data = await readFile(join(stage, path)),
      old = await readFile(dest).catch(() => null);
    if (!old?.equals(data)) {
      changed.push(path);
      await mkdir(dirname(dest), { recursive: true });
      await writeFile(dest, data);
    }
  }
  await rm(stage, { recursive: true });
  return changed;
}
async function discoverProfile() {
  const manifestPath = join(root, 'package.json');
  if (!(await exists(manifestPath)) || (await stat(manifestPath)).size > 65536) return 'default';
  const manifest = await readFile(manifestPath, 'utf8').then(text => JSON.parse(text), () => null).catch(() => null);
  const dependencies = { ...manifest?.dependencies, ...manifest?.devDependencies };
  if (typeof dependencies.vite !== 'string') return 'default';
  if (typeof dependencies.svelte === 'string') return 'svelte';
  return typeof dependencies.vue === 'string' ? 'vue' : 'default';
}
const componentBridge = {
  name: 'dualstate-component-events',
  transformIndexHtml() {
    return [{ tag: 'script', attrs: { type: 'module' }, injectTo: 'head', children: `
      import { createHotContext } from '/@vite/client';
      const hot = createHotContext('/@dualstate-component-events');
      hot.on('vite:afterUpdate', payload => {
        requestAnimationFrame(() => window.dualstateComponentUpdated(payload.updates.map(item => item.acceptedPath)));
      });
      hot.on('vite:error', payload => window.dualstatePreviewError(String(payload.err.message)));
    ` }];
  },
};
function vueLocations(parse) {
  return {
    name: 'dualstate-vue-source-locations',
    enforce: 'pre',
    transform(code, id) {
      if (!id.startsWith(root + '/') || !id.endsWith('.vue') || code.length > 262144) return;
      const template = parse(code, { filename: id }).descriptor.template;
      if (!template?.ast) return;
      const path = id.slice(root.length + 1);
      const oid = createHash('sha1').update('blob ' + Buffer.byteLength(code) + '\0').update(code).digest('hex');
      const edits = [];
      const pending = [...template.ast.children];
      while (pending.length && edits.length < 2000 && locations.size < 30000) {
        const node = pending.pop();
        if (node.children?.length) pending.push(...node.children);
        if (node.type !== 1 || node.tagType !== 0 || !/^[a-z][a-z0-9-]*$/.test(node.tag)) continue;
        const offset = node.loc.start.offset;
        if (code.slice(offset, offset + 1 + node.tag.length) !== '<' + node.tag) continue;
        const token = createHash('sha256').update(path + ':' + oid + ':' + offset).digest('hex').slice(0, 32);
        locations.set(token, { path, line: node.loc.start.line, oid, tag: node.tag });
        edits.push({ at: offset + 1 + node.tag.length, token });
      }
      for (const edit of edits.sort((a,b) => b.at-a.at)) {
        code = code.slice(0, edit.at) + ' ' + attr + '="' + edit.token + '"' + code.slice(edit.at);
      }
      return { code, map: null };
    },
  };
}

async function open() {
  profile = await discoverProfile();
  const vueRoot = '/opt/dualstate-vue/node_modules';
  const vue = profile === 'vue', svelte = profile === 'svelte';
  const svelteRoot = '/opt/dualstate-svelte/node_modules';
  if (svelte && !(await exists(svelteRoot + '/svelte/package.json'))) throw new Error('Svelte profile is not installed');
  if (svelte && !(await exists(root + '/index.html'))) throw new Error('Svelte profile requires a root index.html');
  if (vue && !(await exists(vueRoot + '/vue/dist/vue.runtime.esm-browser.js'))) {
    throw new Error('Vue profile is not installed');
  }
  if (vue && !(await exists(root + '/index.html'))) throw new Error('Vue profile requires a root index.html');
  await symlink(svelte ? svelteRoot : '/opt/react/node_modules', root + '/node_modules');
  const native = await exists(root + '/index.html');
  const names = ['src/App.tsx', 'src/App.jsx', 'App.tsx', 'App.jsx'];
  const candidates = await Promise.all(names.map((p) => exists(join(root, p))));
  const entry = names[candidates.indexOf(true)];
  managedEntry = native ? undefined : entry;
  if (!native && !entry) throw new Error('No supported HTML entry or default React App');
  // Fallback boot files are served by a trusted Vite plugin and never overwrite repository files.
  const adapter = {
    name: 'dualstate-entry',
    configureServer(vite) {
      vite.middlewares.use((req, res, next) => {
        if (!native && req.url === '/') {
          void vite
            .transformIndexHtml('/', '<div id="root"></div><script type="module" src="/@dualstate-entry.js"></script>')
            .then((html) => {
              res.setHeader('content-type', 'text/html');
              res.end(html);
            })
            .catch(next);
          return;
        }
        next();
      });
    },
    resolveId(id) {
      if (id === '/@dualstate-entry.js') return '\0dualstate:entry';
    },
    load(id) {
      if (id === '\0dualstate:entry')
        return `
    import React from "react";import {createRoot} from "react-dom/client";import {flushSync} from "react-dom";
    import App from "/${entry}";const root=createRoot(document.getElementById("root"));
    const render=App=>flushSync(()=>root.render(React.createElement(App)));render(App);
    if(import.meta.hot)import.meta.hot.accept("/${entry}",module=>{if(module){render(module.default);window.dualstateComponentUpdated();}});
  `;
    },
  };
  const vuePlugin = vue ? (await import(vueRoot + '/@vitejs/plugin-vue/dist/index.mjs')).default() : undefined;
  const vueSource = vue ? vueLocations((await import(vueRoot + '/vue/compiler-sfc/index.mjs')).parse) : undefined;
  const sveltePlugin = svelte ? (await import(svelteRoot + '/@sveltejs/vite-plugin-svelte/src/index.js')).svelte({ configFile: false }) : undefined;
  server = await createServer({
    root,
    configFile: false,
    envFile: false,
    logLevel: 'silent',
    cacheDir: '/work/cache',
    plugins: vuePlugin ? [componentBridge, vueSource, vuePlugin] : sveltePlugin ? [componentBridge, sveltePlugin] : [adapter, instrument],
    resolve: vue ? { alias: { vue: vueRoot + '/vue/dist/vue.runtime.esm-browser.js' } } : undefined,
    css: { postcss: { plugins: [] } },
    server: { host: '127.0.0.1', port: 4173, strictPort: true, fs: vue || svelte ? { allow: [root, vue ? vueRoot : svelteRoot] } : undefined },
    optimizeDeps: vue || svelte ? { noDiscovery: true, include: [] } : { include: ['react', 'react-dom/client'] },
  });
  await server.listen();
  browser = await chromium.launch({
    executablePath: '/usr/bin/chromium',
    chromiumSandbox: true,
    headless: true,
    args: ['--disable-dev-shm-usage', '--disable-gpu', '--disable-background-networking'],
  });
  const context = await browser.newContext({
    viewport: { width: 960, height: 600 },
    acceptDownloads: false,
    serviceWorkers: 'block',
  });
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    return url.origin === origin || url.protocol === 'data:' || url.protocol === 'blob:'
      ? route.continue()
      : route.abort();
  });
  page = await context.newPage();
  page.setDefaultTimeout(4500);
  await page.exposeFunction('dualstateComponentUpdated', (paths) => {
    hotEvents.emit('rendered', Array.isArray(paths) ? paths.slice(0, 32) : []);
  });
  await page.exposeFunction('dualstatePreviewError', message => log(message));
  page.on('pageerror', (e) => log(e.message));
  page.on('console', (m) => {
    if (['warning', 'error'].includes(m.type())) log(m.text());
  });
  page.on('dialog', (dialog) => dialog.dismiss());
  page.on('popup', (popup) => popup.close());
  const response = await page.goto(origin, { waitUntil: 'domcontentloaded' });
  if (!response?.ok()) throw new Error('Preview entry could not load');
}
async function frame() {
  const viewport = page.viewportSize();
  const data = await page.screenshot({ type: 'jpeg', quality: 65, timeout: 4000 });
  if (data.length > 512 * 1024) throw new Error('Browser frame exceeds limit');
  return {
    revision,
    update,
    location: inspected ?? null,
    ...viewport,
    image: data.toString('base64'),
    diagnostics: issues.slice(),
    text: (await page.locator('body').innerText()).slice(0, 1500),
  };
}
async function execute(m) {
  if (m.action === 'start' || m.action === 'sync') {
    const ack = new AbortController();
    const hot = once(hotEvents, 'rendered', { signal: AbortSignal.any([ack.signal, AbortSignal.timeout(2500)]) }).then(
      ([paths]) => paths,
      () => null,
    );
    try {
      if (page) issues.length = 0;
      inspected = undefined;
      const changed = await mount(m.archive);
      if (!page) {
        await open();
        update = 'initial';
      } else if ((await discoverProfile()) !== profile) {
        throw new Error('Preview profile changed');
      } else if (changed.length === 1 && (changed[0] === managedEntry ||
        (profile === 'vue' && changed[0].endsWith('.vue')) ||
        (profile === 'svelte' && changed[0].endsWith('.svelte'))) && await hot.then(paths =>
          paths && (profile === 'default' || paths.some(path => typeof path === 'string' && path.split('?')[0] === '/' + changed[0])))) {
        update = 'vite-hmr';
      } else {
        // An HTML edit can make Vite navigate while the broker requests its fallback reload.
        // Confirm a main-frame commit before accepting Chromium's superseded navigation.
        const committed = page.waitForEvent('framenavigated', {
          predicate: frame => frame === page.mainFrame(), timeout: 4500,
        }).then(() => true, () => false);
        try {
          await page.reload({ waitUntil: 'domcontentloaded' });
        } catch (issue) {
          if (!String(issue.message).includes('net::ERR_ABORTED') || !(await committed)) throw issue;
          await page.waitForLoadState('domcontentloaded');
        }
        update = 'reload';
      }
    } finally {
      ack.abort();
    }
    revision = m.revision;
  } else if (m.action === 'inspect') {
    const token = await page.evaluate(
      ({ x, y, attr }) =>
        document
          .elementFromPoint(x, y)
          ?.closest('[' + attr + ']')
          ?.getAttribute(attr),
      { x: m.x, y: m.y, attr },
    );
    inspected = locations.get(token);
  } else if (m.action === 'click') await page.mouse.click(m.x, m.y);
  else if (m.action === 'key') await page.keyboard.press(m.key);
  else if (m.action === 'text') await page.keyboard.insertText(m.text);
  else if (m.action === 'scroll') await page.mouse.wheel(0, m.dy);
  else if (m.action === 'refresh') {
    issues.length = 0;
    await page.reload({ waitUntil: 'domcontentloaded' });
  } else if (m.action === 'resize') await page.setViewportSize({ width: m.width, height: m.height });
  else if (m.action !== 'frame') throw new Error('Unknown preview action');
  return frame();
}
process.env.HOME = '/tmp/profile';
await mkdir(process.env.HOME, { recursive: true });
try {
  const commands = createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of commands) {
    let result;
    try {
      result = { ok: true, frame: await execute(JSON.parse(line)) };
    } catch (e) {
      result = { ok: false, error: String(e.message ?? 'Preview failed').slice(0, 240) };
    }
    process.stdout.write(JSON.stringify(result) + '\n');
  }
} finally {
  await browser?.close();
  await server?.close();
}
