import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { expect, test } from '@playwright/test';
import { createApi } from '../apps/api/src/server.ts';
import { SupabaseAuth } from '../apps/api/src/supabase-auth.ts';

test('a Supabase bearer session renders only its authorized project in the existing desktop UI', async ({ page }) => {
  const root = await mkdtemp(join(tmpdir(), 'dualstate-supabase-browser-'));
  const issuer = 'https://auth.example.test/auth/v1';
  const adminUser = randomUUID(), viewerUser = randomUUID();
  const key = await generateKeyPair('ES256');
  const publicKey = { ...(await exportJWK(key.publicKey)), alg: 'ES256', kid: 'fixture' };
  const sign = (subject: string) => new SignJWT({ role: 'authenticated', user_metadata: { admin: true } })
    .setIssuer(issuer).setAudience('authenticated').setSubject(subject).setExpirationTime('5m')
    .setProtectedHeader({ alg: 'ES256', kid: 'fixture' }).sign(key.privateKey);
  const api = await createApi({ root, webRoot: resolve('apps/web/dist'), supabase: new SupabaseAuth({
    issuer, audience: 'authenticated', administrators: [adminUser],
  }, async () => Response.json({ keys: [publicKey] })) });
  try {
    const origin = await api.listen({ host: '127.0.0.1', port: 0 });
    const [admin, viewer] = await Promise.all([sign(adminUser), sign(viewerUser)]);
    async function add(path: string, data: object) {
      const response = await page.request.post(origin + '/api' + path, { headers: { authorization: 'Bearer ' + admin }, data });
      expect(response.ok(), await response.text()).toBe(true);
      return response.json();
    }
    const visible = await add('/projects', { name: 'Viewer project', files: [{ path: 'example.ts', content: 'export const value = 2;' }] });
    const privateProject = await add('/projects', { name: 'Private project' });
    await add('/projects/' + visible.id + '/members', { name: 'Avery', role: 'reader', subject: viewerUser });
    const state = await add('/projects/' + visible.id + '/states', { name: 'Current changes', owner: 'Maintainer' });
    await page.addInitScript(token => sessionStorage.setItem('dualstate-token', token), viewer);
    await page.goto(origin + '/#code?project=' + visible.id + '&state=' + state.id + '&file=example.ts');
    await expect(page.getByText('Read-only', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Accept & save' })).toHaveCount(0);
    await expect(page.getByRole('option', { name: 'Private project', exact: true })).toHaveCount(0);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(origin + '/#workspace?project=' + privateProject.id);
    await expect(page.getByText('The linked project is unavailable.', { exact: false })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  } finally { await page.close(); await api.close(); await rm(root,{recursive:true,force:true}); }
});
