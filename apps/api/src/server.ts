import {supabaseEraser,type IdentityEraser} from './account-erasure.ts';
import {readFile} from 'node:fs/promises';
import { builtinIntegrationCapabilities } from './integration-capabilities.ts';
import { agentToolRoutes } from './agent-tools.ts';
import { evaluateTestIntents, testIntentSchema, requirementKey } from './test-intents.ts';
import type { TestIntent, TestIntentEvidence, TestIntentResult } from '../../../packages/shared/src/intent-policy.ts';
import { testReportSchema } from './check-artifact.ts';
import {evidenceFingerprint} from './publication-receipts.ts';
import {featureMapRoutes} from './feature-map-routes.ts';
import Fastify from 'fastify';
import type { FastifyRequest } from 'fastify';
import rateLimit from '@fastify/rate-limit';
import serveStatic from '@fastify/static';
import { createHash } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import type { ActivityAction, ImpactNotice, Integration, IntegrationPassport, OperationsStatus, StateComparison, WorkspaceAccess } from '../../../packages/shared/src/index.ts';
import {SavedPreviews} from './saved-previews.ts';
import {previewPaths,previewTarget} from './preview-target.ts';
import { livePreviewRoutes } from './live-preview.ts';
import { reactPreviewRoutes, type PreviewBroker } from './react-preview.ts';
import { KeyVault } from './builder-provider.ts';
import { accountRoutes } from './account-routes.ts';
import { personalScope } from './account-store.ts';
import { builderRoutes } from './builder.ts';
import { billingConfig, registerStripeBilling, StripeBilling, stripeWebhookRoute, type StripeBillingConfig } from './billing.ts';
import { readinessOptions, WorkspaceReadiness, type ReadinessOptions } from './readiness.ts';
import { readVercelBindings, registerVercel, VercelDeployments, type VercelBinding } from './vercel.ts';
import type { RequiredPeerPolicy } from '../../../packages/shared/src/review-policy.ts';
import { organizationRoutes } from './org-routes.ts';
import { Workspace } from './workspace.ts';
import { GitHubConnections, githubDeviceRoutes, readConnectConfig, type GitHubConnectConfig } from './github-connect.ts';
import { configuredGitHub, organizationInstallations, type GitHubApp } from './github.ts';
import { githubWebhookRoute, registerGitHubWebhooks } from './github-webhooks.ts';
import { adminActor, rolePower, WorkspaceMembers } from './access.ts';
import { matchesCredential, workspaceAuthentication, type Principal } from './authentication.ts';
import { readSupabaseConfig, SupabaseAuth } from './supabase-auth.ts';
import { CandidateChecks, checkTarget, stateCheckTarget } from './checks.ts';
import { AnalysisQueue } from './jobs.ts';
import { acquireWorkspaceWriter, parseWriterEpoch } from './writer-fence.ts';
import { workspaceGateway } from './workspace-gateway.ts';
import { eventLineageHeader, eventLineagePattern, WorkspaceEvents } from './events.ts';
import { InputError, sourcePath } from './git.ts';
import { Collaboration } from './collaboration.ts';
import type { FeatureRadar } from '../../../packages/shared/src/feature-map.ts';
import type { PipSnapshot } from '../../../packages/shared/src/pip.ts';
import { evaluatePip } from './pip-rules.ts';
import { CompanionStore } from './companion-store.ts';
import { companionRoutes } from './companion.ts';
import { PipStore } from './pip-store.ts';
import { ProjectTimeline } from './project-activity.ts';
import { MAX_ARCHIVE, readZip } from './archive.ts';

const id = z.uuid();
const name = z.string().trim().min(1).max(80);
const revision = z.string().regex(/^[0-9a-f]{40}$/);
const path = z.string().min(1).max(240);
const content = z.string().max(256 * 1024);
const draft = z.object({ path, content, revision });
const projectParams = z.object({ project: id });
const stateParams = projectParams.extend({ state: id });
const fileParams = projectParams.extend({ state: z.union([id, z.literal('stable')]) });
const sharedRoute = '/api/projects/:project/states/:state/collaboration/document';
const acceptInvitationRoute = '/api/access/invitations/accept';
const invitationRoute = '/api/projects/:project/invitations';
const presenceRoute = '/api/projects/:project/collaboration/presence';
const base64 = /^[A-Za-z0-9+/]+={0,2}$/;
const cursor = z.object({ anchor: z.string().max(128).regex(base64), head: z.string().max(128).regex(base64) });
const pipRoute = '/api/projects/:project/pip';
const pipResponseRoute = pipRoute + '/findings/:finding';
const stateRoute = '/api/projects/:project/states/:state';
const integrationsRoute = '/api/projects/:project/integrations';
const activityRoutes = new Map<string, ActivityAction>([
  ['POST /api/projects/:project/states', 'state_created'],
  ['PUT ' + stateRoute + '/file', 'file_saved'],
  ['POST ' + stateRoute + '/file-operation', 'file_changed'],
  ['POST /api/projects/:project/spaces/:room/proposals/:message/apply', 'file_changed'],
  ['POST ' + sharedRoute + '/publish', 'file_saved'],
  ['POST ' + stateRoute + '/analysis-jobs', 'analysis_queued'],
  ['POST ' + stateRoute + '/checks', 'checks_queued'],
  ['POST ' + integrationsRoute, 'candidate_built'],
  ['POST /api/projects/:project/forecasts','candidate_built'],
  ['POST ' + integrationsRoute + '/:report/resolve', 'candidate_built'],
  ['POST ' + integrationsRoute + '/:report/checks', 'checks_queued'],
  ['POST ' + integrationsRoute + '/:report/approve', 'candidate_approved'],
  ['POST ' + integrationsRoute + '/:report/notes', 'resolution_discussed'],
]);
const stateVector = z.string().max(4096).regex(base64).optional();
const documentVersion = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const reportParams = projectParams.extend({ report: id });
const fileOperation = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('delete'), path, revision, preview: z.boolean() }),
  z.object({ operation: z.literal('rename'), path, to: path, revision, preview: z.boolean() }),
]);
const conflictEdits = z.array(z.union([
  z.object({ path, content }).strict(),
  z.object({ path, use: z.enum(['candidate', 'incoming', 'delete']) }).strict(),
])).min(1).max(12);
const checkProfile = z.string().regex(/^(?:[a-z0-9][a-z0-9._:/-]*@)?sha256:[0-9a-f]{64}$/).max(255);
const checkOutcome = z.enum(['passed', 'dependency_install', 'typecheck', 'build', 'test', 'unsupported_source', 'timeout', 'runner_error']);
const runnerRoute = { config: { runner: true } };
const projectRole = z.enum(['reader', 'contributor', 'maintainer']);
const stateDetails = z.object({ name, owner: name });
const loopbackHosts = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const productionCsp = [
  "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'",
  "worker-src 'self' blob:", "img-src 'self' data:", "font-src 'self' data:",
  "connect-src 'self'", "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'",
].join('; ');

declare module 'fastify' {
  interface FastifyRequest { access: WorkspaceAccess | null; principal: Principal | null }
}

function requireAdmin(access: WorkspaceAccess | null, configured: boolean) {
  if (!access?.admin) throw new InputError('Workspace administrator access required', 403);
  if (!configured) throw new InputError('Configure workspace authentication before adding members', 409);
}

export async function createApi(options: { root: string; token?: string; webRoot?: string; requestsPerMinute?: number;
  candidateCapacity?: ConstructorParameters<typeof Workspace>[4];
  previewBroker?: PreviewBroker;
  liveBroker?: PreviewBroker;
  liveStartsPerDay?: number;
  builderKey?:string;
  providerTransport?:typeof fetch;
  supabase?: SupabaseAuth;
  publicAuthKey?:string;
  authProviders?:('github'|'google')[];
  installations?:ReadonlyMap<string,GitHubApp>;
  githubConnect?:GitHubConnectConfig;
  github?: GitHubApp;
  fetchSource?: ConstructorParameters<typeof Workspace>[2];
  pushSource?: ConstructorParameters<typeof Workspace>[3];
  githubPublish?: boolean;
  requirePeerReview?: boolean;
  identityErasure?:IdentityEraser;
  requiredTestIntents?: readonly TestIntent[];
  billing?: StripeBillingConfig;
  billingTransport?: typeof fetch;
  readiness?: ReadinessOptions;
  vercel?: readonly VercelBinding[];
  vercelTransport?: typeof fetch;
  githubWebhookSecret?: string;
  writerEpoch?: number;
  writerCredential?: string;
  runner?: { token: string; profile: string; required?: boolean; artifactRetentionDays?: number };
}) {
  const workspaceTestIntents=testIntentSchema.array().max(16).parse(options.requiredTestIntents??[]);
  if(new Set(workspaceTestIntents.map(requirementKey)).size!==workspaceTestIntents.length)throw new Error('Duplicate workspace Intent Contracts');
  if (options.runner && (options.runner.token.length < 24 || options.runner.token === options.token)) {
    throw new Error('Use a distinct candidate runner token of at least 24 characters');
  }
  if (options.supabase && options.token !== undefined) throw new Error('Local administrator tokens cannot be used with Supabase authentication');
  if(options.publicAuthKey && (!options.supabase || !/^sb_publishable_[a-zA-Z0-9_-]{12,200}$/.test(options.publicAuthKey)))throw new Error('Hosted sign-in requires the configured Supabase issuer and a publishable key');
  const hostedAccount=options.supabase && options.publicAuthKey?{issuer:options.supabase.issuer,key:options.publicAuthKey,providers:options.authProviders??[]}:null;
  const csp=hostedAccount?productionCsp.replace("connect-src 'self'","connect-src 'self' "+new URL(hostedAccount.issuer).origin):productionCsp;
  const membershipEnabled = Boolean(options.token || options.supabase);
  if (options.billing && !membershipEnabled) throw new Error('Stripe billing requires workspace authentication');
  if (options.vercel?.length && !membershipEnabled) throw new Error('Vercel deployments require workspace authentication');
  const vercel = new VercelDeployments(options.vercel ?? [], options.vercelTransport);
  if (options.requirePeerReview && !membershipEnabled) throw new Error('Named project members are required when peer review is enforced');
  if(options.previewBroker && (!membershipEnabled || options.previewBroker.token.length<32 || !Number.isInteger(options.previewBroker.port) ||
    options.previewBroker.port<1 || options.previewBroker.port>65535 || [options.token,options.runner?.token].includes(options.previewBroker.token))) throw new Error('Configure authentication and a separate loopback preview credential');

  if(options.liveBroker && (!membershipEnabled || options.liveBroker.token.length<32 || !Number.isInteger(options.liveBroker.port) ||
    options.liveBroker.port<1 || options.liveBroker.port>65535 || [options.token,options.runner?.token,options.previewBroker?.token].includes(options.liveBroker.token)))
    throw new Error('Configure authentication and a distinct live browser credential');
  const vault = options.builderKey ? new KeyVault(options.builderKey) : undefined;
  const installations=[...(options.installations?.values()??[]),...(options.github?[options.github]:[])];
  if(new Set(installations.map(app=>app.installationId)).size!==installations.length) throw new Error('Each GitHub installation requires an exclusive ownership binding');
  if ((installations.length || options.githubConnect) && !membershipEnabled) throw new Error('GitHub integration requires workspace authentication');
  if (options.githubWebhookSecret && (!options.github || options.githubWebhookSecret.length < 24 ||
      options.githubWebhookSecret === options.token || options.githubWebhookSecret === options.runner?.token)) {
    throw new Error('GitHub webhooks require the configured App and a distinct webhook secret of at least 24 characters');
  }
  const webhookKeys=new Map<number,string>();
  for(const app of installations) {
    const key=app===options.github ? options.githubWebhookSecret : app.webhookSecret;
    if(key===undefined) continue;
    if(key.length<24 || [options.token,options.runner?.token,options.previewBroker?.token,options.liveBroker?.token,options.builderKey].includes(key)) throw new Error('Configure a distinct secret for GitHub webhooks');
    webhookKeys.set(app.installationId,key);
  }
  const connectWebhook=options.githubConnect?.webhookSecret;
  if(connectWebhook!==undefined&&(connectWebhook.length<24||[options.token,options.runner?.token,options.previewBroker?.token,options.liveBroker?.token,options.builderKey].includes(connectWebhook)))throw new Error('Configure a distinct secret for self-service GitHub webhooks');
  const webhookEnabled=!!(webhookKeys.size||connectWebhook);
  const liveStartsPerDay = z.number().int().min(1).max(100_000).optional().parse(options.liveStartsPerDay);
  const requestBudget = z.number().int().min(1).max(10_000).parse(options.requestsPerMinute ?? 600);
  const profile = options.runner && checkProfile.parse(options.runner.profile);
  const readyConfig = readinessOptions.parse(options.readiness);
  if (readyConfig.runnerMaxAgeMs !== undefined && !profile) throw new Error('Runner readiness requires a configured check runner');
  await mkdir(options.root, { recursive: true, mode: 0o700 });
  const { unlock, epoch: writerEpoch } = acquireWorkspaceWriter(options.root, options.writerEpoch, options.writerCredential);
  await using services = new AsyncDisposableStack();
  services.defer(unlock);
  const own = <T extends { close(): void | Promise<void> }>(service: T) => {
    services.defer(() => service.close());
    return service;
  };
  const billing = options.billing ? own(new StripeBilling(join(options.root, 'billing.sqlite'), options.billing, options.billingTransport)) : undefined;
  const members = own(new WorkspaceMembers(join(options.root, 'access.sqlite')));
  if (!membershipEnabled && members.hasMembers()) {
    throw new Error('This workspace has named members. Set DUALSTATE_TOKEN to protect access.');
  }
  const auth = workspaceAuthentication(members, options.token, options.supabase);
  const connections = own(new GitHubConnections(join(options.root, 'installations.sqlite'), options.installations ?? new Map(),
    options.github?.installationId, options.githubConnect));
  const workspace = own(new Workspace(options.root, undefined, options.fetchSource, options.pushSource, options.candidateCapacity));
  members.organizations.reconcileProjects(workspace.projectIds());
  const savedPreviews = own(new SavedPreviews(join(options.root, 'saved-previews.sqlite')));
  const companion = new CompanionStore(join(options.root, 'companion.sqlite'));
  services.defer(() => companion.db.close());
  if (companion.db.prepare('PRAGMA user_version').get()?.user_version === 0) {
    for (const project of workspace.projectIds()) companion.dirty(project);
    companion.db.exec('PRAGMA user_version=1');
  }
  const jobs = own(new AnalysisQueue(join(options.root, 'analysis.sqlite'), async (job, signal) => {
    const result = await workspace.runAnalysis(job.project, job.base, job.revision, signal);
    companion.dirty(job.project);
    return result;
  }));
  const checks = own(new CandidateChecks(join(options.root, 'checks.sqlite'),
    { profile, required: options.runner?.required, artifactRetentionDays: options.runner?.artifactRetentionDays }));
  const readiness = new WorkspaceReadiness(options.root, readyConfig, () => { workspace.counts(); }, () => checks.lastSeen());
  services.defer(() => readiness.stop());
  const collaboration = own(new Collaboration(join(options.root, 'collaboration.sqlite'), Date.now,
    (project, actor) => actor === adminActor.id || members.organizations.hasProjectSeat(project, actor)));
  const pip = own(new PipStore(join(options.root, 'pip.sqlite')));
  const timeline = own(new ProjectTimeline(join(options.root, 'timeline.sqlite')));
  const pendingAnalysis = new Map<string, ReturnType<typeof setTimeout>>();
  const archiveResponses = new Set<string>();
  const events = own(new WorkspaceEvents(join(options.root, 'events.sqlite')));
  const api = Fastify({ logger: false, bodyLimit: 2 * 1024 * 1024, requestTimeout: 30_000 });
  const lifecycle: { running?: AsyncDisposableStack } = {};
  await using incompleteApp = new AsyncDisposableStack();
  incompleteApp.defer(async () => {
    if (!lifecycle.running) await api.close().catch(() => { console.error('Incomplete workspace shutdown was interrupted'); });
  });
  await api.register(rateLimit, { max: requestBudget, timeWindow: '1 minute', cache: 10_000,
    errorResponseBuilder: () => new InputError('Request limit reached. Try again shortly.', 429),
  });
  const since = new Date().toISOString();
  const responses = { success: 0, clientError: 0, serverError: 0 };
  api.decorateRequest('access', null);
  api.decorateRequest('principal', null);
  api.addContentTypeParser('application/zip', { parseAs: 'buffer', bodyLimit: MAX_ARCHIVE }, (_request, body, done) => done(null, body));
  api.addHook('preClose', async () => {
    readiness.stop();
    events.stop();
    for (const timer of pendingAnalysis.values()) clearTimeout(timer);
    pendingAnalysis.clear();
  });
  api.addHook('onClose', async () => { await lifecycle.running?.disposeAsync(); });
  api.addHook('onRequest', async (request, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff').header('Referrer-Policy', 'no-referrer')
      .header('X-Frame-Options', 'DENY');
    if (options.webRoot) reply.header('Content-Security-Policy', csp);
    if (!request.routeOptions.url?.startsWith('/api/') && !request.url.startsWith('/api/')) return;
    reply.header('Cache-Control', 'no-store');
    if (request.routeOptions.url === '/api/health' || request.routeOptions.url === '/api/ready' || request.routeOptions.url === '/api/auth/config') return;
    if (!membershipEnabled && !loopbackHosts.has(request.hostname)) {
      throw new InputError('Unauthenticated workspace access is restricted to loopback hostnames', 403);
    }
    if (request.headers['sec-fetch-site'] === 'cross-site') throw new InputError('Cross-site API requests are disabled', 403);
    if (request.routeOptions.url === githubWebhookRoute && webhookEnabled) return;
    if (request.routeOptions.url === stripeWebhookRoute && billing) return;
    if ((request.routeOptions.config as { runner?: boolean }).runner) {
      const expected = options.runner?.token;
      if (!expected || !matchesCredential(request.headers.authorization, expected)) {
        throw new InputError('Candidate runner authentication required', 401);
      }
      return;
    }
    if (options.runner && matchesCredential(request.headers.authorization, options.runner.token)) {
      throw new InputError('Runner credentials are restricted to check routes', 403);
    }
    const route = request.routeOptions.url;
    const acceptingInvite = request.method === 'POST' && route === acceptInvitationRoute;
    if (acceptingInvite && !membershipEnabled) throw new InputError('Workspace membership requires configured authentication', 409);
    if (acceptingInvite && !options.supabase && !request.headers.authorization) return;
    request.principal = await auth.authenticate(request.headers.authorization);
    const access = auth.access(request.principal);
    if (!access) throw new InputError('Workspace session expired', 401);
    request.access = access;
    const config=request.routeOptions.config as {organization?:boolean;personalAccount?:boolean;builderAccount?:boolean;companionAccount?:boolean;readerPreference?:boolean};
    if(config.personalAccount || config.organization || config.builderAccount || config.companionAccount) return;
    const scoped = (request.params as {project?:string})?.project;
    if (scoped && (route === invitationRoute || route?.startsWith(invitationRoute + '/') || route?.includes('/:project/members')) && members.organizations.ownsProject(scoped)) {
      throw new InputError('Manage project access from the owning organization',409);
    }
    if (acceptingInvite || access.admin) return;
    if (request.method === 'GET' && (route === '/api/access/session' || route === '/api/projects' || route === '/api/events')) return;
    const project = (request.params as { project?: string } | undefined)?.project;
    const role = project && Object.hasOwn(access.roles, project) ? access.roles[project] : undefined;
    if (!role) throw new InputError(project ? 'Project not found' : 'Workspace administrator access required', project ? 404 : 403);
    const minimum = request.method === 'GET' || request.method === 'HEAD' || route === presenceRoute || route === pipResponseRoute || config.readerPreference ? 'reader'
      : (route === integrationsRoute + '/:report/approve' || route === integrationsRoute + '/:report/review' || route === integrationsRoute + '/:report/intents' || route === integrationsRoute + '/:report/test-intents') ? 'maintainer' : 'contributor';
    if (rolePower[role] < rolePower[minimum]) throw new InputError('Your project role cannot perform this action', 403);
  });
  function scheduleAnalysis(project: string, state: string) {
    const key = project + ':' + state;
    const queued = pendingAnalysis.get(key);
    if (!queued && pendingAnalysis.size >= 64) return;
    clearTimeout(queued);
    pendingAnalysis.set(key, setTimeout(() => {
      pendingAnalysis.delete(key);
      void workspace.analysisTarget(project, state).then(target =>
        jobs.enqueue(project, state, target.base, target.revision)).catch(() => undefined);
    }, 750));
  }
  api.addHook('preSerialization', async (request, reply, payload: unknown) => {
    const action = activityRoutes.get(request.method + ' ' + request.routeOptions.url);
    const params = request.params as { project?: string; state?: string; report?: string } | undefined;
    if (!action || !params?.project || !request.access || reply.statusCode >= 300 || !payload || typeof payload !== 'object') return payload;
    const result = payload as { id?: string; state?: string; report?:string; reused?:boolean; replayed?:boolean; revision?: string; head?: string; candidate?: string; status?: string };
    const input = request.body as { path?: string; preview?: boolean; revision?: string } | undefined;
    if (result.reused || result.replayed || input?.preview || (action === 'file_saved' && input?.revision === result.revision) ||
        (action === 'analysis_queued' && result.status !== 'queued')) return payload;
    const state = params.state ?? result.state ?? (action === 'state_created' ? result.id : undefined);
    const report = params.report ?? (action === 'candidate_built' ? result.id??result.report : undefined);
    const revision = result.revision ?? result.head ?? result.candidate;
    if (state && (action === 'file_saved' || action === 'file_changed')) scheduleAnalysis(params.project, state);
    try {
      companion.dirty(params.project);
      timeline.add({ project: params.project, actor: request.access.actor.name, action, state, report,
        path: input?.path, revision: revision ?? undefined });
    } catch (issue) { console.error('DualState activity record failed', issue instanceof Error ? issue.name : 'UnknownError'); }
    return payload;
  });
  api.addHook('onResponse', async (request, reply) => {
    if (reply.statusCode >= 500) responses.serverError++;
    else if (reply.statusCode >= 400) responses.clientError++;
    else responses.success++;
    if (!['GET', 'HEAD'].includes(request.method) && request.url.startsWith('/api/') && reply.statusCode < 300 &&
        !(request.routeOptions.config as {personalAccount?:boolean}).personalAccount && !(request.routeOptions.config as {companionAccount?:boolean;readerPreference?:boolean}).companionAccount && !(request.routeOptions.config as {readerPreference?:boolean}).readerPreference &&
        request.routeOptions.url !== githubWebhookRoute && request.routeOptions.url !== stripeWebhookRoute &&
        request.routeOptions.url !== pipResponseRoute && !request.url.startsWith('/api/runner/') &&
        !request.url.includes('/live-sessions/') && !request.url.endsWith('/impact') && !request.url.includes('/analysis-jobs') &&
        (!request.url.includes('/collaboration/') || request.routeOptions.url === sharedRoute + '/publish')) {
      const params = request.params as { project?: string; member?: string } | undefined;
      if(params?.project && /\/(?:pip\/(?:tasks|milestones)|integrations|states)(?:\/[^/]+\/(?:review|intents|test-intents))?$/.test(request.routeOptions.url??'')) companion.dirty(params.project);
      events.publish({ project: params?.project, membership: params?.member });
    }
  });
  api.setErrorHandler((error: unknown, _request, reply) => {
    if (error instanceof z.ZodError) return reply.code(400).send({ message: 'Invalid input', issues: error.issues });
    if (error instanceof InputError) return reply.code(error.statusCode).send({ message: error.message });
    const status = (error as { statusCode?: number }).statusCode;
    if (status && status >= 400 && status < 500) return reply.code(status).send({ message: 'Request could not be processed' });
    console.error('DualState request failed', error instanceof Error ? error.name : 'UnknownError');
    return reply.code(500).send({ message: 'Workspace operation failed' });
  });
  api.get('/api/auth/config',()=>({hosted:hostedAccount}));
  api.get('/api/health', { config: { rateLimit: false } }, async () => ({ status: 'ok' }));
  api.get('/api/ready', { config: { rateLimit: false } }, async (_request, reply) => {
    const { status } = await readiness.status();
    if (status !== 'ready') reply.code(503).header('Retry-After', '5');
    return { status };
  });
  api.get('/api/events', (request, reply) => {
    const principal = request.principal!;
    function canSubscribe(current: WorkspaceAccess | undefined) {
      return Boolean(current && (current.admin || Object.keys(current.roles).length));
    }
    if (!canSubscribe(request.access ?? undefined)) throw new InputError('Project membership is required for live updates', 403);
    const raw = request.headers['last-event-id'];
    if (raw !== undefined && (typeof raw !== 'string' || !/^\d{1,16}$/.test(raw) || !Number.isSafeInteger(Number(raw))))
      throw new InputError('Invalid event replay cursor', 400);
    const cursor = raw === undefined ? undefined : Number(raw);
    const lineage = request.headers[eventLineageHeader];
    if (lineage !== undefined && (typeof lineage !== 'string' || !eventLineagePattern.test(lineage)))
      throw new InputError('Invalid event replay lineage', 400);
    let current: WorkspaceAccess | undefined;
    const stream = events.connect(change => {
      if (!current) return false;
      if (current.admin) return true;
      return Boolean(change.membership === current.actor.id ||
        (change.project && Object.hasOwn(current.roles, change.project)));
    }, () => {
      current = auth.access(principal) ?? undefined;
      return canSubscribe(current);
    }, cursor, lineage);
    let expiration: ReturnType<typeof setTimeout> | undefined;
    if (principal.kind === 'supabase') {
      expiration = setTimeout(() => stream.end(), Math.min(2_147_483_647, principal.identity.expiresAt - Date.now())).unref();
    }
    stream.once('close', () => clearTimeout(expiration));
    reply.raw.once('close', () => stream.destroy());
    return reply.type('text/event-stream; charset=utf-8').header('X-Accel-Buffering', 'no')
      .header('Cache-Control', 'no-store').header(eventLineageHeader, events.lineage).send(stream);
  });
  api.get('/api/operations', async (request, reply): Promise<OperationsStatus> => {
    if (!request.access?.admin) throw new InputError('Workspace administrator access required', 403);
    reply.header('Cache-Control', 'no-store');
    const { status, reasons, freeBytes } = await readiness.status();
    return { since, responses: { ...responses }, ...workspace.counts(),
      freeBytes, ...(writerEpoch !== undefined && { writerEpoch }), workspaceEvents: events.stats(), analysisJobs: jobs.counts(), candidateChecks: checks.counts(),
      checkProfileConfigured: Boolean(profile), runnerLastSeen: checks.lastSeen(), readiness: { status, reasons },
      writer: { mode: writerEpoch === undefined ? 'local' : 'fenced', credentialBound: Boolean(options.writerCredential) },
      runnerQueue: { ...checks.health(), activeArchiveRequests: archiveResponses.size, archiveLimit: 2 },
      liveSandbox: liveDiagnostics() };
  });
  api.get('/api/operations/readiness', request => {
    if (!request.access?.admin) throw new InputError('Workspace administrator access required', 403);
    return readiness.status();
  });
  function liveBudget(project: string) {
    const organization = members.organizations.projectOrganization(project);
    if (organization && billing) return { organization, limit: Math.min(liveStartsPerDay ?? Infinity, billing.allowance(organization)) };
    if (liveStartsPerDay !== undefined) return { organization, limit: liveStartsPerDay };
  }
  const liveDiagnostics = livePreviewRoutes(api, workspace, options.liveBroker, requireCurrentRole, liveBudget);
  reactPreviewRoutes(api,workspace,options.previewBroker,savedPreviews,requireCurrentRole);
  if (billing) members.organizations.configureSeatLimit(org => billing.seats(org));
  const agentTools = agentToolRoutes(api, workspace, requireCurrentRole);
  const builder = builderRoutes(api,join(options.root,'builder.sqlite'),workspace,requireCurrentRole,{
    budget: project => {
      const organization = members.organizations.projectOrganization(project);
      const limit = organization ? billing?.builderBudget(organization) : undefined;
      if (organization && limit !== undefined) return { organization, limit };
    },
    people: project => members.projectPeople(project),
    impact: (project,state,revision) => jobs.latest(project,state,revision)?.report ?? null,
  },requireActiveSession,vault,options.providerTransport,agentTools);
  githubDeviceRoutes(api,connections,members.organizations,requireActiveSession);
  organizationRoutes(api,members,workspace,(actor,project) => {
    if (actor) collaboration.removePresence(actor,project);
    events.publish({membership:actor,project});
  }, requireActiveSession, connections, options.requirePeerReview === true, org => {
    for (const project of members.organizations.projectIds(org)) {
      companion.dirty(project);
      events.publish({ project });
    }
  });
  await registerStripeBilling(api, billing, members.organizations, requireActiveSession,
    org => workspace.previewStartBudget.used('', org),
    org => { for (const project of members.organizations.projectIds(org)) events.publish({ project }); }, liveStartsPerDay, builder.organizationUsed);
  registerVercel(api, workspace, vercel, (req, project) => requireCurrentRole(req, project, 'reader'));
  api.get('/api/access/session', request => request.access);
  api.get('/api/projects', request => workspace.list(request.access?.admin ? undefined : new Set(Object.keys(request.access?.roles ?? {}))));
  api.get('/api/projects/:project/members', request => {
    requireAdmin(request.access, membershipEnabled);
    const { project } = projectParams.parse(request.params);
    workspace.requireProjectAccess(project);
    return members.list(project);
  });
  api.post('/api/projects/:project/members', request => {
    requireAdmin(request.access, membershipEnabled);
    const { project } = projectParams.parse(request.params);
    workspace.requireProjectAccess(project);
    const { name: label, role, subject } = z.object({ name, role: projectRole, subject: id.optional() }).parse(request.body);
    if (options.supabase && !subject) throw new InputError('A Supabase user UUID is required', 400);
    if (subject && !options.supabase) throw new InputError('Supabase authentication is not configured', 409);
    return members.create(project, label, role, subject && options.supabase
      ? { issuer: options.supabase.issuer, subject: subject.toLowerCase() } : undefined);
  });
  api.patch('/api/projects/:project/members/:member', request => {
    requireAdmin(request.access, membershipEnabled);
    const { project, member } = projectParams.extend({ member: id }).parse(request.params);
    workspace.requireProjectAccess(project);
    const role = z.object({ role: projectRole.nullable() }).parse(request.body).role;
    const updated = members.setRole(project, member, role);
    if (!role) collaboration.removePresence(member, project);
    return updated;
  });
  api.get(invitationRoute, request => {
    requireAdmin(request.access, membershipEnabled);
    const { project } = projectParams.parse(request.params);
    workspace.requireProjectAccess(project);
    return members.invites(project);
  });
  api.post(invitationRoute, request => {
    requireAdmin(request.access, membershipEnabled);
    const { project } = projectParams.parse(request.params);
    workspace.requireProjectAccess(project);
    const input = z.object({ name, role: projectRole }).parse(request.body);
    return members.invite(project, input.name, input.role);
  });
  api.delete(invitationRoute + '/:invite', request => {
    requireAdmin(request.access, membershipEnabled);
    const { project, invite } = projectParams.extend({ invite: id }).parse(request.params);
    workspace.requireProjectAccess(project);
    return members.revokeInvite(project, invite);
  });
  api.post(acceptInvitationRoute, { config: { rateLimit: { max: 12, timeWindow: '1 minute' } } }, request => {
    const { code } = z.object({ code: z.string().regex(/^dsi_[A-Za-z0-9_-]{43}$/) }).parse(request.body);
    const principal = request.principal;
    const result = members.acceptInvite(code, principal?.kind === 'supabase' ? { external: principal.identity } :
      { existing: members.authenticate(request.headers.authorization) });
    events.publish({ project: result.project });
    return result;
  });
  const identityRoute = '/api/access/members/:member/identity';
  api.put(identityRoute, request => {
    requireAdmin(request.access, membershipEnabled);
    if (!options.supabase) throw new InputError('Supabase authentication is not configured', 409);
    const { member } = z.object({ member: id }).parse(request.params);
    const { subject } = z.object({ subject: id }).parse(request.body);
    return members.linkExternal(member, { issuer: options.supabase.issuer, subject: subject.toLowerCase() });
  });
  api.delete(identityRoute, request => {
    requireAdmin(request.access, membershipEnabled);
    if (!options.supabase) throw new InputError('Supabase authentication is not configured', 409);
    const { member } = z.object({ member: id }).parse(request.params);
    const result = members.unlinkExternal(member, options.supabase.issuer);
    collaboration.removePresence(member);
    return result;
  });
  api.post('/api/access/members/:member/rotate', request => {
    requireAdmin(request.access, membershipEnabled);
    if (options.supabase) throw new InputError('Supabase manages session credentials', 409);
    return members.rotate(z.object({ member: id }).parse(request.params).member);
  });
  api.post('/api/projects', request => {
    const body = z.object({ name, files: z.array(z.object({ path, content })).max(2_000).default([]) }).parse(request.body);
    return workspace.create(body.name, body.files);
  });
  function github(access: WorkspaceAccess | null) {
    requireAdmin(access, membershipEnabled);
    if (!options.github) throw new InputError('The workspace operator has not configured a GitHub App installation', 503);
    return options.github;
  }
  const pages = z.object({ page: z.coerce.number().int().min(1).max(100).default(1) });
  const repository = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
  const githubRoute = '/api/projects/:project/github';
  api.get('/api/github/status', request => {
    if (!request.access?.admin) throw new InputError('Workspace administrator access required', 403);
    return { configured: Boolean(options.github), publish: Boolean(options.github && options.githubPublish) };
  });
  api.get('/api/github/repositories', request =>
    github(request.access).repositories(pages.parse(request.query).page));
  api.get('/api/github/repositories/:repository/branches', request => {
    const { repository: repo } = z.object({ repository: z.coerce.number().pipe(repository) }).parse(request.params);
    return github(request.access).branches(repo, pages.parse(request.query).page);
  });
  api.post('/api/import/github', async request => {
    const app = github(request.access);
    const body = z.object({ name, repository, branch: z.string().max(120) }).parse(request.body);
    const source = await app.source(body.repository);
    return workspace.importGit(body.name, source.url, body.branch,
      { installation: app.installationId, repository: source.id, credential: source.credential });
  });
  function githubProject(request: FastifyRequest, allowBlocked = false) {
    const { project } = projectParams.parse(request.params);
    const org=members.organizations.projectOrganization(project);
    let app:GitHubApp|undefined;
    if(org){
      members.organizations.owner(org,request.access!.actor.id);
      requireCurrentRole(request,project,'maintainer');
      app=connections.get(org,allowBlocked);
      if(!app) throw new InputError('Organization installation unavailable',409);
    } else app=github(request.access);
    const link = workspace.githubLink(project);
    if (!link || link.installation !== app.installationId) throw new InputError('This project has no active GitHub connection for this installation', 409);
    if (!allowBlocked) workspace.requireGitHubAccess(link);
    return { app, project, link };
  }
  api.get(githubRoute + '/capabilities', request => {
    const { project } = projectParams.parse(request.params);
    const org = members.organizations.projectOrganization(project);
    const actor=auth.access(request.principal!);if(!actor)throw new InputError('Workspace session expired',401);
    const permitted = org ? members.organizations.isOwner(org, actor.actor.id) && (actor.admin || actor.roles[project] === 'maintainer') : actor.admin;
    const app = org ? connections.get(org,true) : options.github;
    const link = workspace.githubLink(project);
    const canManage = Boolean(permitted && app && link?.installation === app.installationId);
    const blocked = canManage && !!link && (workspace.githubAccessBlocked(link)||!!(org&&connections.status(org).accessBlocked));
    return { canManage, publish: canManage && !blocked && !!options.githubPublish, ...(blocked && { accessBlocked: true }) };
  });
  const capabilityRegistry=builtinIntegrationCapabilities();
  api.get('/api/projects/:project/integration-capabilities',request=>{
    const {project}=projectParams.parse(request.params);requireCurrentRole(request,project,'reader');workspace.requireProjectAccess(project);
    const org=members.organizations.projectOrganization(project),actor=auth.access(request.principal!);if(!actor)throw new InputError('Workspace session expired',401);
    const app=org?connections.get(org):options.github,link=workspace.githubLink(project);
    const permitted=org?members.organizations.isOwner(org,actor.actor.id)&&(actor.admin||actor.roles[project]==='maintainer'):actor.admin;
    const configured=new Set<string>();
    if(permitted&&app&&link?.installation===app.installationId&&!workspace.githubAccessBlocked(link))configured.add('github');
    if(options.githubPublish&&configured.has('github'))configured.add('github_publish');
    if(vercel.configured(project))configured.add('vercel');
    return {version:1,authorization:'current-server-policy',upstreamValidation:'not-implied',adapters:capabilityRegistry.catalog({project,actor:actor.actor.id,role:actor.admin?'maintainer':actor.roles[project],connections:configured})};
  });
  api.post(githubRoute + '/revalidate-access', async request => {
    const { app, project, link } = githubProject(request, true);
    return workspace.revalidateGitHub(project, link, async () => {
      const verify=()=>{requireCurrentRole(request,project,'maintainer');if(githubProject(request,true).app!==app)throw new InputError('The GitHub installation changed during this request',409);};
      const org=members.organizations.projectOrganization(project);
      if(org)await connections.revalidate(org,verify,link.repository);else {await app.source(link.repository);verify();}
    });
  });
  api.post(githubRoute + '/fetch', async request => {
    const { app, project, link } = githubProject(request);
    const source = await app.source(link.repository);
    return workspace.fetchGitHub(project,source.url,{...link,credential:source.credential},()=>verifyGitHubAccess(request,project,app));
  });
  api.get(githubRoute + '/file', request => {
    const { project, link } = githubProject(request);
    const query = z.object({ stable: revision, fetched: revision, path }).parse(request.query);
    return workspace.compareGitHubFile(project, link, query.stable, query.fetched, query.path);
  });
  api.post(githubRoute + '/state', async request => {
    const { app, project, link } = githubProject(request);
    const body = stateDetails.extend({ revision }).parse(request.body);
    await app.source(link.repository);
    return workspace.branchGitHub(project,link,body.revision,body.name,body.owner,()=>verifyGitHubAccess(request,project,app));
  });
  function verifyGitHubAccess(request:FastifyRequest,project:string,app:GitHubApp){
    requireCurrentRole(request,project,'maintainer');
    if(githubProject(request).app!==app) throw new InputError('The GitHub installation changed during this request',409);
  }
  const remotePage=pages.extend({kind:z.enum(['checks','reviews'])}).strict();
  const evidenceRoute=githubRoute+'/integrations/:report/publication-evidence';
  api.get(evidenceRoute, async request => {
    const {app,project}=githubProject(request), {report}=reportParams.parse(request.params);
    const {kind,page}=remotePage.parse(request.query);
    const result=await workspace.githubPublicationEvidence(project,report,app,kind,page);
    verifyGitHubAccess(request,project,app);
    return {...result,fingerprint:evidenceFingerprint(result)};
  });
  api.post(evidenceRoute, async request=>{
    const {app,project}=githubProject(request), {report}=reportParams.parse(request.params);
    const input=remotePage.extend({revision,fingerprint:z.string().regex(/^[0-9a-f]{64}$/),confirm:z.literal(true)}).parse(request.body);
    const data=await workspace.githubPublicationEvidence(project,report,app,input.kind,input.page);
    verifyGitHubAccess(request,project,app);
    if(input.revision!==data.revision)throw new InputError('The candidate changed',409);
    return workspace.publicationReceipts.share(project,report,request.access!.actor,data,input.fingerprint);
  });
  const receiptsRoute=integrationsRoute+'/:report/shared-publication-evidence';
  api.get(receiptsRoute,request=>{
    const {project,report}=reportParams.parse(request.params);
    const access=request.access!;
    return {items:workspace.sharedPublicationEvidence(project,report),
      canRemove:access.admin||access.roles[project]==='maintainer'};
  });
  api.delete(receiptsRoute+'/:receipt',request=>{
    const {project,report,receipt}=reportParams.extend({receipt:id}).parse(request.params);
    z.object({confirm:z.literal(true)}).strict().parse(request.body);
    requireCurrentRole(request,project,'maintainer');
    return workspace.publicationReceipts.remove(project,report,receipt);
  });
  api.get(githubRoute + '/integrations/:report/publication-status', async request => {
    const { app, project } = githubProject(request);
    const { report } = reportParams.parse(request.params);
    const status = await workspace.githubPublicationStatus(project, report, app);
    verifyGitHubAccess(request,project,app);
    return status;
  });
  api.post(githubRoute + '/integrations/:report/publish', async request => {
    const { app, project } = githubProject(request);
    if (!options.githubPublish) throw new InputError('This workspace has GitHub publishing disabled', 403);
    const { report } = reportParams.parse(request.params);
    const { candidate } = z.object({ candidate: revision }).parse(request.body);
    return workspace.publishGitHub(project, report, candidate, app, () => verifyGitHubAccess(request, project, app));
  });
  api.delete(githubRoute, request => {
    const { project } = projectParams.parse(request.params);
    if (members.organizations.ownsProject(project)) githubProject(request, true);
    else requireAdmin(request.access, membershipEnabled);
    return workspace.disconnectGitHub(project);
  });
  api.post('/api/import/git', request => {
    const body = z.object({ name, url: z.string().max(250), branch: z.string().max(120) }).parse(request.body);
    return workspace.importGit(body.name, body.url, body.branch);
  });
  api.post('/api/import/zip', { bodyLimit: MAX_ARCHIVE }, async request => {
    const query = z.object({ name }).parse(request.query);
    if (!Buffer.isBuffer(request.body)) throw new InputError('Send a ZIP archive', 415);
    return workspace.create(query.name, await readZip(request.body));
  });
  api.get('/api/projects/:project', request => workspace.project(projectParams.parse(request.params).project));
  api.post('/api/projects/:project/states', request => {
    const { project } = projectParams.parse(request.params);
    const { name, owner } = stateDetails.parse(request.body);
    return workspace.createState(project,name,owner,()=>requireCurrentRole(request,project,'contributor'));
  });
  api.patch('/api/projects/:project/states/:state', request => {
    const { project, state } = stateParams.parse(request.params);
    const { name, owner } = stateDetails.parse(request.body);
    return workspace.rename(project, state, name, owner);
  });
  api.patch('/api/projects/:project/states/:state/archive', request => {
    const { project, state } = stateParams.parse(request.params);
    const body = z.object({ archived: z.boolean(), revision }).parse(request.body);
    return workspace.archive(project, state, body.archived, body.revision);
  });
  api.post('/api/projects/:project/states/:state/rebase', request => {
    const { project, state } = stateParams.parse(request.params);
    return workspace.previewRebase(project, state);
  });
  api.post('/api/projects/:project/states/:state/rebase/resolve', request => {
    const { project, state } = stateParams.parse(request.params);
    const { preview, edits } = z.object({ preview: id, edits: conflictEdits }).parse(request.body);
    return workspace.resolveRebase(project, state, preview, edits);
  });
  api.post('/api/projects/:project/states/:state/rebase/copy', request => {
    const { project, state } = stateParams.parse(request.params);
    const { preview, name, owner } = stateDetails.extend({ preview: id }).parse(request.body);
    return workspace.copyRebase(project,state,preview,name,owner,()=>requireCurrentRole(request,project,'contributor'));
  });
  api.get('/api/projects/:project/states/:state/history', request => {
    const { project, state } = stateParams.parse(request.params);
    const { offset, limit, path: file } = z.object({
      offset: z.coerce.number().int().min(0).max(10_000).default(0),
      limit: z.coerce.number().int().min(1).max(50).default(15),
      path: path.optional(),
    }).parse(request.query);
    return workspace.history(project, state, offset, limit, file);
  });
  api.get(stateRoute + '/file-version', async request => {
    const { project, state } = fileParams.parse(request.params);
    const query = z.object({ path, revision }).parse(request.query);
    const file=await workspace.historicalFile(project,state,query.path,query.revision);
    requireCurrentRole(request,project,'reader');
    return file;
  });
  api.get('/api/projects/:project/compare', async (request): Promise<StateComparison> => {
    const { project } = projectParams.parse(request.params);
    const { left, right, path: entry } = z.object({ left: id, right: id, path: path.optional() }).parse(request.query);
    const report = await workspace.compare(project, left, right, entry);
    function summary(state: string, side: typeof report.left) {
      const latest = jobs.latest(project, state, side.head)?.report;
      const check = checks.status(project, stateCheckTarget(state, side.head), true).check;
      return { ...side, symbols: latest?.symbols.length ?? null, diagnostics: latest?.diagnostics.length ?? null, check: check?.status ?? null };
    }
    return { ...report, left: summary(left, report.left), right: summary(right, report.right) };
  });
  api.get('/api/projects/:project/activity', request => {
    const { project } = projectParams.parse(request.params);
    workspace.requireProjectAccess(project);
    const { before } = z.object({ before: z.coerce.number().int().min(1).optional() }).parse(request.query);
    return timeline.list(project, before);
  });
  api.get(stateRoute + '/impact-notices', async (request): Promise<ImpactNotice[]> => {
    const { project, state } = stateParams.parse(request.params);
    const { path: focus } = z.object({ path: path.optional() }).parse(request.query);
    if (focus) sourcePath(focus);
    const catalog = await workspace.project(project);
    const selected = catalog.states.find(row => row.id === state);
    if (!selected) throw new InputError('State not found', 404);
    const relevant = new Set(selected.changes.map(change => change.path));
    if (focus) relevant.add(focus);
    if (!relevant.size || selected.archived) return [];
    return catalog.states.filter(row => row.id !== state && !row.archived && row.changes.length).slice(0, 24).flatMap(row => {
      const report = jobs.latest(project, row.id, row.head)?.report;
      const files = report?.affected.map(item => item.path).filter(path => relevant.has(path)).slice(0, 20) ?? [];
      return files.length ? [{ state: row.id, stateName: row.name, revision: row.head, files }] : [];
    });
  });
  api.get('/api/projects/:project/collaboration/people', request => {
    const { project } = projectParams.parse(request.params);
    workspace.requireProjectAccess(project);
    return collaboration.people(project)
      .map(({ client, actor, state, path }) => ({ client, actor, state, path }));
  });
  api.put(presenceRoute, (request, reply) => {
    const { project } = projectParams.parse(request.params);
    workspace.requireProjectAccess(project);
    const presence = z.object({ client: id, state: id.optional(), path: path.optional() }).parse(request.body);
    if (presence.state) workspace.requireStateAccess(project, presence.state);
    if (presence.path) sourcePath(presence.path);
    collaboration.heartbeat(project, { ...presence, actor: request.access!.actor });
    return reply.code(204).send();
  });
  api.delete(presenceRoute, (request, reply) => {
    const { project } = projectParams.parse(request.params);
    workspace.requireProjectAccess(project);
    const { client } = z.object({ client: id }).strict().parse(request.query);
    collaboration.disconnect(project, request.access!.actor.id, client);
    return reply.code(204).send();
  });
  api.get(sharedRoute, request => {
    const ids = stateParams.parse(request.params);
    workspace.requireStateAccess(ids.project, ids.state);
    const query = z.object({ path, known: z.coerce.number().int().min(0).optional(), vector: stateVector }).parse(request.query);
    return collaboration.view({ ...ids, path: sourcePath(query.path) }, query.known, query.vector);
  });
  api.post(sharedRoute, async request => {
    const ids = stateParams.parse(request.params);
    workspace.requireStateAccess(ids.project, ids.state, true);
    const key = { ...ids, path: sourcePath(z.object({ path }).parse(request.body).path) };
    const source = await workspace.file(key.project, key.state, key.path);
    requireCurrentRole(request, ids.project, 'contributor');
    return collaboration.open(key, source.content);
  });
  api.put(sharedRoute, request => {
    const ids = stateParams.parse(request.params);
    workspace.requireStateAccess(ids.project, ids.state, true);
    const body = z.object({ path, known: documentVersion, client: id,
      update: z.string().max(768 * 1024).regex(base64).optional(), cursor: cursor.optional(), vector: stateVector }).parse(request.body);
    const key = { ...ids, path: sourcePath(body.path) };
    collaboration.heartbeat(key.project, { client: body.client, state: key.state, path: key.path, cursor: body.cursor, actor: request.access!.actor });
    return body.update ? collaboration.sync(key, body.update, body.known, body.vector) : collaboration.view(key, body.known, body.vector);
  });
  api.post(sharedRoute + '/publish', request => {
    const ids = stateParams.parse(request.params);
    workspace.requireStateAccess(ids.project, ids.state, true);
    const body = z.object({ path, version: documentVersion }).parse(request.body);
    const key = { ...ids, path: sourcePath(body.path) };
    return collaboration.publish(key, body.version, () => workspace.file(key.project, key.state, key.path),
      (text, base) => workspace.save(key.project, key.state, key.path, text, base,
        () => requireCurrentRole(request, ids.project, 'contributor')));
  });
  api.get('/api/projects/:project/states/:state/files', request => {
    const { project, state } = fileParams.parse(request.params);
    return workspace.files(project, state);
  });
  api.get('/api/projects/:project/states/:state/file', request => {
    const { project, state } = fileParams.parse(request.params);
    return workspace.file(project, state, z.object({ path }).parse(request.query).path);
  });
  api.put('/api/projects/:project/states/:state/file', request => {
    const { project, state } = stateParams.parse(request.params);
    const { path, content, revision } = draft.parse(request.body);
    return workspace.save(project, state, path, content, revision,
      () => requireCurrentRole(request, project, 'contributor'));
  });
  api.post('/api/projects/:project/states/:state/file-operation', request => {
    const { project, state } = stateParams.parse(request.params);
    const operation = fileOperation.parse(request.body);
    return workspace.transform(project,state,operation,operation.preview,()=>requireCurrentRole(request,project,'contributor'));
  });
  featureMapRoutes(api, workspace, pip, requireCurrentRole, project => companion.dirty(project),
    (project, actor) => members.canContributeProject(actor, project), project => members.projectPeople(project, true));
  api.get(stateRoute + '/repository-profile', async request => {
    const { project, state } = fileParams.parse(request.params);
    const profile = await workspace.discoverRepository(project, state, z.object({ revision }).parse(request.query).revision);
    requireCurrentRole(request, project, 'reader');
    return profile;
  });
  function rendererAccess(req:FastifyRequest,project:string){
    requireCurrentRole(req,project,'reader');
    const contributor=req.access!.admin || ['contributor','maintainer'].includes(req.access!.roles[project]);
    return {canRemoveSavedRender:req.access!.admin || req.access!.roles[project]==='maintainer',
      ...(options.previewBroker?{reactRendererConfigured:true,canRenderReact:contributor}:{}),...(options.liveBroker&&contributor?{liveBrowser:true,liveStartsPerDay:liveBudget(project)?.limit}:{})};
  }
  for(const pathPrefix of previewPaths){
    const route='/api/projects/:project'+pathPrefix+'/application-preview';
    api.get(route+'/runtime',async request=>{
      const {project,ref}=previewTarget(request.params);
      const result=await workspace.applicationRuntime(project,ref,z.object({revision}).parse(request.query).revision);
      return {...result,...rendererAccess(request,project),savedRenderExpires:savedPreviews.expiration(project,result.revision)};
    });
    api.get(route,async request=>{
      const {project,ref}=previewTarget(request.params);
      const {entry,revision:expected}=z.object({entry:path.default('index.html'),revision:revision.optional()}).parse(request.query);
      if('report' in ref && ref.input && !expected) throw new InputError('Input preview requires a revision');
      const result=await workspace.applicationPreview(project,ref,entry,expected);
      requireCurrentRole(request,project,'reader');
      return result;
    });
  }
  api.get(stateRoute+'/checkpoints/:checkpoint',async req=>{
    const {project,state,checkpoint}=stateParams.extend({checkpoint:revision}).parse(req.params);
    const meta=await workspace.checkpoint(project,state,checkpoint);
    requireCurrentRole(req,project,'reader');
    const report=jobs.latest(project,state,checkpoint)?.report;
    return {...meta,analysis:report?{diagnostics:report.diagnostics.length,affected:report.affected.length}:null,
      checks:checks.status(project,stateCheckTarget(state,checkpoint),true)};
  });
  const forecasts='/api/projects/:project/forecasts';
  api.get(forecasts,req=>{
    const {project}=projectParams.parse(req.params);
    return workspace.forecasts(project).map(row=>({...row,checks:checks.status(project,row.report)}));
  });
  api.post(forecasts,req=>{
    const {project}=projectParams.parse(req.params);
    const spec=z.object({stable:revision,states:z.array(z.object({id,head:revision}).strict()).min(2).max(4)
      .refine(rows=>new Set(rows.map(s=>s.id)).size===rows.length)}).strict().parse(req.body);
    return workspace.forecast(project,spec.stable,spec.states,()=>requireCurrentRole(req,project,'contributor'));
  });
  api.get('/api/projects/:project/states/:state/diff', async request => {
    const { project, state } = stateParams.parse(request.params);
    return { diff: await workspace.diff(project, state, z.object({ path: path.optional() }).parse(request.query).path) };
  });
  api.post('/api/projects/:project/states/:state/impact', request => {
    const { project, state } = stateParams.parse(request.params);
    return workspace.impact(project, state, draft.nullish().parse(request.body) ?? undefined);
  });
  api.get('/api/projects/:project/states/:state/analysis-jobs/latest', async request => {
    const { project, state } = stateParams.parse(request.params);
    const { revision } = await workspace.analysisTarget(project, state);
    return jobs.latest(project, state, revision);
  });
  api.post('/api/projects/:project/states/:state/analysis-jobs', async request => {
    const { project, state } = stateParams.parse(request.params);
    const target = await workspace.analysisTarget(project, state);
    return jobs.enqueue(project, state, target.base, target.revision);
  });
  api.delete('/api/projects/:project/states/:state/analysis-jobs/:job', request => {
    const { project, state, job } = stateParams.extend({ job: id }).parse(request.params);
    return jobs.cancel(project, state, job);
  });
  api.get(stateRoute + '/checks', async request => {
    const { project, state } = stateParams.parse(request.params);
    const { revision } = await workspace.analysisTarget(project, state);
    return checks.status(project, stateCheckTarget(state, revision), true);
  });
  api.post(stateRoute + '/checks', async request => {
    const { project, state } = stateParams.parse(request.params);
    const { revision: selected } = z.object({ revision }).parse(request.body);
    workspace.requireStateAccess(project, state, true);
    const { revision: current } = await workspace.analysisTarget(project, state);
    if (selected !== current) throw new InputError('The state has moved. Reload before running checks.', 409);
    return checks.enqueue(project, stateCheckTarget(state, current), current, true);
  });
  api.delete(stateRoute + '/checks', async request => {
    const { project, state } = stateParams.parse(request.params);
    const { revision: selected } = z.object({ revision }).parse(request.body);
    const { revision: current } = await workspace.analysisTarget(project, state);
    if (selected !== current) throw new InputError('The state has moved. Reload before cancelling checks.', 409);
    return checks.cancel(project, stateCheckTarget(state, current));
  });
  api.get('/api/projects/:project/approvals', request => {
    const { project } = projectParams.parse(request.params);
    const { limit, offset } = z.object({
      limit: z.coerce.number().int().min(1).max(50).default(15),
      offset: z.coerce.number().int().min(0).max(10_000).default(0),
    }).parse(request.query);
    return workspace.approvals(project, limit, offset);
  });
  async function pipSnapshot(projectId: string, actor: string): Promise<PipSnapshot> {
    const project = await workspace.project(projectId);
    const changed = project.states.filter(state => !state.archived && state.changes.length);
    const reports = new Map(changed.flatMap(state => {
      const analysis = jobs.latest(projectId, state.id, state.head);
      return analysis?.status === 'complete' && analysis.report ? [[state.id, analysis.report] as const] : [];
    }));
    const integrations = workspace.integrations(projectId);
    const results = checks.candidateResults(projectId, integrations.filter(report => !report.approved).map(report => report.id));
    const intentPolicy = organizationIntentPolicy(projectId);
    const organizationIntents = new Map<string, string[]>();
    if (intentPolicy?.paths.length) {
      const current = new Map(project.states.filter(state => !state.archived).map(state => [state.id, state.head]));
      for (const candidate of integrations) {
        if (candidate.approved || !candidate.candidate || candidate.stable !== project.stable ||
          candidate.states.some(input => current.get(input.id) !== input.head)) continue;
        const evidence = await workspace.organizationIntentEvidence(projectId, candidate.id, intentPolicy);
        const paths = evidence?.files.filter(file => file.status === 'changed').map(file => file.path);
        if (paths?.length) organizationIntents.set(candidate.id, paths);
      }
    }
    const testIntents = new Map(integrations.flatMap(candidate => {
      if (candidate.approved) return [];
      const evidence = candidateTestIntents(projectId, candidate);
      return evidence ? [[candidate.id, evidence] as const] : [];
    }));
    const pendingPeerReviews = new Map<string, 'changes_requested' | 'needs_reviewer'>();
    if (requiredPeerPolicy(projectId)) {
      const maintainers = members.projectMaintainers(projectId);
      for (const candidate of integrations) {
        if (candidate.approved || !candidate.candidate) continue;
        const { status } = peerReview(candidate, actor, maintainers);
        if (status === 'changes_requested' || status === 'needs_reviewer') pendingPeerReviews.set(candidate.id, status);
      }
    }
    const tasks = pip.tasks(projectId);
    const milestones = pip.milestones(projectId);
    const findings = evaluatePip({ project, observedAt: new Date().toISOString(), reports, integrations,
      checks: results, checksRequired: options.runner?.required === true, peerReview: pendingPeerReviews, organizationIntents, testIntents, tasks, milestone: milestones.find(item => item.status === 'active') });
    const dispositions = pip.dispositions(projectId, actor);
    return { findings: findings.map(finding => ({ ...finding, disposition: dispositions.get(finding.id) })),
      tasks, milestones, history: pip.history(projectId, actor), people: [adminActor, ...members.projectPeople(projectId)], activity: timeline.list(projectId),
      coverage: { currentReports: reports.size, changedStates: changed.length, checksConfigured: Boolean(profile), required: options.runner?.required === true } };
  }
  companionRoutes(api,{store:companion,timeline,members,workspace,analysis:jobs,checks,snapshot:pipSnapshot,
    requireRole:requireCurrentRole,localToken:options.token,supabase:options.supabase,
    taskChanged: (actor, effect) => events.publish({ membership: actor }, effect),
    checkDispatched: (project, report, revision) => {
      events.publish({ project });
      companion.dirty(project);
      timeline.add({ project, actor: 'Pip scheduled check', action: 'checks_queued', report, revision });
    },
  });
  accountRoutes(api,{identityErasure:options.identityErasure,authoredReviewExport:(actor,projects,after,limit)=>workspace.exportAuthoredReviews(actor,projects,after,limit),
    members,companion,collaboration,personalData:builder.personalData,privateConversationIndex:builder.privateConversationIndex,applicationExportIndex:builder.applicationExportIndex,authoredMessageExport:builder.authoredMessageExport,
    changed:(actor)=>{collaboration.removePresence(actor);events.publish({membership:actor});},
    erase:(actor,identity)=>{collaboration.setVisibility(actor,'workspace');builder.eraseAccount(actor,identity);companion.eraseAccount(personalScope(identity));pip.eraseResponses(actor);},
  });
  api.get('/api/projects/:project/features/radar', async (request): Promise<FeatureRadar> => {
    const { project } = projectParams.parse(request.params);
    const snapshot = await pipSnapshot(project, request.access!.actor.id);
    requireCurrentRole(request, project, 'reader');
    const findings = snapshot.findings.filter(finding => finding.action.kind === 'comparison');
    const features: FeatureRadar['features'] = {};
    for (const feature of pip.features.list(project)) {
      const confirmed = new Set(feature.evidence.map(signal => signal.path));
      features[feature.id] = findings.filter(finding =>
        finding.evidence.some(evidence => evidence.paths?.some(path => confirmed.has(path))));
    }
    const { currentReports, changedStates } = snapshot.coverage;
    return { coverage: { currentReports, changedStates }, features };
  });
  for(const kind of ['responses','history'] as const)api.get(pipRoute+'/'+kind+'/export',request=>{
    const {project}=projectParams.parse(request.params);requireCurrentRole(request,project,'reader');workspace.requireProjectAccess(project);
    return pip.exportPersonal(project,request.access!.actor.id,kind,request.query);
  });
  api.get(pipRoute, async request => {
    const { project } = projectParams.parse(request.params);
    const snapshot = await pipSnapshot(project, request.access!.actor.id);
    requireCurrentRole(request, project, 'reader');
    return snapshot;
  });
  api.put(pipResponseRoute, async request => {
    const { project, finding } = projectParams.extend({ finding: z.string().regex(/^[0-9a-f]{32}$/) }).parse(request.params);
    const { disposition } = z.object({ disposition: z.enum(['acknowledged', 'dismissed']) }).parse(request.body);
    const actor = request.access!.actor.id;
    const current = (await pipSnapshot(project, actor)).findings.find(item => item.id === finding);
    if (!current) throw new InputError('This finding is no longer current', 409);
    if (current.severity === 'blocker' && disposition === 'dismissed') throw new InputError('Required blockers can be acknowledged', 409);
    pip.respond(project, actor, finding, disposition);
    return { disposition };
  });
  const taskFields = z.object({ title: z.string().trim().min(1).max(140), target: path,
    state: id.optional(), assignee: z.union([id, z.literal(adminActor.id),z.string().regex(/^supabase:[0-9a-f-]{36}$/)]).optional(),
    status: z.enum(['open', 'in_progress', 'done']).default('open'),
    milestone: id.optional(), dependsOn: id.optional(), criteria: z.string().max(800).optional(),
    decision: z.string().max(800).optional(),
    pullRequest: z.string().max(220).regex(/^https:\/\/github\.com\/[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_.-]{1,100}\/pull\/[1-9]\d{0,14}$/i).optional() });
  function verifyTask(project: string, task: z.infer<typeof taskFields>,request:FastifyRequest, originalAssignee?:string) {
    workspace.requireProjectAccess(project);
    sourcePath(task.target);
    if (task.state) workspace.requireStateAccess(project, task.state);
    const administrator = task.assignee === adminActor.id && !options.supabase ||
      (request.access!.admin && task.assignee===request.access!.actor.id) ||
      (task.assignee !== undefined && task.assignee === originalAssignee);
    if (task.assignee && !administrator && !members.canReadProject(task.assignee, project)) {
      throw new InputError('Assign the work item to a member of this project', 422);
    }
    return task;
  }
  api.post(pipRoute + '/tasks', request => {
    const { project } = projectParams.parse(request.params);
    return pip.save(project, request.access!.actor.id, verifyTask(project, taskFields.parse(request.body),request));
  });
  api.put(pipRoute + '/tasks/:task', request => {
    const { project, task } = projectParams.extend({ task: id }).parse(request.params);
    const { updatedAt, ...fields } = taskFields.extend({ updatedAt: z.iso.datetime() }).parse(request.body);
    const actor = request.access!.actor.id;
    const current = pip.tasks(project).find(item => item.id === task);
    if (current?.feature) {
      if (current.assignee !== actor) requireCurrentRole(request, project, 'maintainer');
      if (fields.target !== current.target || fields.state !== current.state || fields.assignee !== current.assignee)
        throw new InputError('Feature work is tied to its confirmed path, state and assignee', 409);
    }
    return pip.save(project, actor, verifyTask(project, fields, request, current?.assignee), { id: task, updatedAt });
  });
  api.post(pipRoute + '/milestones', request => {
    const { project } = projectParams.parse(request.params);
    workspace.requireProjectAccess(project);
    return pip.createMilestone(project, request.access!.actor.id, z.object({ title: name }).parse(request.body).title);
  });
  api.post(pipRoute + '/milestones/:milestone/complete', request => {
    const { project, milestone } = projectParams.extend({ milestone: id }).parse(request.params);
    workspace.requireProjectAccess(project);
    return pip.completeMilestone(project, request.access!.actor.id, milestone);
  });
  api.get('/api/projects/:project/review-queue', request => {
    const {project} = projectParams.parse(request.params);
    requireCurrentRole(request, project, 'reader');
    workspace.requireProjectAccess(project);
    const q = z.object({view: z.enum(['open','integrated','expired']).default('open'),
      limit: z.coerce.number().int().min(1).max(30).default(8), before: id.optional()}).strict().parse(request.query);
    const page = workspace.reviewQueue.page(project, q.view, q.limit, q.before);
    if (q.view !== 'open') return page;
    const runs = checks.candidateResults(project, page.items.filter(item => item.candidate).map(item => item.id));
    for (const item of page.items) {
      const run = runs.get(item.id);
      if (!item.candidate) item.validation = 'no_candidate';
      else if (!profile) item.validation = 'unavailable';
      else item.validation = run?.revision === item.candidate ? run.status : 'not_requested';
      if (item.candidate) {
        const evidence = candidateTestIntents(project, workspace.integrationReport(project, item.id));
        if (evidence) item.blockingTestIntents = evidence.results.filter(result => result.status !== 'passed').length;
      }
    }
    return page;
  });
  api.get('/api/projects/:project/integrations', request => workspace.integrations(projectParams.parse(request.params).project));
  api.get(integrationsRoute + '/capacity', async (request, reply) => {
    const { project } = projectParams.parse(request.params);
    requireCurrentRole(request, project, 'maintainer');
    const usage = await workspace.candidateStorage(project);
    requireCurrentRole(request, project, 'maintainer');
    return reply.header('Cache-Control', 'private, no-store').send(usage);
  });
  api.get(integrationsRoute + '/:report', request => {
    const { project, report } = reportParams.parse(request.params);
    return workspace.integrationReport(project, report);
  });
  api.get(integrationsRoute + '/:report/passport', async (request, reply): Promise<IntegrationPassport> => {
    const { project, report } = reportParams.parse(request.params);
    const { download } = z.object({ download: z.enum(['0', '1']).default('0') }).parse(request.query);
    const passport = await workspace.passport(project, report);
    const organizationIntents = await workspace.organizationIntentEvidence(project, report, organizationIntentPolicy(project));
    requireCurrentRole(request, project, 'reader');
    const status = checks.status(project, report);
    const check = passport.merge.revision && status.check?.revision === passport.merge.revision ? status.check : null;
    const availability = !passport.merge.revision ? 'no_candidate' : !status.configured ? 'unavailable' : check ? 'recorded' : 'not_requested';
    if (download === '1') reply.header('Content-Disposition', 'attachment; filename="dualstate-passport-' + report + '.json"');
    const testIntents = passport.approval.approved ? passport.approval.checkEvidence?.testIntents
      : candidateTestIntents(project, workspace.integrationReport(project, report));
    return { ...passport, ...(testIntents && { testIntents }), ...(organizationIntents && { organizationIntents }), checks: { ...status, check, availability } };
  });
  api.post('/api/projects/:project/integrations', request => {
    const { project } = projectParams.parse(request.params);
    const { states, selected } = z.object({
      states: z.array(id).min(1).max(12).refine(ids => new Set(ids).size === ids.length),
      selected: z.record(id, z.array(path).min(1).max(100).refine(paths => new Set(paths).size === paths.length)).default({}),
    }).refine(body => Object.keys(body.selected).every(key => body.states.includes(key))).parse(request.body);
    return workspace.preview(project, states, selected, () => requireCurrentRole(request, project, 'contributor'));
  });
  api.post('/api/projects/:project/integrations/:report/notes', request => {
    const { project, report } = reportParams.parse(request.params);
    const note = z.object({ text: z.string().trim().min(1).max(2_000), revision: revision.optional() }).parse(request.body);
    return workspace.note(project, report, note.text, request.access!.actor, note.revision,
      () => requireCurrentRole(request, project, 'contributor'));
  });
  api.get('/api/projects/:project/integrations/:report/diff', async request => {
    const { project, report } = reportParams.parse(request.params);
    const result = await workspace.candidatePatch(project, report, z.object({ path }).parse(request.query).path);
    requireCurrentRole(request, project, 'reader');
    return result;
  });
  api.post('/api/projects/:project/integrations/:report/resolve', request => {
    const { project, report } = reportParams.parse(request.params);
    const { edits } = z.object({ edits: conflictEdits }).parse(request.body);
    return workspace.resolveIntegration(project, report, edits, () => requireCurrentRole(request, project, 'contributor'));
  });
  function peerReview(report: Integration, approver: string, maintainers: ReadonlySet<string>) {
    const reviews = (report.reviews ?? []).filter(item =>
      item.revision === report.candidate && maintainers.has(item.actor.id));
    const requestedChanges = reviews.some(item => item.decision === 'needs_changes');
    const peer = reviews.find(item => item.decision === 'looks_good' && item.actor.id !== approver);
    const status = requestedChanges ? 'changes_requested' : peer ? 'ready' : 'needs_reviewer';
    return { status, peer };
  }
  function requiredPeerPolicy(project: string): RequiredPeerPolicy | undefined {
    if (options.requirePeerReview) return { scope: 'workspace' };
    const org = members.organizations.projectOrganization(project);
    if (!org) return;
    const policy = members.organizations.reviewPolicy(org);
    if (policy.requirePeerReview) return { scope: 'organization', organization: org, version: policy.version };
  }
  function organizationIntentPolicy(project: string) {
    const organization = members.organizations.projectOrganization(project);
    return organization ? { organization, ...members.organizations.intentPolicy(organization) } : undefined;
  }
  function candidateTestIntents(project: string, report: Integration): TestIntentEvidence | undefined {
    if (!report.candidate) return;
    const policy = organizationIntentPolicy(project),projectPolicy=workspace.projectIntentPolicy(project);
    if (!workspaceTestIntents.length&&!projectPolicy.version&&!report.testIntentVersion && !report.testIntents?.length && !policy?.tests?.length) return;
    const changed = new Set(report.impact?.changed ?? []);
    const affected = new Set(report.impact?.affected.map(item => item.path) ?? []);
    const requirements: Pick<TestIntentResult, 'scope' | 'policyVersion' | 'requirement'>[] = [
      ...workspaceTestIntents.map(requirement=>({scope:'workspace' as const,requirement,policyVersion:1})),
      ...projectPolicy.requirements.map(requirement=>({scope:'project' as const,requirement,policyVersion:projectPolicy.version})),
      ...(report.testIntents ?? []).map(requirement => ({ scope: 'candidate' as const, requirement })),
      ...(policy?.tests ?? []).map(requirement => ({ scope: 'organization' as const, requirement, policyVersion: policy?.version })),
    ];
    const results = evaluateTestIntents(report.candidate, requirements.filter(({ requirement }) =>
      (!requirement.whenChanged || changed.has(requirement.whenChanged)) &&
      (!requirement.whenAffected || affected.has(requirement.whenAffected) || changed.has(requirement.whenAffected))), checks.testEvidence(project, report.id, report.candidate), report.impact);
    const fingerprint = createHash('sha256').update(JSON.stringify([report.id, report.candidate, policy?.version, report.testIntentVersion, projectPolicy.version, workspaceTestIntents, requirements, results])).digest('hex');
    return { revision: report.candidate, fingerprint, results };
  }
  const projectPolicyRoute='/api/projects/:project/intent-policy';
  function projectPolicyView(project:string){
    const policy=organizationIntentPolicy(project);
    return {...workspace.projectIntentPolicy(project),inherited:[
      ...(workspaceTestIntents.length?[{scope:'workspace',version:1,requirements:workspaceTestIntents}]:[]),
      ...(policy?.tests?.length?[{scope:'organization',version:policy.version,requirements:policy.tests}]:[]),
    ]};
  }
  api.get(projectPolicyRoute,request=>{
    const {project}=projectParams.parse(request.params);requireCurrentRole(request,project,'reader');return projectPolicyView(project);
  });
  api.get(projectPolicyRoute+'/history',request=>{
    const {project}=projectParams.parse(request.params);requireCurrentRole(request,project,'maintainer');return workspace.projectIntentHistory(project);
  });
  api.put(projectPolicyRoute,async request=>{
    const {project}=projectParams.parse(request.params);requireCurrentRole(request,project,'maintainer');
    const input=z.object({version:z.number().int().nonnegative().safe(),requirements:z.array(testIntentSchema).max(16),confirm:z.literal(true)}).strict().parse(request.body);
    const result=await workspace.setProjectIntentPolicy(project,input.version,input.requirements,request.access!.actor,()=>requireCurrentRole(request,project,'maintainer'));
    if(result.version!==input.version){events.publish({project});companion.dirty(project);}
    return projectPolicyView(project);
  });
  api.get('/api/projects/:project/integrations/:report/checks', async request => {
    const { project, report } = reportParams.parse(request.params);
    const candidate = workspace.integrationReport(project, report);
    const organizationIntents = await workspace.organizationIntentEvidence(project, report, organizationIntentPolicy(project));
    requireCurrentRole(request, project, 'reader');
    const testIntents = candidate.approved ? (await workspace.passport(project, report)).approval.checkEvidence?.testIntents
      : candidateTestIntents(project, candidate);
    requireCurrentRole(request, project, 'reader');
    const status = { ...checks.status(project, report), ...(organizationIntents && { organizationIntents }), ...(testIntents && { testIntents }) };
    const policy = requiredPeerPolicy(project);
    if (!policy || candidate.approved) return status;
    const review = peerReview(candidate, request.access!.actor.id, members.projectMaintainers(project));
    return { ...status, peerReview: { status: review.status, policy } };
  });
  api.get(integrationsRoute + '/:report/check-artifacts/:artifact', (request, reply) => {
    const { project, report, artifact } = reportParams.extend({ artifact: id }).parse(request.params);
    workspace.requireIntegration(project, report);
    requireCurrentRole(request, project, 'reader');
    const result = workspace.approvedArtifact(project, report, artifact) ?? checks.artifact(project, report, artifact);
    return reply.header('Cache-Control', 'no-store').header('X-Content-SHA256', result.sha).type('application/json').send(result.data);
  });
  api.post('/api/projects/:project/integrations/:report/checks', async request => {
    const { project, report } = reportParams.parse(request.params);
    if (!profile) throw new InputError('An isolated check runner is not configured', 503);
    const revision = await workspace.checkCandidate(project, report);
    requireCurrentRole(request, project, 'contributor');
    return checks.enqueue(project, report, revision);
  });
  api.delete('/api/projects/:project/integrations/:report/checks', request => {
    const { project, report } = reportParams.parse(request.params);
    workspace.requireIntegration(project, report);
    return checks.cancel(project, report);
  });
  api.post('/api/runner/claim', runnerRoute, request => {
    return { job: checks.claim(z.object({ profile: checkProfile }).parse(request.body).profile) };
  });
  api.get('/api/runner/jobs/:job/archive', runnerRoute, async (request, reply) => {
    const { job } = z.object({ job: id }).parse(request.params);
    const lease = id.parse(request.headers['x-dualstate-lease']);
    const row = checks.leased(job, lease);
    if (archiveResponses.size >= 2 || archiveResponses.has(job)) {
      throw new InputError('Archive export capacity reached', 429);
    }
    archiveResponses.add(job);
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      archiveResponses.delete(job);
    };
    try {
      const target = checkTarget(row.report);
      const archive = target
        ? await workspace.exportStateCheck(row.project, target.state, row.revision)
        : await workspace.exportCandidate(row.project, row.report, row.revision);
      const checksum = createHash('sha256').update(archive).digest('hex');
      checks.recordArchive(job, lease, checksum);
      reply.raw.once('close', release);
      reply.raw.once('finish', release);
      reply.raw.setTimeout(30_000, () => reply.raw.destroy());
      return reply.header('X-Content-SHA256', checksum).type('application/x-tar').send(archive);
    } catch (issue) {
      release();
      throw issue;
    }
  });
  api.get('/api/runner/jobs/:job/lease', runnerRoute, (request, reply) => {
    const { job } = z.object({ job: id }).parse(request.params);
    checks.leased(job, id.parse(request.headers['x-dualstate-lease']));
    return reply.code(204).send();
  });
  api.post('/api/runner/jobs/:job/result', runnerRoute, request => {
    const { job } = z.object({ job: id }).parse(request.params);
    const lease = id.parse(request.headers['x-dualstate-lease']);
    const payload = z.object({ revision, checksum: z.string().regex(/^[0-9a-f]{64}$/).nullable(), outcome: checkOutcome,
      sandboxMs: z.number().int().min(0).max(300_000).nullable().optional(), testReport: testReportSchema.optional() }).strict()
      .parse(request.body);
    const result = checks.finish(job, lease, payload.revision, payload.checksum, payload.outcome, payload.sandboxMs, payload.testReport);
    const { row } = result;
    events.publish({ project: row.project }, 'check-result:' + job);
    if (result.replayed) return { accepted: true };
    const target = checkTarget(row.report);
    try {
      companion.dirty(row.project);
      timeline.add({ project: row.project, actor: 'Isolated runner', action: 'checks_finished',
        state: target?.state, report: target ? undefined : row.report, revision: row.revision });
    } catch (issue) { console.error('DualState activity record failed', issue instanceof Error ? issue.name : 'UnknownError'); }
    return { accepted: true };
  });
  function requireActiveSession(request: FastifyRequest) {
    const current=request.principal && auth.access(request.principal);
    if(!current || current.actor.id!==request.access?.actor.id) throw new InputError('Workspace authorization expired or changed',401);
  }
  function requireCurrentRole(request: FastifyRequest, project: string, minimum: keyof typeof rolePower) {
    const current = request.principal && auth.access(request.principal);
    if (!current) throw new InputError('Workspace session expired', 401);
    const role = current.roles[project];
    if (current.actor.id !== request.access?.actor.id || (!current.admin && (!role || rolePower[role] < rolePower[minimum]))) {
      throw new InputError('Project authorization is no longer active', 403);
    }
  }

  api.post(integrationsRoute + '/:report/intents', request => {
    const { project, report } = reportParams.parse(request.params);
    const body = z.object({ candidate: revision, path, description: z.string().trim().min(1).max(200) }).parse(request.body);
    return workspace.addPathIntent(project, report, body.candidate, body.path, body.description, request.access!.actor,
      () => requireCurrentRole(request, project, 'maintainer'));
  });
  api.post(integrationsRoute + '/:report/test-intents', request => {
    const { project, report } = reportParams.parse(request.params);
    const { candidate, requirement } = z.object({ candidate: revision, requirement: testIntentSchema, confirm: z.literal(true) }).strict().parse(request.body);
    return workspace.editTestIntents(project, report, candidate, request.access!.actor,
      () => requireCurrentRole(request, project, 'maintainer'), current => [...current.testIntents ?? [], requirement]);
  });
  api.put(integrationsRoute + '/:report/test-intents', request => {
    const { project, report } = reportParams.parse(request.params);
    const { candidate, requirements, fingerprint } = z.object({ candidate: revision, requirements: z.array(testIntentSchema).max(16),
      fingerprint: z.string().regex(/^[a-f0-9]{64}$/).nullable(), confirm: z.literal(true) }).strict().parse(request.body);
    return workspace.editTestIntents(project, report, candidate, request.access!.actor,
      () => requireCurrentRole(request, project, 'maintainer'), current => {
        if ((candidateTestIntents(project, current)?.fingerprint ?? null) !== fingerprint)
          throw new InputError('Intent Contracts or their evidence changed. Refresh first.', 409);
        return requirements;
      });
  });
  api.post(integrationsRoute + '/:report/review', request => {
    const { project, report } = reportParams.parse(request.params);
    const body = z.object({ candidate: revision, decision: z.enum(['looks_good', 'needs_changes']) }).parse(request.body);
    return workspace.reviewIntegration(project, report, body.candidate, body.decision, request.access!.actor,
      () => requireCurrentRole(request, project, 'maintainer'));
  });
  api.post('/api/projects/:project/integrations/:report/approve', request => {
    const { project, report } = reportParams.parse(request.params);
    const { candidate, testIntentFingerprint } = z.object({ candidate: revision,
      testIntentFingerprint: z.string().regex(/^[a-f0-9]{64}$/).optional() }).parse(request.body);
    return workspace.approve(project, report, candidate, request.access!.actor, current => {
      requireCurrentRole(request, project, 'maintainer');
      const testIntents = candidateTestIntents(project, current);
      if (testIntents?.fingerprint !== testIntentFingerprint)
        throw new InputError('Test Intent Contracts changed. Review the current evidence before approval.', 409);
      if (testIntents?.results.some(result => result.status !== 'passed'))
        throw new InputError('A test Intent Contract lacks passing candidate evidence.', 409);
      return { ...checks.approvalEvidence(project, report, candidate), ...(testIntents && { testIntents }) };
    }, current => {
      const policy = requiredPeerPolicy(project);
      if (!policy) return;
      const review = peerReview(current, request.access!.actor.id, members.projectMaintainers(project));
      if (review.status === 'changes_requested') throw new InputError('Resolve the maintainer request for changes before approval', 409);
      if (!review.peer) throw new InputError('A different active project maintainer must review this candidate before approval', 409);
      return { policy, review: review.peer };
    }, () => organizationIntentPolicy(project), artifact => checks.artifact(project,report,artifact));
  });
  if (webhookEnabled) {
    await registerGitHubWebhooks(api, ()=>new Map([...webhookKeys,...connections.webhookKeys()]), (installation,delivery, repo, branch, revision, deleted) => {
      for (const project of workspace.recordGitHubUpdate(installation, repo, branch, revision, installation+':'+delivery,deleted)) events.publish({ project });
    }, (installation, delivery, repositories) => {
      if(repositories===null)connections.block(installation,installation+':'+delivery);
      for (const project of workspace.revokeGitHubAccess(installation, repositories, installation + ':' + delivery)) events.publish({ project });
    },connectWebhook);
  }
  if (options.webRoot) await api.register(serveStatic, { root: options.webRoot, index: 'index.html' });
  events.recover();
  lifecycle.running = services.move();
  return api;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.umask(0o077);
  const host = process.env.DUALSTATE_HOST ?? '127.0.0.1';
  if (process.env.DUALSTATE_WORKSPACE_WRITER) {
    const gateway = workspaceGateway(process.env.DUALSTATE_WORKSPACE_WRITER);
    gateway.listen(Number(process.env.DUALSTATE_PORT ?? 3001), host);
    for (const signal of ['SIGINT', 'SIGTERM'] as const) {
      process.once(signal, () => { gateway.close(); gateway.closeAllConnections(); });
    }
  } else {
    const token = process.env.DUALSTATE_TOKEN || undefined;
    const supabaseConfig = readSupabaseConfig(process.env);
    if ((!['127.0.0.1', '::1'].includes(host) && !token && !supabaseConfig) || (token && token.length < 24)) {
      throw new Error('Set a high-entropy DUALSTATE_TOKEN of at least 24 characters for network access');
    }
    if(process.env.DUALSTATE_SUPABASE_ERASURE_KEY_FILE&&!supabaseConfig)throw new Error('Identity erasure requires configured Supabase authentication');
    const runnerToken = process.env.DUALSTATE_RUNNER_TOKEN;
    const runnerProfile = process.env.DUALSTATE_CHECK_PROFILE;
    const requireChecks = process.env.DUALSTATE_REQUIRE_CHECKS === '1';
    if ((runnerToken || runnerProfile || requireChecks) && (!runnerToken || !runnerProfile)) {
      throw new Error('Set both DUALSTATE_RUNNER_TOKEN and DUALSTATE_CHECK_PROFILE before enabling candidate checks');
    }
    const api = await createApi({
      candidateCapacity: {
        pins: process.env.DUALSTATE_CANDIDATE_PIN_LIMIT === undefined ? undefined : Number(process.env.DUALSTATE_CANDIDATE_PIN_LIMIT),
        objectKiB: process.env.DUALSTATE_CANDIDATE_OBJECT_KIB === undefined ? undefined : Number(process.env.DUALSTATE_CANDIDATE_OBJECT_KIB),
      },
      liveStartsPerDay:process.env.DUALSTATE_LIVE_STARTS_PER_DAY === undefined ? undefined : Number(process.env.DUALSTATE_LIVE_STARTS_PER_DAY),
      billing: billingConfig(process.env),
      vercel: await readVercelBindings(process.env),
      readiness: {
        minFreeBytes: process.env.DUALSTATE_READINESS_MIN_FREE_BYTES ? Number(process.env.DUALSTATE_READINESS_MIN_FREE_BYTES) : undefined,
        runnerMaxAgeMs: process.env.DUALSTATE_READINESS_RUNNER_MAX_AGE_MS ? Number(process.env.DUALSTATE_READINESS_RUNNER_MAX_AGE_MS) : undefined,
      },
      liveBroker:process.env.DUALSTATE_LIVE_TOKEN?{token:process.env.DUALSTATE_LIVE_TOKEN,port:Number(process.env.DUALSTATE_LIVE_PORT??3318)}:undefined,
      previewBroker: process.env.DUALSTATE_PREVIEW_TOKEN ? {token:process.env.DUALSTATE_PREVIEW_TOKEN,port:Number(process.env.DUALSTATE_PREVIEW_PORT??3317)} : undefined,
      builderKey: process.env.DUALSTATE_BUILDER_KEY || undefined,
      identityErasure:process.env.DUALSTATE_SUPABASE_ERASURE_KEY_FILE&&supabaseConfig?supabaseEraser(supabaseConfig.issuer,(await readFile(process.env.DUALSTATE_SUPABASE_ERASURE_KEY_FILE,'utf8')).trim()):undefined,
      supabase: supabaseConfig && new SupabaseAuth(supabaseConfig),
      publicAuthKey:process.env.DUALSTATE_SUPABASE_PUBLISHABLE_KEY || undefined,
      authProviders:z.array(z.enum(['github','google'])).parse((process.env.DUALSTATE_SUPABASE_LOGIN_PROVIDERS??'').split(',').map(p=>p.trim()).filter(Boolean)),
      githubConnect:await readConnectConfig(process.env),
      installations: await organizationInstallations(process.env.DUALSTATE_INSTALLATIONS_FILE),
      github: await configuredGitHub(process.env),
      requirePeerReview: process.env.DUALSTATE_REQUIRE_PEER_REVIEW === '1',
      requiredTestIntents:process.env.DUALSTATE_REQUIRED_TEST_INTENTS?JSON.parse(process.env.DUALSTATE_REQUIRED_TEST_INTENTS):undefined,
      githubPublish: process.env.DUALSTATE_GITHUB_ALLOW_PUBLISH === '1',
      githubWebhookSecret: process.env.DUALSTATE_GITHUB_WEBHOOK_SECRET,
      requestsPerMinute: Number(process.env.DUALSTATE_REQUESTS_PER_MINUTE ?? 600),
      runner: runnerToken && runnerProfile ? { token: runnerToken, profile: runnerProfile, required: requireChecks, artifactRetentionDays: process.env.DUALSTATE_ARTIFACT_RETENTION_DAYS ? Number(process.env.DUALSTATE_ARTIFACT_RETENTION_DAYS) : undefined } : undefined,
      root: resolve(process.env.DUALSTATE_DATA ?? '../../.dualstate'),
      writerEpoch: process.env.DUALSTATE_WRITER_EPOCH ? parseWriterEpoch(process.env.DUALSTATE_WRITER_EPOCH) : undefined,
      writerCredential: process.env.DUALSTATE_WRITER_CREDENTIAL || undefined,
      token, webRoot: process.env.DUALSTATE_WEB_ROOT ? resolve(process.env.DUALSTATE_WEB_ROOT) : undefined,
    });
    const address = await api.listen({ host, port: Number(process.env.DUALSTATE_PORT ?? 3001) });
    console.log('DualState API listening at ' + address);
    for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => { void api.close(); });
  }
}
