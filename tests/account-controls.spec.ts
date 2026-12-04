import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { createApi } from '../apps/api/src/server';

test('two members hand off an organization, export a profile and close only the departing account', async ({
  browser,
}) => {
  const root = await mkdtemp(join(tmpdir(), 'dualstate-account-browser-')),
    admin = randomBytes(32).toString('hex');
  const app = await createApi({ root, token: admin, webRoot: resolve('apps/web/dist') });
  const left = await browser.newContext({ viewport: { width: 390, height: 844 } }),
    right = await browser.newContext();
  try {
    const origin = await app.listen({ host: '127.0.0.1', port: 0 });
    async function post(path: string, token: string, data?: object) {
      const reply = await left.request.post(origin + '/api' + path, {
        data,
        headers: { authorization: 'Bearer ' + token },
      });
      expect(reply.ok(), await reply.text()).toBe(true);
      return reply.json();
    }
    const project = await post('/projects', admin, { name: 'Two owners' });
    const endpoint = '/projects/' + project.id + '/members';
    const first = await post(endpoint, admin, { name: 'Rowan', role: 'contributor' });
    const next = await post(endpoint, admin, { name: 'Sky', role: 'reader' });
    const { id } = await post('/organizations', first.token, { name: 'Design lab' }),
      org = '/organizations/' + id;
    const invite = await post(org + '/invitations', first.token);
    await post('/organizations/join', next.token, { code: invite.code });
    const owner = await left.newPage(),
      member = await right.newPage();
    for (const [page, token] of [
      [owner, first.token],
      [member, next.token],
    ] as const) {
      await page.goto(origin);
      await page.evaluate((value) => sessionStorage.setItem('dualstate-token', value), token);
      await page.goto(origin + '/#settings');
      await page.reload();
      page.on('dialog', (dialog) => dialog.accept());
    }
    await owner.getByText('Edit public profile', { exact: true }).click();
    await owner.getByLabel('Display name', { exact: true }).fill('Rowan Gray');
    await owner.getByLabel('Member handle').fill('Rowan_Gray');
    await owner.getByRole('button', { name: 'Save profile' }).click();
    await expect(owner.getByText('Profile saved.')).toBeVisible();
    await owner.getByText('Download account data', { exact: true }).click();
    const capture=process.env.DUALSTATE_REVIEW_SCREENSHOTS;
    if(capture){
      await mkdir(capture,{recursive:true});
      await owner.setViewportSize({width:1440,height:1000});
      await owner.getByRole('region',{name:'Personal account'}).scrollIntoViewIfNeeded();
      await owner.screenshot({path:join(capture,'personal-account.png'),animations:'disabled'});
      await owner.setViewportSize({width:390,height:844});
    }
    const download = owner.waitForEvent('download');
    await owner.getByRole('button', { name: 'Download personal JSON' }).click();
    const file = await download;
    const exported = JSON.parse(await readFile((await file.path())!, 'utf8'));
    expect(exported).toMatchObject({ version: 1, profile: {handle: 'rowan_gray'}, briefingPreferences: [], ownershipTransfers: [],
      organizations: [expect.objectContaining({id, owner: 1})] });
    expect(JSON.stringify(exported)).not.toContain(first.token);
    await owner.getByText('Close workspace account', { exact: true }).click();
    await owner.getByRole('button', { name: 'Open team settings' }).click();
    await owner.getByText('Organization ownership', { exact: true }).click();
    await owner.getByLabel('New owner').selectOption(next.member.id);
    await owner.getByRole('button', { name: 'Offer ownership' }).click();
    await expect(owner.getByText(/Ownership offered to Sky/)).toBeVisible();
    await member.goto(origin + '/#team');
    await member.getByText('Organization ownership', { exact: true }).click();
    await member.getByRole('button', { name: 'Accept ownership' }).click();
    await expect(member.getByRole('button', { name: 'Create invitation' })).toBeVisible();
    await owner.goto(origin + '/#settings');
    await owner.reload();
    await owner.getByText('Close workspace account', { exact: true }).click();
    await owner.getByRole('button', { name: 'Request closure' }).click();
    // Each browser can contain offline drafts for several accounts. Only the departing member's are erased.
    await owner.evaluate(
      async ([a, b]) => {
        for (const person of [a, b])
          await new Promise<void>((resolve, reject) => {
            const open = indexedDB.open(JSON.stringify(['dualstate-shared-v1', person, '/state', 'source.ts']));
            open.onsuccess = () => {
              open.result.close();
              resolve();
            };
            open.onerror = () => reject(open.error);
          });
      },
      [first.member.id, next.member.id],
    );
    const submit = owner.getByRole('button', { name: 'Permanently close account' });
    await expect(submit).toBeDisabled();
    await owner.getByLabel('Type CLOSE to confirm').fill('CLOSE');
    await submit.click();
    await expect(owner.getByText('Workspace account closed. Private server data cleanup finished.')).toBeVisible();
    expect(await owner.evaluate(() => sessionStorage.getItem('dualstate-token'))).toBeNull();
    const stored = await owner.evaluate(async () => (await indexedDB.databases()).map((db) => db.name).join(' '));
    expect(stored).toContain(next.member.id);
    expect(stored).not.toContain(first.member.id);
    const get = (token: string) =>
      left.request.get(origin + '/api/projects/' + project.id, { headers: { authorization: 'Bearer ' + token } });
    expect((await get(first.token)).status()).toBe(401);
    expect((await get(next.token)).status()).toBe(200);
  } finally {
    await left.close();
    await right.close();
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});
