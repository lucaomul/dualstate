import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

test('uses the approved PNG wordmark during startup and at phone width', async ({ page }) => {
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
    const [response, supplied] = await Promise.all([
      page.request.get(src!),
      readFile('apps/web/src/assets/dualstate-wordmark.png'),
    ]);
    expect(response.headers()['content-type']).toContain('image/png');
    expect((await response.body()).equals(supplied)).toBe(true);
  } finally { release(); }
  const header = page.getByRole('banner').getByRole('img', { name: 'DUALSTATE' });
  await expect(header).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  const sizes = await header.evaluate(async (image: HTMLImageElement) => {
    await image.decode();
    return [image.naturalWidth, image.naturalHeight];
  });
  expect(sizes).toEqual([1280, 426]);
});
