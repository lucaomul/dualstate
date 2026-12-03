import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

test('uses the transparent PNG wordmark during startup and at phone width', async ({ page }) => {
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
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0);
    return { width: canvas.width, height: canvas.height, cornerAlpha: context.getImageData(0, 0, 1, 1).data[3] };
  });
  expect(sizes).toEqual({ width: 1380, height: 72, cornerAlpha: 0 });
  await expect(header).toHaveCSS('filter', 'none');

  await page.goto('/#settings');
  await page.getByRole('button', { name: 'Executive Monochrome Light', exact: true }).click();
  await expect(header).toHaveCSS('filter', 'brightness(0) opacity(0.84)');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});
