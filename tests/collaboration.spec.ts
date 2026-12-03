import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { createApi } from '../apps/api/src/server.ts';

test('named collaborators merge offline edits, see selections, and commit explicitly', async ({ browser }) => {
  const root = await mkdtemp(join(tmpdir(), 'dualstate-shared-browser-'));
  const token = 'browser-collaboration-administrator-fixture';
  const api = await createApi({ root, token, webRoot: resolve('apps/web/dist') });
  const a = await browser.newContext();
  const b = await browser.newContext();
  try {
    const origin = await api.listen({ host: '127.0.0.1', port: 0 });
    const authorization = { authorization: 'Bearer ' + token };
    const project = await (await a.request.post(origin + '/api/projects', { headers: authorization,
      data: { name: 'Shared editor', files: [{ path: 'example.ts', content: 'export const original = 1;\n' }] } })).json();
    const base = origin + '/api/projects/' + project.id;
    const state = await (await a.request.post(base + '/states', { headers: authorization, data: { name: 'Shared', owner: 'Jo' } })).json();
    const [joToken, leeToken] = await Promise.all(['Jo', 'Lee'].map(async name =>
      (await (await a.request.post(base + '/members', { headers: authorization, data: { name, role: 'contributor' } })).json()).token));
    for (const [context, credential] of [[a, joToken], [b, leeToken]] as const) {
      await context.addInitScript(value => sessionStorage.setItem('dualstate-token', value), credential);
    }
    const p = await a.newPage();
    const q = await b.newPage();
    const link = origin + '/#code?project=' + project.id + '&state=' + state.id + '&file=example.ts&view=shared';
    await Promise.all([p.goto(link), q.goto(link)]);
    const surface = (page: typeof p) => page.getByRole('textbox', { name: 'Shared source editor' });
    for (const page of [p, q]) {
      await expect(page.locator('.monaco-editor')).toBeVisible();
      await expect(surface(page)).toBeAttached();
    }
    await expect(p.locator('.presence-chip').getByText('Lee', { exact: true })).toBeVisible();
    await q.route('**/collaboration/document', route => route.request().method() === 'PUT' ? route.abort() : route.continue());
    await surface(p).focus();
    await p.keyboard.press('Control+Home');
    await p.keyboard.insertText('/* from Jo */ ');
    await surface(q).focus();
    await q.keyboard.press('Control+Home');
    await q.keyboard.insertText('/* from Lee */ ');
    await expect(p.locator('.view-lines')).toContainText('from Jo');
    await expect(q.locator('.view-lines')).toContainText('from Lee');
    await expect(q.getByText(/Retrying…/)).toBeVisible();
    await q.reload();
    await expect(q.locator('.view-lines')).toContainText('from Lee');
    await q.unrouteAll({ behavior: 'wait' });
    await Promise.all([expect(p.locator('.view-lines')).toContainText('from Lee'), expect(q.locator('.view-lines')).toContainText('from Jo')]);
    await surface(q).focus();
    await q.keyboard.press('Control+Home');
    await q.keyboard.press('Shift+ArrowRight');
    await expect(p.locator('.shared-cursor').first()).toBeVisible();
    await expect(p.locator('.shared-selection').first()).toBeVisible();
    const endpoint = base + '/states/' + state.id + '/file?path=example.ts';
    expect((await (await a.request.get(endpoint, { headers: authorization })).json()).revision).toBe(state.head);
    await p.getByRole('button', { name: 'Commit shared draft' }).click();
    await expect.poll(async () => (await (await a.request.get(endpoint, { headers: authorization })).json()).revision).not.toBe(state.head);
    const stable = await (await a.request.get(base + '/states/stable/file?path=example.ts', { headers: authorization })).json();
    expect(stable.content).toBe('export const original = 1;\n');
  } finally {
    await Promise.all([a.close(), b.close()]);
    await api.close();
    await rm(root, { force: true, recursive: true });
  }
});

test('a collaborator sees committed HTML update in preview while stable stays pinned', async ({ browser }) => {
  const root = await mkdtemp(join(tmpdir(), 'dualstate-preview-collaboration-'));
  const token = 'preview-collaboration-administrator-fixture';
  const api = await createApi({ root, token, webRoot: resolve('apps/web/dist') });
  const a = await browser.newContext();
  const b = await browser.newContext();
  try {
    const origin = await api.listen({ host: '127.0.0.1', port: 0 });
    const authorization = { authorization: 'Bearer ' + token };
    const project = await (await a.request.post(origin + '/api/projects', { headers: authorization,
      data: { name: 'Shared preview', files: [{ path: 'index.html', content: '<h1>Before commit</h1>\n' }] } })).json();
    const base = origin + '/api/projects/' + project.id;
    const state = await (await a.request.post(base + '/states', { headers: authorization, data: { name: 'Shared website', owner: 'Jo' } })).json();
    for (const [context, name, role] of [[a, 'Jo', 'contributor'], [b, 'Lee', 'reader']] as const) {
      const member = await a.request.post(base + '/members', { headers: authorization, data: { name, role } });
      expect(member.ok()).toBe(true);
      await context.addInitScript(value => sessionStorage.setItem('dualstate-token', value), (await member.json()).token);
    }
    const p = await a.newPage();
    const q = await b.newPage();
    const link = origin + '/#code?project=' + project.id + '&state=' + state.id + '&file=index.html&view=';
    await Promise.all([p.goto(link + 'shared-split'), q.goto(link + 'preview')]);
    const output = q.frameLocator('iframe[title="Shared website application output"]');
    await expect(output.getByRole('heading', { name: 'Before commit' })).toBeVisible();
    await q.getByLabel('Compare with').selectOption({ label: 'Stable' });
    const editor = p.getByRole('textbox', { name: 'Shared source editor' });
    await expect(editor).toBeAttached();
    await editor.focus();
    await p.keyboard.press('Control+Home');
    await p.keyboard.insertText('<p>After commit</p>');
    await expect(p.locator('.view-lines')).toContainText('After commit');
    await expect(output.getByText('After commit')).toHaveCount(0);
    await p.getByRole('button', { name: 'Commit shared draft' }).click();
    await expect(output.getByText('After commit')).toBeVisible();
    await expect(q.frameLocator('iframe[title="Stable application output"]').getByText('After commit')).toHaveCount(0);
  } finally {
    await Promise.all([a.close(), b.close()]);
    await api.close();
    await rm(root, { force: true, recursive: true });
  }
});
