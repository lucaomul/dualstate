import { createHmac, randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createApi } from './server.ts';
import { type StripeBillingConfig } from './billing.ts';

it('reconciles an organization subscription from signed events and applies its live preview allowance', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ds-billing-'));
  const config: StripeBillingConfig = {
    key: 'sk_test_' + randomBytes(24).toString('hex'), webhookSecret: 'whsec_' + randomBytes(24).toString('hex'),
    returnOrigin: 'http://127.0.0.1:3100', unsubscribedPreviewStarts: 0,
    plans: [{ id: 'preview', label: 'Operator configured', price: 'price_Configured1', previewStarts: 3 }],
  };
  const token = randomBytes(32).toString('hex');
  const customer = 'cus_Fixture01', checkoutKeys: string[] = [];
  let customers = 0, reads = 0, portalCalls = 0, subscriptions: object[] = [];
  const transport: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    expect(url.origin).toBe('https://api.stripe.com');
    expect(init?.headers).toMatchObject({ Authorization: 'Bearer ' + config.key, 'Stripe-Version': '2024-06-20' });
    if (url.pathname === '/v1/customers') {
      customers++;
      expect(String(init?.body)).toContain('metadata%5Bdualstate_organization%5D');
      return Response.json({ id: customer });
    }
    if (url.pathname === '/v1/checkout/sessions') {
      const headers = init?.headers as Record<string, string>;
      const fields = new URLSearchParams(String(init?.body));
      expect(fields.get('customer')).toBe(customer);
      expect(fields.get('line_items[0][price]')).toBe(config.plans[0].price);
      expect(fields.get('success_url')).toBe(config.returnOrigin + '/#team');
      checkoutKeys.push(headers['Idempotency-Key']);
      return Response.json({ status: 'open', url: 'https://checkout.stripe.com/c/pay/fixture' });
    }
    if (url.pathname === '/v1/billing_portal/sessions') {
      portalCalls++;
      return Response.json({ url: 'https://billing.stripe.com/p/session/fixture' });
    }
    expect(url.pathname).toBe('/v1/subscriptions');
    expect(url.searchParams.get('customer')).toBe(customer);
    reads++;
    return Response.json({ data: subscriptions, has_more: false });
  };
  const start = () => createApi({ root, token, billing: config, billingTransport: transport, liveStartsPerDay: 2,
    liveBroker: { token: randomBytes(32).toString('hex'), port: 1 } });
  let api = await start();
  try {
    async function call(actor: string, method: 'GET' | 'POST' | 'PUT', url: string, payload?: object, status = 200) {
      const result = await api.inject({ method, url: '/api' + url, payload, headers: { authorization: 'Bearer ' + actor } });
      expect(result.statusCode, result.body).toBe(status);
      return result.json();
    }
    const original = await call(token, 'POST', '/projects', { name: 'Membership seed' });
    const createActor = async (name: string) => (await call(token, 'POST', '/projects/' + original.id + '/members', { name, role: 'reader' })).token;
    const owner = await createActor('Owner'), member = await createActor('Member'), outside = await createActor('Outside');
    const org = '/organizations/' + (await call(owner, 'POST', '/organizations', { name: 'Billing workspace' })).id;
    const invite = await call(owner, 'POST', org + '/invitations');
    await call(member, 'POST', '/organizations/join', { code: invite.code });
    const ownerId = (await call(owner, 'GET', '/access/session')).actor.id;
    const team = org + '/teams/' + (await call(owner, 'POST', org + '/teams', { name: 'Preview operators' })).id;
    await call(owner, 'PUT', team + '/members', { actor: ownerId, enabled: true });
    const project = await call(owner, 'POST', org + '/projects', { name: 'App' });
    await call(owner, 'PUT', team + '/projects/' + project.id, { role: 'contributor' });
    const state = await call(owner, 'POST', '/projects/' + project.id + '/states', { name: 'Preview state', owner: 'Owner' });
    const live = '/projects/' + project.id + '/states/' + state.id + '/live-preview';
    const base = org + '/billing';
    expect(await call(member, 'GET', base)).toMatchObject({ canCheckout: false, status: 'none', usage: { dailyLimit: 0 } });
    await call(outside, 'GET', base, undefined, 404);
    await call(member, 'POST', base + '/checkout', { plan: 'preview', confirm: true }, 403);
    await call(owner, 'POST', base + '/checkout', { plan: 'preview' }, 400);
    await call(owner, 'POST', base + '/checkout', { plan: 'not-configured', confirm: true }, 422);
    await call(owner, 'POST', live, { revision: state.head }, 429);
    for (let attempt = 0; attempt < 2; attempt++)
      expect(await call(owner, 'POST', base + '/checkout', { plan: 'preview', confirm: true })).toEqual({ url: 'https://checkout.stripe.com/c/pay/fixture' });
    expect(customers).toBe(1);
    expect(checkoutKeys).toEqual([checkoutKeys[0], checkoutKeys[0]]);

    const now = Math.floor(Date.now() / 1000);
    const subscription = { id: 'sub_Fixture1', customer, status: 'trialing', created: now - 60,
      current_period_end: now + 86400, cancel_at_period_end: false,
      items: { has_more: false, data: [{ price: { id: config.plans[0].price } }] } };
    async function deliver(id: string, liveMode = false, time = now, signed = true) {
      const payload = JSON.stringify({ id: 'evt_' + id, type: 'customer.subscription.updated', livemode: liveMode,
        data: { object: { customer, status: 'trialing' } } });
      const digest = createHmac('sha256', config.webhookSecret).update(time + '.' + payload).digest('hex');
      return api.inject({ method: 'POST', url: '/api/billing/stripe/webhook', payload,
        headers: { 'content-type': 'application/json', 'stripe-signature': 't=' + time + ',v1=' + (signed ? digest : '0'.repeat(64)) } });
    }
    subscriptions = [subscription];
    expect((await deliver('fixture01', false, now - 360)).statusCode).toBe(401);
    expect((await deliver('fixture01', false, now, false)).statusCode).toBe(401);
    expect((await deliver('fixture01', true)).statusCode).toBe(400);
    expect((await deliver('fixture01')).statusCode).toBe(204);
    const first = reads;
    expect((await deliver('fixture01')).statusCode).toBe(204);
    expect(reads).toBe(first);
    const entitled = await call(member, 'GET', base);
    expect(entitled).toMatchObject({ plan: 'preview', status: 'trialing', usage: { dailyLimit: 2, previewStarts: 0 } });
    expect(JSON.stringify(entitled)).not.toContain(customer);
    expect(JSON.stringify(entitled)).not.toContain(config.plans[0].price);
    // The test broker port is closed. A verified allowance can dispatch, but cannot yield a preview.
    await call(owner, 'POST', live, { revision: state.head }, 503);
    expect((await call(owner, 'GET', base)).usage).toEqual({ dailyLimit: 2, previewStarts: 1 });
    await call(member, 'POST', base + '/portal', { confirm: true }, 403);
    expect(await call(owner, 'POST', base + '/portal', { confirm: true })).toEqual({ url: 'https://billing.stripe.com/p/session/fixture' });
    expect(portalCalls).toBe(1);
    subscriptions = [{ ...subscription, status: 'active', cancel_at_period_end: true }];
    expect((await deliver('fixture02')).statusCode).toBe(204);
    expect(await call(owner, 'GET', base)).toMatchObject({ status: 'active', cancellationScheduled: true, usage: { dailyLimit: 2 } });
    subscriptions = [{ ...subscription, status: 'canceled' }];
    // The event only triggers reconciliation. Its stale subscription fields cannot reinstate access.
    expect((await deliver('fixture03')).statusCode).toBe(204);
    expect((await call(owner, 'GET', base)).status).toBe('canceled');
    await call(owner, 'POST', live, { revision: state.head }, 429);
    await api.close();
    await expect(createApi({ root, token, billing: { ...config, key: config.key.replace('_test_', '_live_'),
      returnOrigin: 'https://dualstate.example' }, billingTransport: transport })).rejects.toThrow('separate billing data');
    api = await start();
    expect((await call(owner, 'GET', base)).usage).toEqual({ dailyLimit: 0, previewStarts: 1 });
    const afterRestart = reads;
    expect((await deliver('fixture03')).statusCode).toBe(204);
    expect(reads).toBe(afterRestart);
    subscriptions = [{ ...subscription, status: 'active', items: { has_more: false, data: [{ price: { id: 'price_Unknown01' } }] } }];
    expect(await call(owner, 'POST', base + '/refresh')).toMatchObject({ status: 'unmapped', plan: null, usage: { dailyLimit: 0 } });
  } finally { await api.close(); await rm(root, { recursive: true, force: true }); }
}, 30_000);
