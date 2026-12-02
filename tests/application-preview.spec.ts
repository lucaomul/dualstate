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
  await page.goto('/#integration?project=' + project.id);
  await page.getByRole('button', { name: 'Preview candidate app' }).click();
  await expect(page.frameLocator('iframe[title="Integration candidate application output"]').getByRole('heading', { name: 'State page' })).toBeVisible();
});
