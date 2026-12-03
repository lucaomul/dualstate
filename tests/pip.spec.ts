import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import type { PipSnapshot } from '../packages/shared/src/pip.ts';
import { createApi } from '../apps/api/src/server.ts';

test('Pip explains real exported-symbol overlap, opens the exact comparison, and records scoped coordination', async ({ browser }) => {
  const root = await mkdtemp(join(tmpdir(), 'dualstate-pip-browser-'));
  const admin = 'pip-browser-admin-token-fixture';
  const api = await createApi({ root, token: admin, webRoot: resolve('apps/web/dist') });
  const a = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  const b = await browser.newContext();
  try {
    const origin = await api.listen({ host: '127.0.0.1', port: 0 });
    const authorization = { authorization: 'Bearer ' + admin };
    const made = await a.request.post(origin + '/api/projects', { headers: authorization, data: { name: 'Repository authentication',
      files: [{ path: 'src/auth.ts', content: 'export interface Session { userId: string }\n' }],
    } });
    expect(made.ok()).toBe(true);
    const project = await made.json();
    const base = origin + '/api/projects/' + project.id;
    const tokens = [];
    for (const [context, name, role] of [[a, 'Luca', 'reader'], [b, 'Shay', 'contributor']] as const) {
      const member = await a.request.post(base + '/members', { headers: authorization, data: { name, role } });
      expect(member.ok()).toBe(true);
      const { token } = await member.json();
      tokens.push({ authorization: 'Bearer ' + token });
      await context.addInitScript(value => sessionStorage.setItem('dualstate-token', value), token);
    }
    const [luca, shay] = tokens;
    for (const [name, content, headers] of [
      ['Luca state', 'export interface Session { userId: string; createdAt?: string }\n', authorization],
      ['Shay state', 'export interface Session { userId: string; token?: string }\n', shay],
    ] as const) {
      const response = await a.request.post(base + '/states', { headers, data: { name, owner: name.split(' ')[0] } });
      expect(response.ok()).toBe(true);
      const state = await response.json();
      expect((await a.request.put(base + '/states/' + state.id + '/file', { headers,
        data: { path: 'src/auth.ts', revision: state.head, content } })).ok()).toBe(true);
    }
    await expect.poll(async () => {
      const response = await a.request.get(base + '/pip', { headers: luca });
      const snapshot = await response.json() as PipSnapshot;
      return snapshot.findings.some(finding => finding.rule === 'symbol');
    }, { timeout: 15_000 }).toBe(true);
    const page = await a.newPage();
    await page.goto(origin + '/#workspace?project=' + project.id);
    await page.getByRole('button', { name: 'Open Pip' }).press('Enter');
    const panel = page.getByRole('region', { name: 'Pip companion' });
    await expect(panel.getByRole('heading', { name: 'Pip' })).toBeFocused();
    const concerned = panel.locator('[data-expression="concerned"] .pip-character-image');
    await expect(concerned).toHaveAttribute('src', /concerned.*\.webp$/);
    await expect.poll(() => concerned.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(260);
    await expect(panel.locator('.pip-character')).toHaveCSS('animation-name', 'none');
    await panel.getByLabel('Ask Pip').fill('Show overlapping work');
    await panel.getByRole('button', { name: 'Ask', exact: true }).click();
    await panel.getByText('Show evidence', { exact: true }).click();
    await expect(panel.getByText('Both states modified the same exported declarations.')).toBeVisible();
    await expect(panel.getByText('src/auth.ts · Session', { exact: true })).toHaveCount(2);
    await panel.getByRole('button', { name: 'Acknowledge' }).click();
    await expect(panel.getByText('acknowledged', { exact: true })).toBeVisible();
    expect((await (await b.request.get(base + '/pip', { headers: shay })).json()).findings[0].disposition).toBeUndefined();
    await panel.getByRole('button', { name: 'Compare changes' }).click();
    await expect(page).toHaveURL(/#states\?.*compare=/);
    await expect(page.getByLabel('Compare file')).toHaveValue('src/auth.ts');
    await expect(page.locator('.comparison-editor .monaco-diff-editor')).toBeVisible();
    const other = await b.newPage();
    await other.goto(origin + '/#coordinator?project=' + project.id);
    const coordinator = other.getByRole('region', { name: 'Project coordination' });
    await coordinator.getByRole('button', { name: 'Manage work items' }).click();
    await coordinator.getByText('Milestones', { exact: true }).click();
    await coordinator.getByLabel('Milestone title').fill('Repository access');
    await coordinator.getByRole('button', { name: 'Start milestone' }).click();
    await expect(coordinator.getByRole('button', { name: 'Complete milestone' })).toBeVisible();
    await coordinator.getByLabel('Work item title').fill('<img src=x onerror=alert(1)>');
    await coordinator.getByLabel('Implementation path').fill('src/auth.ts');
    await coordinator.getByLabel('Assignee').selectOption({ label: 'Shay' });
    await coordinator.getByRole('combobox', { name: 'Milestone', exact: true }).selectOption({ label: 'Repository access' });
    await coordinator.getByRole('button', { name: 'Save work item' }).click();
    await expect(coordinator.locator('.pip-findings .pip-finding')).toContainText('<img src=x onerror=alert(1)>');
    await coordinator.getByRole('button', { name: 'Complete milestone' }).click();
    await expect(coordinator.getByRole('alert')).toHaveText('Finish or reassign the open work items before completing this milestone');
    await expect(coordinator.locator('img[src="x"]')).toHaveCount(0);
    expect((await a.request.post(base + '/pip/tasks', { headers: luca, data: { title: 'Forbidden', target: 'src/auth.ts' } })).status()).toBe(403);
    const unrelated = await (await a.request.post(origin + '/api/projects', { headers: authorization, data: { name: 'Unrelated' } })).json();
    expect((await b.request.get(origin + '/api/projects/' + unrelated.id + '/pip', { headers: shay })).status()).toBe(404);

    await page.getByRole('button', { name: 'Open Pip' }).click();
    await panel.getByText('Pip preferences', { exact: true }).click();
    await panel.getByRole('checkbox', { name: 'Quiet mode' }).check();
    await panel.getByRole('button', { name: 'Close Pip' }).click();
    await expect(page.getByRole('button', { name: 'Open Pip' })).toBeFocused();
    await page.reload();
    await page.getByRole('button', { name: 'Open Pip' }).click();
    await panel.getByText('Pip preferences', { exact: true }).click();
    await expect(panel.getByRole('checkbox', { name: 'Quiet mode' })).toBeChecked();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  } finally { await Promise.all([a.close(), b.close()]); await api.close(); await rm(root, { force: true, recursive: true }); }
});

test('Pip animates the supplied idle eyes and blocker notification until motion or quiet preferences apply', async ({ page }) => {
  const response = await page.request.post('/api/projects', { data: {
    name: 'Pip character preferences', files: [{ path: 'example.ts', content: 'export const count = 0;\n' }],
  } });
  expect(response.ok()).toBe(true);
  const project = await response.json();
  const base = '/api/projects/' + project.id;
  const workspace = '/#workspace?project=' + project.id;
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto(workspace);
  const launcher = page.getByRole('button', { name: 'Open Pip' });
  const idle = launcher.locator('[data-expression="idle"]');
  await expect(idle.locator('.pip-character-image')).toHaveAttribute('src', /happy.*\.webp$/);
  await expect(idle.locator('.pip-character-blink')).toHaveAttribute('src', /sleepy.*\.webp$/);
  await expect(idle).toHaveCSS('animation-name', 'pip-breathe');
  await expect(idle.locator('.pip-character-blink')).toHaveCSS('animation-name', 'pip-blink');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(idle).toHaveCSS('animation-name', 'none');
  await expect(idle.locator('.pip-character-blink')).toHaveCSS('animation-name', 'none');
  await page.emulateMedia({ reducedMotion: 'no-preference' });

  await launcher.click();
  const panel = page.getByRole('region', { name: 'Pip companion' });
  await panel.getByLabel('Ask Pip').fill('Show conflicts');
  await panel.getByRole('button', { name: 'Ask', exact: true }).click();
  const focused = panel.locator('[data-expression="focused"] .pip-character-image');
  await expect(focused).toHaveAttribute('src', /focused.*\.webp$/);
  await expect(panel.locator('.pip-character-pose')).toHaveCSS('animation-name', 'pip-pose-in');
  await panel.getByText('Pip preferences', { exact: true }).click();
  const reduce = panel.getByRole('checkbox', { name: 'Reduce character motion' });
  await reduce.check();
  await expect(panel.locator('.pip-character-pose')).toHaveCSS('animation-name', 'none');
  await reduce.uncheck();
  await panel.getByRole('button', { name: 'Close Pip' }).click();

  const created = await page.request.post(base + '/states', { data: { name: 'Candidate state', owner: 'Tester' } });
  expect(created.ok()).toBe(true);
  const state = await created.json();
  expect((await page.request.put(base + '/states/' + state.id + '/file', { data: {
    path: 'example.ts', revision: state.head, content: 'export const count = 1;\n',
  } })).ok()).toBe(true);
  expect((await page.request.post(base + '/integrations', { data: { states: [state.id] } })).ok()).toBe(true);
  await page.reload();
  const bubble = page.locator('.pip-bubble');
  await expect(bubble).toContainText('Human approval is required');
  await expect(bubble).toHaveCSS('animation-name', 'pip-bubble-in');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(bubble).toHaveCSS('animation-name', 'none');
  await page.emulateMedia({ reducedMotion: 'no-preference' });

  await launcher.click();
  await panel.getByText('Pip preferences', { exact: true }).click();
  await panel.getByRole('checkbox', { name: 'Quiet mode' }).check();
  await page.reload();
  await expect(launcher.locator('[data-expression="focused"] .pip-character-image')).toHaveAttribute('src', /focused.*\.webp$/);
  await expect(launcher.locator('.pip-character-pose')).toHaveCSS('animation-name', 'none');
  await expect(launcher.locator('.pip-dot')).toHaveCount(0);
  await expect(bubble).toHaveCount(0);
});
