import type {IdentityEraser} from './account-erasure.ts';
import {ExportPagination} from './export-pagination.ts';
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
  collaboration: Pick<import('./collaboration.ts').Collaboration, 'visibility' | 'setVisibility'>;
  authoredReviewExport:(actor:string,projects:string[],after:string,limit:number)=>{next:string|null;[key:string]:unknown};
  authoredMessageExport:(actor:string,scope:string,projects:string[],query:unknown)=>unknown;
  applicationExportIndex:(actor:string,scope:string,projects:string[],query:unknown)=>unknown;
  privateConversationIndex:(actor:string,scope:string,projects:string[],query:unknown)=>unknown;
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
  const pagination=new ExportPagination(companion.db);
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
  api.get(root + '/presence-visibility', route, (req, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    return { mode: services.collaboration.visibility(self(req).actor.id) };
  });
  api.put(root + '/presence-visibility', route, req => {
    const { actor } = self(req);
    const { mode } = z.object({ mode: z.enum(['workspace', 'online', 'hidden']) }).strict().parse(req.body);
    services.collaboration.setVisibility(actor.id, mode);
    return { mode };
  });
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
  const authorizedProjects=(actor:{id:string;name:string})=>Object.keys(members.session(actor).roles).sort();
  api.get(root+'/export/organization-posts',route,req=>{
    const {actor,identity}=self(req),page=pagination.context(personalScope(identity),'organization-authored-posts',req.query);
    const result=members.organizations.exportAuthoredPosts(actor.id,Number(page.after||0),page.limit);return {...result,version:1,next:result.next?page.next(result.next):null};
  });
  api.get(root+'/export/reviews',route,req=>{
    const {actor,identity}=self(req),page=pagination.context(personalScope(identity),'integration-authored-records',req.query);
    const result=services.authoredReviewExport(actor.id,authorizedProjects(actor),page.after,page.limit);return {...result,version:1,next:result.next?page.next(result.next):null};
  });
  api.get(root+'/export/authored-messages',route,req=>{
    const {actor,identity}=self(req);return services.authoredMessageExport(actor.id,personalScope(identity),authorizedProjects(actor),req.query);
  });
  api.get(root+'/export/builder-applications',route,req=>{
    const {actor,identity}=self(req);return services.applicationExportIndex(actor.id,personalScope(identity),authorizedProjects(actor),req.query);
  });
  api.get(root+'/export/conversations',route,req=>{
    const {actor,identity}=self(req);return services.privateConversationIndex(actor.id,personalScope(identity),authorizedProjects(actor),req.query);
  });
  api.get(root+'/export/projects',route,req=>{
    const {actor,identity}=self(req),page=pagination.context(personalScope(identity),'export-projects',req.query);
    const rows=authorizedProjects(actor).filter(project=>project>page.after).slice(0,page.limit+1);
    return {version:1,items:rows.slice(0,page.limit).map(project=>({project,pip:'/api/projects/'+project+'/pip/jobs/export',pipResults:'/api/projects/'+project+'/pip/jobs/results/export',responses:'/api/projects/'+project+'/pip/responses/export',responseHistory:'/api/projects/'+project+'/pip/history/export'})),next:rows.length>page.limit?page.next(rows[page.limit-1]):null,consistency:'live-keyset'};
  });
  api.get(root+'/export/memory-history',route,req=>{
    const {identity}=self(req),scope=personalScope(identity),page=pagination.context(scope,'personal-memory-history',req.query);
    const rows=companion.db.prepare("SELECT seq,memory,action,at FROM memory_history WHERE scope='personal' AND space=? AND seq>? ORDER BY seq LIMIT ?").all(scope,Number(page.after||0),page.limit+1);
    return {version:1,items:rows.slice(0,page.limit),next:rows.length>page.limit?page.next(String(rows[page.limit-1].seq)):null,consistency:'live-keyset',retentionDays:30};
  });
  api.get(root+'/export/manifest',route,req=>{
    self(req);return {version:1,completion:'partial',consistency:'live-keyset',collections:[
      {id:'account-summary',endpoint:root+'/export',availability:'available',completion:'partial',note:'Summary arrays retain their documented bounds and truncation flags'},
      {id:'authorized-projects',endpoint:root+'/export/projects',availability:'available',completion:'complete',pagination:'signed-cursor'},
      {id:'private-conversations',endpoint:root+'/export/conversations',availability:'available',completion:'complete',pagination:'signed-cursor',transcripts:'Follow each item export link; current project access required'},
      {id:'provider-usage',endpoint:'/api/builder/usage/export',availability:'available',completion:'complete',retentionDays:30,pagination:'after-uuid'},
      {id:'pip-tasks-and-preferences',discovery:root+'/export/projects',availability:'available',completion:'complete',note:'Metadata/history/preferences plus separate opt-in source results with secret-field omission disclosure'},
      {id:'personal-memory',endpoint:'/api/pip/memories',availability:'available',completion:'complete',maximumRecords:100},
      {id:'personal-pip-responses',discovery:root+'/export/projects',availability:'available',completion:'complete',pagination:'signed-cursor',note:'Current-scope retained dispositions and personal acknowledgment/dismissal history'},
      {id:'personal-memory-audit',endpoint:root+'/export/memory-history',availability:'available',completion:'complete',pagination:'signed-cursor',retentionDays:30},
      {id:'builder-application-evidence',endpoint:root+'/export/builder-applications',availability:'available',completion:'partial',pagination:'signed-cursor',note:'Retained request/proposal markers, durable receipt and paginated attempt journal links; older unrecorded attempts unavailable; no Git recovery during export'},
      {id:'shared-authored-records',endpoint:root+'/export/authored-messages',availability:'available',completion:'partial',pagination:'signed-cursor',note:'Own current-authorized project/direct user messages; organization posts and review records are separate collections'},
      {id:'organization-authored-posts',endpoint:root+'/export/organization-posts',availability:'available',completion:'complete',pagination:'signed-cursor',retentionDays:90},
      {id:'integration-authored-records',endpoint:root+'/export/reviews',availability:'available',completion:'complete',pagination:'signed-cursor',note:'Current retained own notes/decisions only; no replaced/deleted history reconstruction'},
      {id:'browser-drafts',availability:'client_only',completion:'external',note:'Not stored on the API host'}
    ],excluded:['credentials','BYOK keys','authorization grants','signing keys','other accounts private records']};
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
      manifest:root+'/export/manifest',
      ...store.export(actor),
      ...companion.notifications.export(scope),
      presenceVisibility: services.collaboration.visibility(actor.id),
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
