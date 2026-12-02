import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

test('uses the exact supplied wordmark during startup and at phone width', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 760 });
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/access/session', async route => { await waiting; await route.continue(); });
  try {
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    const startup = page.getByRole('status').getByRole('img', { name: 'DUALSTATE' });
    await expect(startup).toBeVisible();
    const src = await startup.getAttribute('src');
    expect(src).toBeTruthy();
    const [download, supplied] = await Promise.all([
      page.request.get(src!).then(response => response.body()),
      readFile('apps/web/src/assets/dualstate-wordmark.jpg'),
    ]);
    expect(download.equals(supplied)).toBe(true);
  } finally { release(); }
  const header = page.getByRole('banner').getByRole('img', { name: 'DUALSTATE' });
  await expect(header).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  const sizes = await header.evaluate((image: HTMLImageElement) => [image.naturalWidth, image.naturalHeight]);
  expect(sizes).toEqual([1280, 426]);
});
