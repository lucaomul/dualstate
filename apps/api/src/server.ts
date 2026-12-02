import Fastify from 'fastify';
import rateLimit from '@fastify/rate-limit';
import serveStatic from '@fastify/static';
import { createHash, timingSafeEqual } from 'node:crypto';
import { mkdir, statfs } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import type { OperationsStatus, WorkspaceAccess } from '../../../packages/shared/src/index.ts';
import { Workspace } from './workspace.ts';
import { adminActor, rolePower, WorkspaceMembers } from './access.ts';
import { CandidateChecks } from './checks.ts';
import { AnalysisQueue } from './jobs.ts';
import { lockWorkspace } from './maintenance.ts';
import { WorkspaceEvents } from './events.ts';
import { InputError } from './git.ts';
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
const digest = (value: string) => createHash('sha256').update(value).digest();

declare module 'fastify' {
  interface FastifyRequest { access: WorkspaceAccess | null }
}

function requireAdmin(access: WorkspaceAccess | null, configured: boolean) {
  if (!access?.admin) throw new InputError('Workspace administrator access required', 403);
  if (!configured) throw new InputError('Configure the workspace administrator token before adding members', 409);
}

export async function createApi(options: { root: string; token?: string; webRoot?: string; requestsPerMinute?: number;
  runner?: { token: string; profile: string; required?: boolean };
}) {
  if (options.runner && (options.runner.token.length < 24 || options.runner.token === options.token)) {
    throw new Error('Use a distinct candidate runner token of at least 24 characters');
  }
  const requestBudget = z.number().int().min(1).max(10_000).parse(options.requestsPerMinute ?? 600);
  const profile = options.runner && checkProfile.parse(options.runner.profile);
  await mkdir(options.root, { recursive: true, mode: 0o700 });
  const unlock = lockWorkspace(options.root);
  const members = new WorkspaceMembers(join(options.root, 'access.sqlite'));
  if (!options.token && members.hasMembers()) {
    members.close(); unlock();
    throw new Error('This workspace has named members. Set DUALSTATE_TOKEN to protect access.');
  }
  const workspace = new Workspace(options.root);
  const jobs = new AnalysisQueue(join(options.root, 'analysis.sqlite'), (job, signal) =>
    workspace.runAnalysis(job.project, job.base, job.revision, signal));
  const checks = new CandidateChecks(join(options.root, 'checks.sqlite'), { profile, required: options.runner?.required });
  const archiveResponses = new Set<string>();
  const events = new WorkspaceEvents();
  const api = Fastify({ logger: false, bodyLimit: 2 * 1024 * 1024, requestTimeout: 30_000 });
  await api.register(rateLimit, { max: requestBudget, timeWindow: '1 minute', cache: 10_000,
    errorResponseBuilder: () => new InputError('Request limit reached. Try again shortly.', 429),
  });
  const since = new Date().toISOString();
  const responses = { success: 0, clientError: 0, serverError: 0 };
  api.decorateRequest('access', null);
  api.addContentTypeParser('application/zip', { parseAs: 'buffer', bodyLimit: MAX_ARCHIVE }, (_request, body, done) => done(null, body));
  api.addHook('preClose', async () => events.close());
  api.addHook('onClose', async () => { try { await jobs.close(); checks.close(); workspace.close(); members.close(); } finally { unlock(); } });
  api.addHook('onRequest', async (request, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff').header('Referrer-Policy', 'no-referrer')
      .header('X-Frame-Options', 'DENY');
    if (options.webRoot) reply.header('Content-Security-Policy', productionCsp);
    if (!request.routeOptions.url?.startsWith('/api/') && !request.url.startsWith('/api/')) return;
    reply.header('Cache-Control', 'no-store');
    if (request.routeOptions.url === '/api/health') return;
    if (!options.token && !loopbackHosts.has(request.hostname)) {
      throw new InputError('Unauthenticated workspace access is restricted to loopback hostnames', 403);
    }
    if (request.headers['sec-fetch-site'] === 'cross-site') throw new InputError('Cross-site API requests are disabled', 403);
    if ((request.routeOptions.config as { runner?: boolean }).runner) {
      const expected = options.runner?.token;
      if (!expected || !timingSafeEqual(digest(request.headers.authorization ?? ''), digest('Bearer ' + expected))) {
        throw new InputError('Candidate runner authentication required', 401);
      }
      return;
    }
    if (options.runner && timingSafeEqual(digest(request.headers.authorization ?? ''), digest('Bearer ' + options.runner.token))) {
      throw new InputError('Runner credentials are restricted to check routes', 403);
    }
    if (!options.token || timingSafeEqual(digest(request.headers.authorization ?? ''), digest('Bearer ' + options.token))) {
      request.access = { actor: adminActor, admin: true, membershipEnabled: Boolean(options.token), roles: {} };
      return;
    }
    const member = members.authenticate(request.headers.authorization);
    if (!member) throw new InputError('Workspace access token required', 401);
    request.access = members.session(member);
    const route = request.routeOptions.url;
    if (request.method === 'GET' && (route === '/api/access/session' || route === '/api/projects' || route === '/api/events')) return;
    const project = (request.params as { project?: string } | undefined)?.project;
    const role = project ? request.access.roles[project] : undefined;
    if (!role) throw new InputError(project ? 'Project not found' : 'Workspace administrator access required', project ? 404 : 403);
    const minimum = request.method === 'GET' || request.method === 'HEAD' ? 'reader'
      : route === '/api/projects/:project/integrations/:report/approve' ? 'maintainer' : 'contributor';
    if (rolePower[role] < rolePower[minimum]) throw new InputError('Your project role cannot perform this action', 403);
  });
  api.addHook('onResponse', async (request, reply) => {
    if (reply.statusCode >= 500) responses.serverError++;
    else if (reply.statusCode >= 400) responses.clientError++;
    else responses.success++;
    if (!['GET', 'HEAD'].includes(request.method) && request.url.startsWith('/api/') && reply.statusCode < 300 &&
        !request.url.endsWith('/impact') && !request.url.includes('/analysis-jobs')) {
      const params = request.params as { project?: string; member?: string } | undefined;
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
  api.get('/api/health', { config: { rateLimit: false } }, async () => ({ status: 'ok' }));
  api.get('/api/events', (request, reply) => {
    const { authorization } = request.headers;
    const admin = request.access?.admin;
    const stream = events.connect(change => {
      if (admin) return true;
      const member = members.authenticate(authorization);
      return Boolean(member && (change.membership === member.id ||
        (change.project && members.canReadProject(member.id, change.project))));
    });
    reply.raw.once('close', () => stream.destroy());
    return reply.type('text/event-stream; charset=utf-8').header('X-Accel-Buffering', 'no').send(stream);
  });
  api.get('/api/operations', async (request): Promise<OperationsStatus> => {
    if (!request.access?.admin) throw new InputError('Workspace administrator access required', 403);
    const disk = await statfs(options.root);
    return { since, responses: { ...responses }, ...workspace.counts(),
      freeBytes: disk.bavail * disk.bsize, analysisJobs: jobs.counts(), candidateChecks: checks.counts(),
      checkProfileConfigured: Boolean(profile), runnerLastSeen: checks.lastSeen() };
  });
  api.get('/api/access/session', request => request.access);
  api.get('/api/projects', request => workspace.list(request.access?.admin ? undefined : new Set(Object.keys(request.access?.roles ?? {}))));
  api.get('/api/projects/:project/members', request => {
    requireAdmin(request.access, Boolean(options.token));
    const { project } = projectParams.parse(request.params);
    workspace.requireProjectAccess(project);
    return members.list(project);
  });
  api.post('/api/projects/:project/members', request => {
    requireAdmin(request.access, Boolean(options.token));
    const { project } = projectParams.parse(request.params);
    workspace.requireProjectAccess(project);
    const { name: label, role } = z.object({ name, role: projectRole }).parse(request.body);
    return members.create(project, label, role);
  });
  api.patch('/api/projects/:project/members/:member', request => {
    requireAdmin(request.access, Boolean(options.token));
    const { project, member } = projectParams.extend({ member: id }).parse(request.params);
    workspace.requireProjectAccess(project);
    return members.setRole(project, member, z.object({ role: projectRole.nullable() }).parse(request.body).role);
  });
  api.post('/api/access/members/:member/rotate', request => {
    requireAdmin(request.access, Boolean(options.token));
    return members.rotate(z.object({ member: id }).parse(request.params).member);
  });
  api.post('/api/projects', request => {
    const body = z.object({ name, files: z.array(z.object({ path, content })).max(2_000).default([]) }).parse(request.body);
    return workspace.create(body.name, body.files);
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
    return workspace.createState(project, name, owner);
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
    return workspace.copyRebase(project, state, preview, name, owner);
  });
  api.get('/api/projects/:project/states/:state/history', request => {
    const { project, state } = stateParams.parse(request.params);
    const { offset, limit } = z.object({
      offset: z.coerce.number().int().min(0).max(10_000).default(0),
      limit: z.coerce.number().int().min(1).max(50).default(15),
    }).parse(request.query);
    return workspace.history(project, state, offset, limit);
  });
  api.get('/api/projects/:project/compare', request => {
    const { project } = projectParams.parse(request.params);
    const { left, right } = z.object({ left: id, right: id }).parse(request.query);
    return workspace.compare(project, left, right);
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
    return workspace.save(project, state, path, content, revision);
  });
  api.post('/api/projects/:project/states/:state/file-operation', request => {
    const { project, state } = stateParams.parse(request.params);
    const operation = fileOperation.parse(request.body);
    return workspace.transform(project, state, operation, operation.preview);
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
  api.get('/api/projects/:project/approvals', request => {
    const { project } = projectParams.parse(request.params);
    const { limit, offset } = z.object({
      limit: z.coerce.number().int().min(1).max(50).default(15),
      offset: z.coerce.number().int().min(0).max(10_000).default(0),
    }).parse(request.query);
    return workspace.approvals(project, limit, offset);
  });
  api.get('/api/projects/:project/integrations', request => workspace.integrations(projectParams.parse(request.params).project));
  api.post('/api/projects/:project/integrations', request => {
    const { project } = projectParams.parse(request.params);
    const { states, selected } = z.object({
      states: z.array(id).min(1).max(12).refine(ids => new Set(ids).size === ids.length),
      selected: z.record(id, z.array(path).min(1).max(100).refine(paths => new Set(paths).size === paths.length)).default({}),
    }).refine(body => Object.keys(body.selected).every(key => body.states.includes(key))).parse(request.body);
    return workspace.preview(project, states, selected);
  });
  api.post('/api/projects/:project/integrations/:report/notes', request => {
    const { project, report } = reportParams.parse(request.params);
    return workspace.note(project, report, z.object({ text: z.string().trim().min(1).max(2_000) }).parse(request.body).text);
  });
  api.get('/api/projects/:project/integrations/:report/diff', request => {
    const { project, report } = reportParams.parse(request.params);
    return workspace.candidatePatch(project, report, z.object({ path }).parse(request.query).path);
  });
  api.post('/api/projects/:project/integrations/:report/resolve', request => {
    const { project, report } = reportParams.parse(request.params);
    const { edits } = z.object({ edits: conflictEdits }).parse(request.body);
    return workspace.resolveIntegration(project, report, edits);
  });
  api.get('/api/projects/:project/integrations/:report/checks', request => {
    const { project, report } = reportParams.parse(request.params);
    workspace.requireIntegration(project, report);
    return checks.status(project, report);
  });
  api.post('/api/projects/:project/integrations/:report/checks', async request => {
    const { project, report } = reportParams.parse(request.params);
    if (!profile) throw new InputError('An isolated check runner is not configured', 503);
    return checks.enqueue(project, report, await workspace.checkCandidate(project, report));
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
      const archive = await workspace.exportCandidate(row.project, row.report, row.revision);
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
    const payload = z.object({ revision, checksum: z.string().regex(/^[0-9a-f]{64}$/).nullable(), outcome: checkOutcome }).strict()
      .parse(request.body);
    return checks.finish(job, lease, payload.revision, payload.checksum, payload.outcome);
  });
  api.post('/api/projects/:project/integrations/:report/approve', request => {
    const { project, report } = reportParams.parse(request.params);
    const { candidate } = z.object({ candidate: revision }).parse(request.body);
    return workspace.approve(project, report, candidate, request.access!.actor, () => {
      if (!request.access?.admin) {
        const member = members.authenticate(request.headers.authorization);
        if (!member || members.session(member).roles[project] !== 'maintainer') {
          throw new InputError('Maintainer approval access is no longer active', 403);
        }
      }
      checks.assertPassed(project, report, candidate);
    });
  });
  if (options.webRoot) await api.register(serveStatic, { root: options.webRoot, index: 'index.html' });
  return api;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.umask(0o077);
  const host = process.env.DUALSTATE_HOST ?? '127.0.0.1';
  const token = process.env.DUALSTATE_TOKEN;
  if ((!['127.0.0.1', '::1'].includes(host) && !token) || (token && token.length < 24)) {
    throw new Error('Set a high-entropy DUALSTATE_TOKEN of at least 24 characters for network access');
  }
  const runnerToken = process.env.DUALSTATE_RUNNER_TOKEN;
  const runnerProfile = process.env.DUALSTATE_CHECK_PROFILE;
  const requireChecks = process.env.DUALSTATE_REQUIRE_CHECKS === '1';
  if ((runnerToken || runnerProfile || requireChecks) && (!runnerToken || !runnerProfile)) {
    throw new Error('Set both DUALSTATE_RUNNER_TOKEN and DUALSTATE_CHECK_PROFILE before enabling candidate checks');
  }
  const api = await createApi({
    requestsPerMinute: Number(process.env.DUALSTATE_REQUESTS_PER_MINUTE ?? 600),
    runner: runnerToken && runnerProfile ? { token: runnerToken, profile: runnerProfile, required: requireChecks } : undefined,
    root: resolve(process.env.DUALSTATE_DATA ?? '../../.dualstate'),
    token, webRoot: process.env.DUALSTATE_WEB_ROOT ? resolve(process.env.DUALSTATE_WEB_ROOT) : undefined,
  });
  const address = await api.listen({ host, port: Number(process.env.DUALSTATE_PORT ?? 3001) });
  console.log('DualState API listening at ' + address);
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => { void api.close(); });
}
