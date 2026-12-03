import { expect, test } from '@playwright/test';

test('renders a committed state and an immutable candidate in sandboxed preview frames', async ({ page }) => {
  const project = await (await page.request.post('/api/projects', { data: { name: 'Application preview', files: [
    { path: 'index.html', content: '<link rel="stylesheet" href="site.css"><h1>Stable page</h1><script>document.body.innerText="Unwanted"</script>' },
    { path: 'site.css', content: 'h1 { color: rgb(20, 30, 40); }' },
  ] } })).json();
  const url = '/api/projects/' + project.id;
  const state = await (await page.request.post(url + '/states', { data: { name: 'Website', owner: 'Jo' } })).json();
  const saved = await page.request.put(url + '/states/' + state.id + '/file', { data: {
    path: 'index.html', revision: state.head, content: '<link rel="stylesheet" href="site.css"><h1>State page</h1>',
  } });
  expect(saved.ok()).toBe(true);
  const candidate = await page.request.post(url + '/integrations', { data: { states: [state.id] } });
  expect(candidate.ok()).toBe(true);
  await page.goto('/#code?project=' + project.id + '&state=' + state.id);
  await page.getByRole('button', { name: 'Preview app', exact: true }).click();
  const website = page.frameLocator('iframe[title="Website application output"]');
  await expect(website.getByRole('heading', { name: 'State page' })).toHaveCSS('color', 'rgb(20, 30, 40)');
  await page.getByLabel('Compare with').selectOption({ label: 'Stable' });
  await expect(page.frameLocator('iframe[title="Stable application output"]').getByRole('heading', { name: 'Stable page' })).toBeVisible();
  expect(await page.locator('iframe[sandbox=""]').count()).toBe(2);
  await page.getByRole('combobox', { name: 'Viewport' }).selectOption('phone');
  await expect(page.locator('iframe[title="Website application output"]')).toHaveCSS('width', '375px');
  await page.getByRole('button', { name: 'Split', exact: true }).click();
  await expect(page.getByRole('slider', { name: 'Code pane width' })).toBeVisible();
  await page.getByRole('slider', { name: 'Code pane width' }).press('ArrowRight');
  await expect(page.getByRole('slider', { name: 'Code pane width' })).toHaveAttribute('aria-valuetext', '53% code');
  await expect(website.getByRole('heading', { name: 'State page' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('slider', { name: 'Code pane width' })).toHaveAttribute('aria-valuetext', '53% code');
  await expect(page.locator('.studio-code .monaco-editor')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('slider', { name: 'Code pane width' })).toBeHidden();
  await expect(website.getByRole('heading', { name: 'State page' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  const old = await page.request.get(url + '/states/' + state.id + '/application-preview?revision=' + state.head);
  expect(old.status()).toBe(409);
  expect(await old.json()).toMatchObject({ message: 'The preview target changed. Open the latest revision to refresh.' });
  await page.goto('/#integration?project=' + project.id);
  await page.getByRole('button', { name: 'Preview candidate app' }).click();
  await expect(page.frameLocator('iframe[title="Integration candidate application output"]').getByRole('heading', { name: 'State page' })).toBeVisible();
});

test('imports a local UTF-8 project directory without uploading generated files or credentials', async ({ page }, testInfo) => {
  const { mkdir, writeFile } = await import('node:fs/promises');
  const { join } = await import('node:path');
  const directory = testInfo.outputPath('site');
  await mkdir(join(directory, 'src'), { recursive: true });
  await mkdir(join(directory, 'node_modules'), { recursive: true });
  await writeFile(join(directory, 'src', 'index.html'), '<h1>Folder import</h1>');
  await writeFile(join(directory, 'node_modules', 'cache.txt'), 'generated');
  await writeFile(join(directory, '.env.local'), 'FIXTURE_VALUE=local-only');
  await page.goto('/#sources?source=folder');
  await page.getByLabel('Folder project name').fill('Imported folder');
  await page.getByLabel('Source folder').setInputFiles(directory);
  await expect(page.getByText(/^1 selected · [012] excluded$/)).toBeVisible();
  await page.getByRole('button', { name: 'Import source folder' }).click();
  await expect(page.getByRole('heading', { name: 'Independent States' })).toBeVisible();
  const project = new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('project');
  const files = await (await page.request.get('/api/projects/' + project + '/states/stable/files')).json();
  expect(files).toEqual(['src/index.html']);
});
