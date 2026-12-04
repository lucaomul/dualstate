import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { createApi } from '../apps/api/src/server.ts';

test('organization members see usage while only the owner can start Stripe checkout', async ({ browser }) => {
  const root = await mkdtemp(join(tmpdir(), 'ds-billing-browser-'));
  const rootToken = randomBytes(32).toString('hex');
  let sessions = 0;
  const app = await createApi({
    token: rootToken, root, webRoot: resolve('apps/web/dist'), billing: {
      key: 'sk_test_' + randomBytes(24).toString('hex'), webhookSecret: 'whsec_' + randomBytes(24).toString('hex'),
      returnOrigin: 'http://127.0.0.1:3100', unsubscribedPreviewStarts: 1,
      plans: [{ id: 'preview', label: 'Preview plan fixture', price: 'price_Configured1', previewStarts: 4 }],
    },
    billingTransport: async input => {
      const url = new URL(String(input));
      if (url.pathname === '/v1/customers') return Response.json({ id: 'cus_Fixture14' });
      expect(url.pathname).toBe('/v1/checkout/sessions');
      sessions++;
      return Response.json({ url: 'https://checkout.stripe.com/c/pay/checkout-fixture', status: 'open' });
    },
  });
  const a = await browser.newContext(), b = await browser.newContext();
  try {
    const origin = await app.listen({ host: '127.0.0.1', port: 0 });
    async function post(actor: string, url: string, data?: object) {
      const response = await a.request.post(origin + '/api' + url, { headers: { authorization: 'Bearer ' + actor }, data });
      expect(response.ok(), await response.text()).toBe(true);
      return response.json();
    }
    const p = await post(rootToken, '/projects', { name: 'Membership seed' });
    const createActor = async (name: string) => (await post(rootToken, '/projects/' + p.id + '/members', { name, role: 'reader' })).token;
    const owner = await createActor('Owner'), member = await createActor('Member');
    const org = '/organizations/' + (await post(owner, '/organizations', { name: 'Configured billing' })).id;
    const invite = await post(owner, org + '/invitations');
    await post(member, '/organizations/join', { code: invite.code });
    await a.route('https://checkout.stripe.com/**', route => route.fulfill({ contentType: 'text/plain', body: 'Controlled checkout destination' }));
    for (const [context, credential] of [[a, owner], [b, member]] as const) {
      const page = await context.newPage();
      await page.addInitScript(key => sessionStorage.setItem('dualstate-token', key), credential);
      await page.goto(origin + '/#team');
      await page.getByText('Billing and usage', { exact: true }).click();
      await expect(page.getByText(/Interactive preview starts today · 0 of 1/)).toBeVisible();
    }
    await expect(b.pages()[0].getByRole('button', { name: 'Continue to Stripe checkout' })).toHaveCount(0);
    expect(sessions).toBe(0);
    const page = a.pages()[0];
    await expect(page.getByLabel('Subscription plan').locator('option')).toHaveText('Preview plan fixture');
    await page.getByRole('button', { name: 'Continue to Stripe checkout' }).click();
    await expect(page).toHaveURL('https://checkout.stripe.com/c/pay/checkout-fixture');
    expect(sessions).toBe(1);
  } finally {
    await a.close();
    await b.close();
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});
