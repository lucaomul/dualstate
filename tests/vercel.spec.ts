import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { createApi } from '../apps/api/src/server.ts';
import { Workspace } from '../apps/api/src/workspace.ts';

test('a configured Vercel project shows only exact revision deployment evidence', async ({ page }) => {
  const root = await mkdtemp(join(tmpdir(), 'ds-vercel-browser-'));
  const workspace = new Workspace(root);
  const p = await workspace.create('Vercel evidence', [{ path: 'index.html', content: '<h1>Build source</h1>' }]);
  workspace.close();
  const token = randomBytes(32).toString('hex');
  const app = await createApi({
    root, token, webRoot: resolve('apps/web/dist'),
    vercel: [{ project: p.id, team: 'team_Configured', vercelProject: 'prj_Configured', token: randomBytes(24).toString('hex') }],
    vercelTransport: async input => {
      const url = new URL(String(input));
      expect(url.searchParams.get('sha')).toBe(p.stable);
      const entry = { uid: 'dpl_Matching', projectId: 'prj_Configured', team: { id: 'team_Configured' },
        readyState: 'READY', created: Date.now(), url: 'matching-build.vercel.app', target: 'production' };
      return Response.json({ deployments: [
        { ...entry, gitSource: { sha: p.stable } },
        { ...entry, uid: 'dpl_Older', gitSource: { sha: 'a'.repeat(40) }, url: 'another-build.vercel.app' },
      ], pagination: { next: null } });
    },
  });
  try {
    const origin = await app.listen({ host: '127.0.0.1', port: 0 });
    await page.addInitScript(key => sessionStorage.setItem('dualstate-token', key), token);
    await page.goto(origin + '/#project?project=' + p.id);
    await page.getByText('Vercel deployments', { exact: true }).click();
    await expect(page.getByText(p.stable, { exact: true })).toBeVisible();
    await expect(page.getByText('Build ready', { exact: true })).toBeVisible();
    const links = page.getByRole('link', { name: 'Open deployment' });
    await expect(links).toHaveCount(1);
    await expect(links).toHaveAttribute('href', 'https://matching-build.vercel.app');
  } finally { await page.close(); await app.close(); await rm(root, { force: true, recursive: true }); }
});
