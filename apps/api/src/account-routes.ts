import type {IdentityEraser} from './account-erasure.ts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { accountIdentity, personalScope } from './account-store.ts';
import { InputError } from './git.ts';
import type { WorkspaceMembers } from './access.ts';
import type { CompanionStore } from './companion-store.ts';

const profile = z
  .object({
    name: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(/^[^\p{C}]+$/u),
    handle: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z][a-z0-9_]{2,23}$/)
      .refine(
        (h) =>
          ![
            'admin',
            'administrator',
            'dualstate',
            'moderator',
            'pip',
            'root',
            'staff',
            'support',
            'system',
          ].includes(h),
      ),
    version: z.number().int().nonnegative(),
  })
  .strict();
interface Services {
  identityErasure?:IdentityEraser;
  members: WorkspaceMembers;
  companion: CompanionStore;
  personalData: (identity: string) => unknown;
  erase: (actor: string, identity: string) => void;
  changed: (actor: string) => void;
}

export function accountRoutes(api: FastifyInstance, services: Services) {
  const { members, companion, personalData, erase, changed } = services;
  const store = members.accounts;
  const challenges = new Map<string, { actor: string; nonce: string; expires: number }>();
  const root = '/api/account',
    route = { config: { personalAccount: true } };
  function self(req: FastifyRequest) {
    if (!req.access?.membershipEnabled || req.access.admin || !req.principal)
      throw new InputError('Use a named personal account for account controls', 403);
    const actor = req.access.actor;
    const external = req.principal.kind === 'supabase' ? req.principal.identity : undefined;
    const identity = accountIdentity(actor.id, external);
    return { actor, external, identity };
  }
  function clean() {
    for (const [key, value] of challenges) if (value.expires <= Date.now()) challenges.delete(key);
    try {
      store.drain(erase);
    } catch {
      api.log.error('Pending account cleanup will retry');
    }
  }
  let processing:Promise<void>|undefined;
  const cycle=()=>{clean();if(!processing)processing=store.erasures.tick(services.identityErasure).catch(()=>{api.log.error('Identity erasure worker will retry');}).finally(()=>{processing=undefined;});};
  cycle();
  const timer = setInterval(cycle, 60000).unref();
  api.addHook('preClose', async () => {
    clearInterval(timer);
    challenges.clear();
    await processing;
  });
  api.get('/api/operations/account-deletions',req=>{if(!req.access?.admin)throw new InputError('Administrator required',403);return {configured:!!services.identityErasure,requests:store.erasures.list()};});
  api.get('/api/operations/account-deletions/:request',req=>{if(!req.access?.admin)throw new InputError('Administrator required',403);return store.erasures.history(z.object({request:z.uuid()}).parse(req.params).request);});
  api.post('/api/operations/account-deletions/:request/retry',req=>{if(!req.access?.admin)throw new InputError('Administrator required',403);z.object({confirm:z.literal(true)}).strict().parse(req.body);store.erasures.retry(z.object({request:z.uuid()}).parse(req.params).request);return {queued:true};});
  api.get(root, route, (req) => {
    const { actor } = self(req);
    return { ...store.profile(actor), ownsOrganization: store.ownsOrganization(actor.id) };
  });
  api.put(root, route, (req) => {
    const { actor, external } = self(req),
      input = profile.parse(req.body);
    const result = members.updateProfile(actor, external, input.name, input.handle, input.version);
    changed(result.id);
    return result;
  });
  api.get(root + '/export', route, (req, reply) => {
    const { actor, identity } = self(req);
    const scope = personalScope(identity);
    const preferences = companion.db.prepare(`SELECT project,start,end,snooze FROM inbox
      WHERE actor=? ORDER BY project LIMIT 101`).all(scope);
    reply.header('Cache-Control', 'private, no-store');
    reply.header('Content-Disposition', 'attachment; filename="dualstate-personal-account.json"');
    return {
      version: 1,
      exportedAt: new Date().toISOString(),
      ...store.export(actor),
      ...companion.notifications.export(scope),
      briefingPreferences: preferences.slice(0, 100),
      briefingPreferencesTruncated: preferences.length > 100,
      personalMemories: companion.memories('personal', personalScope(identity)),
      builder: personalData(identity),
    };
  });
  api.post(root + '/closure', route, (req) => {
    const { actor, identity } = self(req);
    if (store.ownsOrganization(actor.id))
      throw new InputError('Transfer organization ownership before closing this account', 409);
    if (!challenges.has(identity) && challenges.size >= 1024)
      throw new InputError('Confirmation limit reached. Try again later.', 429);
    const challenge = { actor: actor.id, nonce: randomUUID(), expires: Date.now() + 5 * 60000 };
    challenges.set(identity, challenge);
    return { challenge: challenge.nonce, expires: challenge.expires };
  });
  api.delete(root, route, (req, reply) => {
    const { actor, identity } = self(req);
    const input = z
      .object({ challenge: z.uuid(), confirmation: z.literal('CLOSE'),deleteIdentity:z.literal(true).optional() })
      .strict()
      .parse(req.body);
    const challenge = challenges.get(identity);
    if (
      !challenge ||
      challenge.actor !== actor.id ||
      challenge.expires <= Date.now() ||
      challenge.nonce !== input.challenge
    )
      throw new InputError('Request a new account closure confirmation', 409);
    challenges.delete(identity);
    store.close(actor.id, identity,input.deleteIdentity===true);
    changed(actor.id);
    try {
      store.drain(erase, actor.id);
    } catch {
      api.log.error('Account closed with pending private data cleanup');
      reply.code(202);
      return { closed: true, cleanupPending: true,erasure:store.erasures.status(actor.id) };
    }
    return { closed: true, cleanupPending: false,erasure:store.erasures.status(actor.id) };
  });
}
