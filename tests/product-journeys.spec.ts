import AxeBuilder from '@axe-core/playwright';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test as baseTest } from '@playwright/test';
import type { APIRequestContext } from '@playwright/test';
import { createApi } from '../apps/api/src/server.ts';

const test = baseTest.extend({
  baseURL: async ({}, use) => {
    const root = await mkdtemp(join(tmpdir(), 'dualstate-product-journey-'));
    const api = await createApi({ root, webRoot: resolve('apps/web/dist') });
    try {
      await use(await api.listen({ host: '127.0.0.1', port: 0 }));
    } finally {
      await api.close();
      await rm(root, { force: true, recursive: true });
    }
  },
});

async function project(request: APIRequestContext, name: string) {
  const response = await request.post('/api/projects', { data: { name, files: [{ path: 'example.ts', content: 'export const value = 0;\n' }] } });
  expect(response.ok()).toBe(true);
  return response.json();
}

test('first-run home keeps creation, import and invitation paths clear at phone width', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 760 });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Know what changes before you merge.' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Primary navigation' })).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(results.violations).toEqual([]);

  await page.getByRole('button', { name: 'Import repository' }).click();
  await expect(page).toHaveURL(/#sources\?source=git$/);
  await expect(page.getByRole('main')).toBeFocused();
  await expect(page.getByLabel('Public repository URL')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Git repository', exact: true })).toHaveAttribute('aria-current', 'step');
  await page.getByRole('button', { name: 'ZIP archive', exact: true }).click();
  await expect(page.getByLabel('ZIP file')).toBeVisible();
  await page.goBack();
  await expect(page.getByLabel('Public repository URL')).toBeVisible();

  await page.getByRole('link', { name: 'DUALSTATE' }).click();
  await page.getByRole('button', { name: 'Join project' }).click();
  await expect(page.getByRole('heading', { name: 'Join project' })).toBeVisible();
  await page.getByRole('button', { name: 'Open navigation' }).click();
  await page.getByRole('button', { name: 'Workspace', exact: true }).focus();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Open navigation' })).toBeFocused();
  await expect(page.getByRole('navigation', { name: 'Primary navigation' })).toBeHidden();
});

test('project search recovers from empty results and keeps long names within the viewport', async ({ page }) => {
  const name = 'Northstar' + 'LongName'.repeat(7);
  const target = await project(page.request, name);
  await project(page.request, 'Harbor');
  await page.goto('/#project');
  const search = page.getByRole('searchbox', { name: 'Search projects' });
  await search.fill('no project has this name');
  await expect(page.getByRole('status').filter({ hasText: 'No projects match your search.' })).toBeVisible();
  await page.getByRole('button', { name: 'Clear project search' }).click();
  await expect(search).toBeFocused();
  await search.fill('  NORTHSTAR  ');
  const open = page.getByRole('button', { name: 'Open workspace for ' + name });
  await expect(open).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open workspace for Harbor' })).toHaveCount(0);
  for (const width of [320, 390, 720, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth), 'Project library width ' + width).toBe(width);
  }
  await open.click();
  await expect(page).toHaveURL(new RegExp('#workspace\\?project=' + target.id));
  await expect(page.getByRole('main')).toBeFocused();
});

test('opening a review from home keeps the selected candidate on reload and rejects an unknown review link', async ({ page }) => {
  const created = await project(page.request, 'Atlas review links');
  const base = '/api/projects/' + created.id;
  const reports = [];
  for (const [name, value] of [['First proposal', '1'], ['Second proposal', '2']]) {
    const stateResponse = await page.request.post(base + '/states', { data: { name, owner: 'Jo' } });
    expect(stateResponse.ok()).toBe(true);
    const state = await stateResponse.json();
    const saved = await page.request.put(base + '/states/' + state.id + '/file', { data: {
      path: 'example.ts', revision: state.head, content: 'export const value = ' + value + ';\n',
    } });
    expect(saved.ok()).toBe(true);
    const candidate = await page.request.post(base + '/integrations', { data: { states: [state.id] } });
    expect(candidate.ok()).toBe(true);
    reports.push(await candidate.json());
  }
  await page.goto('/#home?project=' + created.id);
  await page.locator('.review-summary').filter({ hasText: 'First proposal' }).getByRole('button', { name: 'Open review' }).click();
  await expect(page).toHaveURL(new RegExp('report=' + reports[0].id));
  const select = page.getByRole('combobox', { name: 'Report', exact: true });
  await expect(select).toHaveValue(reports[0].id);
  // Simulate an older report outside the rolling catalog. Its individual route remains live.
  await page.route('**' + base + '/integrations', async route => {
    const response = await route.fetch();
    const rows = await response.json();
    await route.fulfill({ response, json: rows.filter((row: { id: string }) => row.id !== reports[0].id) });
  });
  await page.reload();
  await expect(select).toHaveValue(reports[0].id);
  await select.selectOption(reports[1].id);
  await page.goBack();
  await expect(select).toHaveValue(reports[0].id);

  await page.goto('/#integration?project=' + created.id + '&report=missing');
  await expect(page.getByRole('alert').filter({ hasText: 'The linked report is unavailable' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve and update stable' })).toHaveCount(0);
  await select.selectOption(reports[1].id);
  await expect(select).toHaveValue(reports[1].id);
});

test('the ZIP source flow creates a project with the archived path intact', async ({ page }) => {
  const zip = Buffer.from('UEsDBBQAAAAAAAAAIQB4qNuBDwAAAA8AAAAOAAAAc3JjL3JlYWRtZS50eHRBcmNoaXZlZCBzb3VyY2VQSwECFAMUAAAAAAAAACEAeKjbgQ8AAAAPAAAADgAAAAAAAAAAAAAAgAEAAAAAc3JjL3JlYWRtZS50eHRQSwUGAAAAAAEAAQA8AAAAOwAAAAAA', 'base64');
  await page.goto('/#sources?source=archive');
  await page.getByLabel('Project name', { exact: true }).fill('Archive journey');
  await page.getByLabel('ZIP file').setInputFiles({ name: 'project.zip', mimeType: 'application/zip', buffer: zip });
  await page.getByRole('button', { name: 'Import archive' }).click();
  await expect(page.getByRole('heading', { name: 'Independent States' })).toBeVisible();
  const id = new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('project');
  const response = await page.request.get('/api/projects/' + id + '/states/stable/file?path=src%2Freadme.txt');
  expect(response.ok()).toBe(true);
  expect((await response.json()).content).toBe('Archived source');
});
