import Fastify from 'fastify';
import serveStatic from '@fastify/static';
import { createHash, timingSafeEqual } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { Workspace } from './workspace.ts';
import { AnalysisQueue } from './jobs.ts';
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
const stateDetails = z.object({ name, owner: name });
const digest = (value: string) => createHash('sha256').update(value).digest();

export async function createApi(options: { root: string; token?: string; webRoot?: string }) {
  await mkdir(options.root, { recursive: true, mode: 0o700 });
  const workspace = new Workspace(options.root);
  const jobs = new AnalysisQueue(join(options.root, 'analysis.sqlite'), (job, signal) =>
    workspace.runAnalysis(job.project, job.base, job.revision, signal));
  const events = new WorkspaceEvents();
  const api = Fastify({ logger: false, bodyLimit: 2 * 1024 * 1024, requestTimeout: 30_000 });
  api.addContentTypeParser('application/zip', { parseAs: 'buffer', bodyLimit: MAX_ARCHIVE }, (_request, body, done) => done(null, body));
  api.addHook('preClose', async () => events.close());
  api.addHook('onClose', async () => { await jobs.close(); workspace.close(); });
  api.addHook('onRequest', async (request, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff').header('Referrer-Policy', 'no-referrer')
      .header('X-Frame-Options', 'DENY');
    if (!request.url.startsWith('/api/')) return;
    reply.header('Cache-Control', 'no-store');
    if (request.url === '/api/health') return;
    if (request.headers['sec-fetch-site'] === 'cross-site') throw new InputError('Cross-site API requests are disabled', 403);
    if (options.token && !timingSafeEqual(digest(request.headers.authorization ?? ''), digest('Bearer ' + options.token))) {
      throw new InputError('Workspace access token required', 401);
    }
  });
  api.addHook('onResponse', async (request, reply) => {
    if (request.method !== 'GET' && request.url.startsWith('/api/') && reply.statusCode < 300 &&
        !request.url.endsWith('/impact') && !request.url.includes('/analysis-jobs')) events.publish();
  });
  api.setErrorHandler((error: unknown, _request, reply) => {
    if (error instanceof z.ZodError) return reply.code(400).send({ message: 'Invalid input', issues: error.issues });
    if (error instanceof InputError) return reply.code(error.statusCode).send({ message: error.message });
    const status = (error as { statusCode?: number }).statusCode;
    if (status && status >= 400 && status < 500) return reply.code(status).send({ message: 'Request could not be processed' });
    console.error('DualState request failed', error instanceof Error ? error.name : 'UnknownError');
    return reply.code(500).send({ message: 'Workspace operation failed' });
  });
  api.get('/api/health', async () => ({ status: 'ok' }));
  api.get('/api/events', (_request, reply) => {
    const stream = events.connect();
    reply.raw.once('close', () => stream.destroy());
    return reply.type('text/event-stream; charset=utf-8').header('X-Accel-Buffering', 'no').send(stream);
  });
  api.get('/api/projects', () => workspace.list());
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
    const { edits } = z.object({ edits: z.array(z.union([
      z.object({ path, content }).strict(),
      z.object({ path, use: z.enum(['candidate', 'incoming', 'delete']) }).strict(),
    ])).min(1).max(12) }).parse(request.body);
    return workspace.resolveIntegration(project, report, edits);
  });
  api.post('/api/projects/:project/integrations/:report/approve', request => {
    const { project, report } = reportParams.parse(request.params);
    return workspace.approve(project, report, z.object({ candidate: revision }).parse(request.body).candidate);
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
  const api = await createApi({
    root: resolve(process.env.DUALSTATE_DATA ?? '../../.dualstate'),
    token, webRoot: process.env.DUALSTATE_WEB_ROOT ? resolve(process.env.DUALSTATE_WEB_ROOT) : undefined,
  });
  const address = await api.listen({ host, port: Number(process.env.DUALSTATE_PORT ?? 3001) });
  console.log('DualState API listening at ' + address);
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => { void api.close(); });
}
