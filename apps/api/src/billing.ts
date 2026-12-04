import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { OrganizationBilling } from '../../../packages/shared/src/billing.ts';
import { InputError } from './git.ts';
import type { Organizations } from './organizations.ts';

export const stripeWebhookRoute = '/api/billing/stripe/webhook';
const price = z.string().regex(/^price_[a-zA-Z0-9_]{3,100}$/);
const customer = z.string().regex(/^cus_[a-zA-Z0-9]{3,100}$/);
const statuses = z.enum(['active', 'trialing', 'past_due', 'unpaid', 'canceled', 'incomplete', 'incomplete_expired', 'paused']);
const configSchema = z.object({
  key: z.string().regex(/^(sk|rk)_(test|live)_[a-zA-Z0-9]{12,200}$/),
  webhookSecret: z.string().regex(/^whsec_[a-zA-Z0-9]{16,200}$/),
  returnOrigin: z.url(),
  unsubscribedSeats: z.number().int().min(1).max(10_000).optional(),
  unsubscribedBuilderRequests: z.number().int().min(0).max(100_000).optional(),
  unsubscribedPreviewStarts: z.number().int().min(0).max(100_000),
  plans: z.array(z.object({ id: z.string().regex(/^[a-z0-9-]{1,40}$/), label: z.string().trim().min(1).max(80),
    price, previewStarts: z.number().int().min(0).max(100_000),
    seatsPerUnit: z.number().int().min(1).max(1000).optional(), builderRequests: z.number().int().min(0).max(100_000).optional() }).strict()).min(1).max(10),
}).strict().refine(value =>
  (!value.plans.some(plan => plan.seatsPerUnit !== undefined) || value.unsubscribedSeats !== undefined) &&
  (!value.plans.some(plan => plan.builderRequests !== undefined) || value.unsubscribedBuilderRequests !== undefined),
  { message: 'Configure unsubscribed fallbacks for every metered resource' });
export type StripeBillingConfig = z.infer<typeof configSchema>;

export function billingConfig(env: NodeJS.ProcessEnv): StripeBillingConfig | undefined {
  const values = [env.DUALSTATE_STRIPE_API_KEY, env.DUALSTATE_STRIPE_WEBHOOK_SECRET, env.DUALSTATE_BILLING_RETURN_ORIGIN,
    env.DUALSTATE_BILLING_UNSUBSCRIBED_PREVIEWS, env.DUALSTATE_BILLING_PLANS];
  if (!values.some(Boolean)) return;
  try {
    if (!values.every(Boolean)) throw new Error('incomplete');
    return configSchema.parse({ key: values[0], webhookSecret: values[1], returnOrigin: values[2],
      unsubscribedPreviewStarts: Number(values[3]),
      unsubscribedSeats: env.DUALSTATE_BILLING_UNSUBSCRIBED_SEATS ? Number(env.DUALSTATE_BILLING_UNSUBSCRIBED_SEATS) : undefined,
      unsubscribedBuilderRequests: env.DUALSTATE_BILLING_UNSUBSCRIBED_BUILDER ? Number(env.DUALSTATE_BILLING_UNSUBSCRIBED_BUILDER) : undefined, plans: JSON.parse(values[4]!) });
  } catch { throw new Error('Configure all Stripe billing settings with explicit plans and preview allowances'); }
}

type Status = OrganizationBilling['status'];
type Subscription = { status: Status; plan: string | null; price_id: string | null; period_end: number | null; cancel_at_end: boolean; quantity?: number; version?: number };
const eligible = (status: Status) => status === 'active' || status === 'trialing';
const maySubscribe = (status: Status) => status === 'none' || status === 'canceled' || status === 'incomplete_expired';
const linkedSubscription = z.object({
  id: z.string().regex(/^sub_[a-zA-Z0-9]{3,100}$/), customer, status: statuses, created: z.number().int().nonnegative(),
  current_period_end: z.number().int().positive().max(9999999999), cancel_at_period_end: z.boolean(),
  items: z.object({ has_more: z.boolean(), data: z.array(z.object({ price: z.object({ id: price }), quantity: z.number().int().min(1).max(10_000).optional() })).max(10) }),
});
type StripeSubscription = z.infer<typeof linkedSubscription>;

export class StripeBilling {
  private db: DatabaseSync;
  private active = new Set<string>();
  private origin: string;
  private live: boolean;
  private transport: typeof fetch;
  private clock: () => number;
  readonly config: StripeBillingConfig;
  constructor(file: string, value: StripeBillingConfig, transport = fetch, clock = Date.now) {
    this.transport = transport;
    this.clock = clock;
    const checked = configSchema.safeParse(value);
    if (!checked.success || new Set(value.plans.map(plan => plan.id)).size !== value.plans.length ||
      new Set(value.plans.map(plan => plan.price)).size !== value.plans.length) throw new Error('Invalid Stripe billing configuration');
    this.config = checked.data;
    const url = new URL(value.returnOrigin);
    this.live = value.key.includes('_live_');
    if (url.pathname !== '/' || url.search || url.hash || url.username || url.password ||
      (url.protocol !== 'https:' && !(url.protocol === 'http:' && !this.live && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))))
      throw new Error('Configure the billing return HTTPS origin, or loopback HTTP for Stripe test mode');
    this.origin = url.origin;
    this.db = new DatabaseSync(file);
    this.db.exec(`PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS billing_customers(org TEXT PRIMARY KEY, customer TEXT NOT NULL UNIQUE);
      CREATE TABLE IF NOT EXISTS billing_subscriptions(org TEXT PRIMARY KEY, status TEXT NOT NULL, plan TEXT, price_id TEXT, period_end INTEGER, cancel_at_end INTEGER);
      CREATE TABLE IF NOT EXISTS billing_instance(id INTEGER PRIMARY KEY CHECK(id=1), live INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS billing_deliveries(event TEXT PRIMARY KEY, received INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS billing_delivery_expiry ON billing_deliveries(received);
      CREATE TABLE IF NOT EXISTS billing_checkout(org TEXT PRIMARY KEY, plan TEXT NOT NULL, nonce TEXT NOT NULL, expires INTEGER NOT NULL);`);
    const columns = this.db.prepare('PRAGMA table_info(billing_subscriptions)').all();
    if (!columns.some(column => column.name === 'quantity'))
      this.db.exec('ALTER TABLE billing_subscriptions ADD COLUMN quantity INTEGER NOT NULL DEFAULT 1');
    if (!columns.some(column => column.name === 'version'))
      this.db.exec('ALTER TABLE billing_subscriptions ADD COLUMN version INTEGER NOT NULL DEFAULT 1');
    this.db.prepare('INSERT OR IGNORE INTO billing_instance VALUES (1,?)').run(Number(this.live));
    if (this.db.prepare('SELECT live FROM billing_instance WHERE id=1').get()?.live !== Number(this.live)) {
      this.db.close();
      throw new Error('Stripe test and live modes require separate billing data');
    }
  }
  close() { this.db.close(); }

  private providerCustomer(org: string) {
    return this.db.prepare('SELECT customer FROM billing_customers WHERE org=?').get(org)?.customer as string | undefined;
  }
  private subscription(org: string): Subscription {
    return this.db.prepare('SELECT status,plan,price_id,period_end,cancel_at_end,quantity,version FROM billing_subscriptions WHERE org=?')
      .get(org) as unknown as Subscription | undefined ?? { status: 'none', plan: null, price_id: null, period_end: null, cancel_at_end: false };
  }

  private activePlan(state: Subscription) {
    if (eligible(state.status) && state.period_end && state.period_end * 1000 > this.clock())
      return this.config.plans.find(plan => plan.id === state.plan && plan.price === state.price_id);
  }

  allowance(org: string) {
    return this.activePlan(this.subscription(org))?.previewStarts ?? this.config.unsubscribedPreviewStarts;
  }

  seats(org: string) {
    const state = this.subscription(org);
    const plan = this.activePlan(state);
    if (plan?.seatsPerUnit) return Math.min(10_000, plan.seatsPerUnit * (state.quantity ?? 1));
    return this.config.unsubscribedSeats;
  }

  builderBudget(org: string) {
    return this.activePlan(this.subscription(org))?.builderRequests ?? this.config.unsubscribedBuilderRequests;
  }

  status(org: string, manage: boolean, used: number, ceiling?: number, members = 0, builderUsed = 0): OrganizationBilling {
    const state = this.subscription(org);
    const seats = this.seats(org);
    const builder = this.builderBudget(org);
    const pending = this.db.prepare('SELECT expires FROM billing_checkout WHERE org=? AND expires>?').get(org, Math.floor(this.clock() / 1000));
    return { configured: true, status: state.status, plan: state.plan,
      plans: this.config.plans.map(({ id, label, previewStarts, seatsPerUnit, builderRequests }) => ({ id, label, previewStarts, seatsPerUnit, builderRequests })),
      periodEnd: state.period_end ? new Date(state.period_end * 1000).toISOString() : null,
      cancellationScheduled: Boolean(state.cancel_at_end),
      checkoutPendingUntil: pending ? new Date(Number(pending.expires) * 1000).toISOString() : null,
      canCheckout: manage && maySubscribe(state.status), canManage: manage && Boolean(this.providerCustomer(org)),
      entitlementVersion: state.version ?? 0,
      ...(seats !== undefined && { seats: { used: members, active: Math.min(members, seats), limit: seats, quantity: this.activePlan(state) ? state.quantity ?? 1 : null } }),
      ...(builder !== undefined && { builder: { used: builderUsed, dailyLimit: builder } }),
      usage: { previewStarts: used, dailyLimit: Math.min(this.allowance(org), ceiling ?? Infinity) } };
  }

  private async request(path: string, body?: URLSearchParams, idempotency?: string) {
    try {
      const headers = { Authorization: 'Bearer ' + this.config.key, 'Stripe-Version': '2024-06-20',
        ...(body && { 'Content-Type': 'application/x-www-form-urlencoded' }),
        ...(idempotency && { 'Idempotency-Key': idempotency }) };
      const response = await this.transport('https://api.stripe.com/v1/' + path,
        { method: body ? 'POST' : 'GET', body, headers, redirect: 'error', signal: AbortSignal.timeout(8000) });
      if (response.ok) return await response.json() as unknown;
      await response.body?.cancel();
      if (response.status === 429) throw new InputError('The payment provider is busy. Try again shortly.', 503);
    } catch (issue) { if (issue instanceof InputError) throw issue; }
    throw new InputError('Could not complete the payment provider request', 502);
  }

  private link(value: string, host: string) {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.host !== host || url.username || url.password)
      throw new InputError('Unexpected payment provider destination', 502);
    return url.href;
  }

  async checkout(org: string, planId: string, authorize: () => void) {
    const plan = this.config.plans.find(candidate => candidate.id === planId);
    if (!plan) throw new InputError('Choose an active configured plan', 422);
    return this.exclusive(org, async () => {
      let customerId = this.providerCustomer(org);
      if (customerId) {
        const current = await this.currentSubscription(customerId);
        authorize();
        this.persistSubscription(org, current);
      }
      if (!maySubscribe(this.subscription(org).status)) throw new InputError('Manage the current subscription through the billing portal', 409);
      const time = Math.floor(this.clock() / 1000);
      let reserved = this.db.prepare('SELECT plan,nonce,expires FROM billing_checkout WHERE org=? AND expires>?')
        .get(org, time) as { plan: string; nonce: string; expires: number } | undefined;
      if (reserved && reserved.plan !== planId) throw new InputError('An organization checkout is already open for a different plan', 409);
      if (!customerId) {
        const response = z.object({ id: customer }).safeParse(await this.request('customers',
          new URLSearchParams({ 'metadata[dualstate_organization]': org }), 'dualstate-customer-' + org));
        if (!response.success) throw new InputError('Invalid payment customer response', 502);
        authorize();
        customerId = response.data.id;
        this.db.prepare('INSERT INTO billing_customers VALUES(?,?)').run(org, customerId);
      }
      authorize();
      if (!reserved) {
        reserved = { plan: planId, nonce: randomUUID(), expires: Math.floor(this.clock() / 1000) + 35 * 60 };
        this.db.prepare('INSERT OR REPLACE INTO billing_checkout VALUES(?,?,?,?)').run(org, planId, reserved.nonce, reserved.expires);
      }
      const result = z.object({ url: z.url().nullable(), status: z.enum(['open', 'complete', 'expired']) }).safeParse(await this.request(
        'checkout/sessions', new URLSearchParams({
          mode: 'subscription', customer: customerId, 'line_items[0][price]': plan.price, 'line_items[0][quantity]': '1',
          expires_at: String(reserved.expires), success_url: this.origin + '/#team', cancel_url: this.origin + '/#team',
        }), 'dualstate-checkout-' + reserved.nonce));
      authorize();
      if (!result.success) throw new InputError('Invalid payment checkout response', 502);
      if (result.data.status !== 'open' || !result.data.url) throw new InputError('Checkout is closed. Refresh billing status.', 409);
      return { url: this.link(result.data.url, 'checkout.stripe.com') };
    });
  }

  async portal(org: string, authorize: () => void) {
    const id = this.providerCustomer(org);
    if (!id) throw new InputError('This organization has no billing account', 409);
    const result = z.object({ url: z.url() }).safeParse(await this.request('billing_portal/sessions',
      new URLSearchParams({ customer: id, return_url: this.origin + '/#team' })));
    authorize();
    if (!result.success) throw new InputError('Invalid billing portal response', 502);
    return { url: this.link(result.data.url, 'billing.stripe.com') };
  }
  async refresh(org: string, authorize: () => void) {
    return this.exclusive(org, async () => {
      const id = this.providerCustomer(org);
      if (!id) throw new InputError('This organization has no billing account', 409);
      const subscription = await this.currentSubscription(id);
      authorize();
      this.persistSubscription(org, subscription);
    });
  }
  private async exclusive<T>(org: string, act: () => Promise<T>) {
    if (this.active.has(org) || this.active.size >= 8) throw new InputError('A billing update is in progress. Try again shortly.', 503);
    this.active.add(org);
    try { return await act(); } finally { this.active.delete(org); }
  }

  private async currentSubscription(id: string): Promise<Subscription> {
    const query = new URLSearchParams({ customer: id, status: 'all', limit: '100' });
    const records = z.object({ has_more: z.literal(false), data: z.array(linkedSubscription).max(100) })
      .safeParse(await this.request('subscriptions?' + query));
    if (!records.success || records.data.data.some(record => record.customer !== id))
      throw new InputError('Could not verify the payment subscription', 502);
    const requested = records.data.data;
    const entitled = requested.filter(item => eligible(item.status));
    const blocking = requested.filter(item => !maySubscribe(item.status));
    const latest = (list: StripeSubscription[]) => [...list].sort((a, b) => b.created - a.created || b.id.localeCompare(a.id))[0];
    const record = entitled[0] ?? latest(blocking) ?? latest(requested);
    if (!record) return { status: 'none', plan: null, price_id: null, period_end: null, cancel_at_end: false };
    const plan = !record.items.has_more && record.items.data.length === 1 ?
      this.config.plans.find(plan => plan.price === record.items.data[0].price.id) : undefined;
    const unmapped = entitled.length > 1 || (!plan && !maySubscribe(record.status));
    return { status: unmapped ? 'unmapped' : record.status, plan: unmapped ? null : plan?.id ?? null,
      price_id: unmapped ? null : plan?.price ?? null,
      period_end: record.current_period_end, cancel_at_end: record.cancel_at_period_end, quantity: record.items.data[0]?.quantity ?? 1 };
  }

  private persistSubscription(org: string, value: Subscription) {
    this.db.prepare(`INSERT INTO billing_subscriptions(org,status,plan,price_id,period_end,cancel_at_end,quantity) VALUES (?,?,?,?,?,?,?) ON CONFLICT(org)
      DO UPDATE SET status=excluded.status,plan=excluded.plan,price_id=excluded.price_id,
        period_end=excluded.period_end,cancel_at_end=excluded.cancel_at_end, quantity=excluded.quantity, version=version+1
      WHERE status IS NOT excluded.status OR plan IS NOT excluded.plan OR price_id IS NOT excluded.price_id
        OR period_end IS NOT excluded.period_end OR cancel_at_end IS NOT excluded.cancel_at_end OR quantity IS NOT excluded.quantity`)
      .run(org, value.status, value.plan, value.price_id, value.period_end, Number(value.cancel_at_end), value.quantity ?? 1);
    if (!maySubscribe(value.status)) this.db.prepare('DELETE FROM billing_checkout WHERE org=?').run(org);
  }

  async webhook(body: Buffer, signature: string | undefined) {
    const fields = signature?.slice(0, 2048).split(',') ?? [];
    const timestamp = fields.filter(value => /^t=[1-9][0-9]{0,11}$/.test(value));
    const signatures = fields.filter(value => /^v1=[a-f0-9]{64}$/.test(value)).slice(0, 4);
    if (timestamp.length !== 1 || Math.abs(this.clock() / 1000 - Number(timestamp[0].slice(2))) > 300)
      throw new InputError('Invalid Stripe webhook signature or timestamp', 401);
    const expected = createHmac('sha256', this.config.webhookSecret).update(timestamp[0].slice(2) + '.').update(body).digest();
    if (!signatures.some(value => timingSafeEqual(expected, Buffer.from(value.slice(3), 'hex'))))
      throw new InputError('Invalid Stripe webhook signature or timestamp', 401);
    let incoming: unknown;
    try { incoming = JSON.parse(body.toString('utf8')); } catch { throw new InputError('Invalid Stripe webhook body'); }
    const event = z.object({ id: z.string().regex(/^evt_[a-zA-Z0-9]{3,100}$/), type: z.string().max(100),
      livemode: z.boolean(), account: z.null().optional(), data: z.object({ object: z.unknown() }) }).parse(incoming);
    if (event.livemode !== this.live) throw new InputError('Unexpected Stripe billing mode', 400);
    if (!event.type.startsWith('customer.subscription.')) return;
    const { customer: id } = z.object({ customer }).parse(event.data.object);
    const org = this.db.prepare('SELECT org FROM billing_customers WHERE customer=?').get(id)?.org;
    if (typeof org !== 'string' || this.db.prepare('SELECT 1 FROM billing_deliveries WHERE event=?').get(event.id)) return;
    return this.exclusive(org, async () => {
      // Always re-read the provider because webhook delivery order is not guaranteed.
      const current = await this.currentSubscription(id);
      this.db.exec('BEGIN IMMEDIATE');
      try {
        this.persistSubscription(org, current);
        this.db.prepare('INSERT INTO billing_deliveries VALUES (?,?)').run(event.id, this.clock());
        this.db.prepare('DELETE FROM billing_deliveries WHERE received<?').run(this.clock() - 35 * 86_400_000);
        this.db.exec('COMMIT');
      } catch (issue) { this.db.exec('ROLLBACK'); throw issue; }
      return org;
    });
  }
}

export async function registerStripeBilling(api: FastifyInstance, billing: StripeBilling | undefined, orgs: Organizations,
  verifySession: (req: FastifyRequest) => void, starts: (org: string) => number, changed: (org: string) => void, ceiling?: number, builderUsed: (org: string) => number = () => 0) {
  const orgParams = z.object({ org: z.uuid() });
  const base = '/api/organizations/:org/billing';
  const scoped = { config: { organization: true } };
  function owner(req: FastifyRequest, org: string) {
    verifySession(req);
    const actor = req.access!.actor.id;
    orgs.requireMember(org, actor);
    orgs.owner(org, actor);
  }
  api.get(base, scoped, req => {
    const { org } = orgParams.parse(req.params);
    const actor = req.access!.actor.id;
    orgs.requireMember(org, actor);
    const result: OrganizationBilling = billing ? billing.status(org, orgs.isOwner(org, actor), starts(org), ceiling, orgs.seatsUsed(org), builderUsed(org))
      : { configured: false, status: 'none', plan: null, plans: [], periodEnd: null, cancellationScheduled: false,
        checkoutPendingUntil: null, canCheckout: false, canManage: false, usage: null };
    return result;
  });
  if (!billing) return;
  api.post(base + '/checkout', scoped, req => {
    const { org } = orgParams.parse(req.params);
    owner(req, org);
    const { plan } = z.object({ plan: z.string().min(1).max(40), confirm: z.literal(true) }).strict().parse(req.body);
    return billing.checkout(org, plan, () => owner(req, org));
  });
  api.post(base + '/portal', scoped, req => {
    const { org } = orgParams.parse(req.params);
    owner(req, org);
    z.object({ confirm: z.literal(true) }).strict().parse(req.body);
    return billing.portal(org, () => owner(req, org));
  });
  api.post(base + '/refresh', scoped, async req => {
    const { org } = orgParams.parse(req.params);
    owner(req, org);
    await billing.refresh(org, () => owner(req, org));
    changed(org);
    return billing.status(org, true, starts(org), ceiling, orgs.seatsUsed(org), builderUsed(org));
  });
  await api.register(async scope => {
    scope.removeContentTypeParser('application/json');
    scope.addContentTypeParser('application/json', { parseAs: 'buffer', bodyLimit: 256 * 1024 }, (_req, body, done) => done(null, body));
    scope.post(stripeWebhookRoute, { bodyLimit: 256 * 1024 }, async (req, reply) => {
      const signature = req.headers['stripe-signature'];
      if (!Buffer.isBuffer(req.body) || typeof signature !== 'string')
        throw new InputError('Invalid Stripe webhook signature', 401);
      const org = await billing.webhook(req.body, signature);
      if (org) changed(org);
      return reply.code(204).send();
    });
  });
}
