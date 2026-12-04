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

test('compares frozen state applications and opens a real combined preview', async ({ page }) => {
  const project = await (await page.request.post('/api/projects', { data: { name: 'Frozen application comparison', files: [
    { path: 'index.html', content: '<link rel="stylesheet" href="site.css"><h1>Stable page</h1>' },
    { path: 'site.css', content: 'h1 {color:black}' },
  ] } })).json();
  const api = '/api/projects/' + project.id;
  const left = await (await page.request.post(api + '/states', { data: { name: 'Copy', owner: 'Jo' } })).json();
  const right = await (await page.request.post(api + '/states', { data: { name: 'Palette', owner: 'Ryan' } })).json();
  async function save(id: string, revision: string, path: string, content: string) {
    const result = await page.request.put(api + '/states/' + id + '/file', { data: { revision, path, content } });
    expect(result.ok(), await result.text()).toBe(true);
    return result.json();
  }
  const link = '<link rel="stylesheet" href="site.css">';
  const copy = await save(left.id, left.head, 'index.html', link + '<h1>Updated copy</h1>');
  let palette = await save(right.id, right.head, 'site.css', 'h1 {color:rgb(24, 50, 80)}');
  await page.goto('/#states?project=' + project.id + '&state=' + left.id + '&compare=' + right.id);
  await page.getByRole('button', { name: 'Preview compared applications' }).click();
  const copyFrame = page.frameLocator('iframe[title="Copy application output"]');
  const paletteFrame = page.frameLocator('iframe[title="Palette application output"]');
  await expect(copyFrame.getByRole('heading', { name: 'Updated copy' })).toBeVisible();
  await expect(paletteFrame.getByRole('heading', { name: 'Stable page' })).toHaveCSS('color', 'rgb(24, 50, 80)');
  palette = await save(right.id, palette.revision, 'site.css', '/* Reviewed palette */ h1 {color:rgb(24, 50, 80)}');
  await page.getByRole('button', { name: 'Build combined candidate' }).click();
  await expect(page.getByText('A selected state changed. Reload its revision.', { exact: true })).toBeVisible();
  expect(await page.frameLocator('iframe[title="Palette application output"]').getByRole('heading', { name: 'Stable page' })
    .evaluate(element => getComputedStyle(element).color)).toBe('rgb(24, 50, 80)');
  await page.getByRole('button', { name: 'Hide compared applications' }).click();
  await expect(page.getByText(palette.revision.slice(0, 8), { exact: true }).first()).toBeVisible({ timeout: 20000 });
  await page.getByRole('button', { name: 'Preview compared applications' }).click();
  await page.getByRole('button', { name: 'Build combined candidate' }).click();
  await expect(page).toHaveURL(/#integration.*report=/);
  await page.getByText('Review discussion · 0', { exact: true }).click();
  await page.getByRole('textbox', { name: 'Review note' }).fill('Please check both changes in the combined app.');
  await page.getByRole('button', { name: 'Post review note' }).click();
  await expect(page.locator('.notes').getByText('Please check both changes in the combined app.')).toBeVisible();
  await page.getByRole('button', { name: 'Preview candidate app' }).click();
  const combined = page.frameLocator('iframe[title="Integration candidate application output"]');
  await expect(combined.getByRole('heading', { name: 'Updated copy' })).toHaveCSS('color', 'rgb(24, 50, 80)');
  await page.getByLabel('Compare with').selectOption({ label: 'Stable' });
  await expect(page.frameLocator('iframe[title="Stable application output"]').getByRole('heading', { name: 'Stable page' })).toBeVisible();
  await save(right.id, palette.revision, 'site.css', 'h1 {color:red}');
  await expect(combined.getByRole('heading', { name: 'Updated copy' })).toHaveCSS('color', 'rgb(24, 50, 80)');
  await page.getByLabel('Compare with').selectOption({ label: 'Palette' });
  await expect(paletteFrame.getByRole('heading', { name: 'Stable page' })).toHaveCSS('color', 'rgb(24, 50, 80)');
  const reportId = new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('report');
  const passport = await (await page.request.get(api + '/integrations/' + reportId + '/passport')).json();
  expect(passport.inputs.map((input: {revision: string}) => input.revision)).toEqual([copy.revision, palette.revision]);
  expect(passport.freshness).toBe('stale');
  expect(passport.stable.current).toBe(project.stable);
});

test('a maintainer records a named Intent Contract and sees approval blocked until there is evidence', async ({ page }) => {
  const project = await (await page.request.post('/api/projects', { data: { name: 'Intent Contract browser fixture' } })).json();
  const base = '/api/projects/' + project.id;
  const state = await (await page.request.post(base + '/states', { data: { name: 'Website', owner: 'Jo' } })).json();
  const saved = await page.request.put(base + '/states/' + state.id + '/file', { data: {
    path: 'index.html', revision: state.head, content: '<h1>Review me</h1>',
  } });
  expect(saved.ok()).toBe(true);
  const report = await (await page.request.post(base + '/integrations', { data: { states: [state.id] } })).json();
  await page.goto('/#integration?project=' + project.id + '&report=' + report.id);
  await page.getByText('Require a named test', { exact: true }).click();
  await page.getByLabel('Test file').fill('tests/website.test.mjs');
  await page.getByLabel('Exact test name').fill('renders its heading');
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Add required test' }).click();
  await expect(page.getByRole('region', { name: 'Required test evidence' })).toContainText('renders its heading · unavailable');
  await expect(page.getByRole('button', { name: 'Approve and update stable' })).toBeDisabled();
});
