import { readFile, stat } from 'node:fs/promises';
import { z } from 'zod';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { DeploymentStatus, ExternalDeployment } from '../../../packages/shared/src/deployment-status.ts';
import { InputError } from './git.ts';
import { previewPaths, previewTarget } from './preview-target.ts';
import type { Workspace } from './workspace.ts';

const digest = z.string().regex(/^[0-9a-f]{40}$/);
const tokenShape = z.string().regex(/^[a-zA-Z0-9_.-]{16,220}$/);
const binding = z.object({
  project: z.uuid(), team: z.string().regex(/^team_[a-zA-Z0-9_-]{3,100}$/),
  vercelProject: z.string().regex(/^prj_[a-zA-Z0-9_-]{3,100}$/),
}).strict();
const storedBindings = z.array(binding.extend({ tokenEnv: z.string().regex(/^[A-Z_][A-Z_0-9]{0,78}$/) })).max(100);
export type VercelBinding = z.infer<typeof binding> & { token: string };

export async function readVercelBindings(env: NodeJS.ProcessEnv) {
  const path = env.DUALSTATE_VERCEL_BINDINGS_FILE;
  if (!path) return undefined;
  try {
    if ((await stat(path)).size > 64 * 1024) throw new Error('size');
    return storedBindings.parse(JSON.parse(await readFile(path, 'utf8'))).map(({ tokenEnv, ...value }) =>
      ({ ...value, token: tokenShape.parse(env[tokenEnv]) }));
  } catch { throw new Error('Configure project-scoped Vercel bindings and server-side tokens'); }
}

const list = z.object({
  deployments: z.array(z.object({
    uid: z.string().regex(/^dpl_[a-zA-Z0-9_-]{3,100}$/),
    projectId: z.string(), team: z.object({ id: z.string() }),
    readyState: z.string().max(80), target: z.string().max(80).nullish(),
    created: z.number().int().nonnegative().max(8_640_000_000_000_000), url: z.string().max(253).nullish(),
    gitSource: z.object({ sha: z.string().optional() }).nullish(),
    meta: z.object({ githubCommitSha: z.string().optional(), gitlabCommitSha: z.string().optional(),
      bitbucketCommitSha: z.string().optional(), cursorOriginCommitSha: z.string().optional(), gitCommitSha: z.string().optional() }).optional(),
  })).max(20),
  pagination: z.object({ next: z.number().nullable() }),
});

const states = new Set(['initializing', 'queued', 'building', 'ready', 'canceled', 'error', 'blocked', 'deleted']);
const empty = (revision: string): DeploymentStatus => ({ configured: false, revision, observedAt: null, truncated: false, deployments: [] });

async function boundedResponse(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) throw new InputError('Vercel returned no deployment data', 502);
  const decoder = new TextDecoder();
  let text = '', length = 0;
  try {
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      length += chunk.value.byteLength;
      if (length > 512 * 1024) throw new Error('size');
      text += decoder.decode(chunk.value, { stream: true });
    }
    return JSON.parse(text + decoder.decode()) as unknown;
  } catch {
    await reader.cancel().catch(() => undefined);
    throw new InputError('Vercel returned invalid deployment data', 502);
  } finally { reader.releaseLock(); }
}

export class VercelDeployments {
  private projects = new Map<string, VercelBinding>();
  private cache = new Map<string, { expires: number; status: DeploymentStatus }>();
  private inflight = new Map<string, Promise<DeploymentStatus>>();
  private transport: typeof fetch;
  constructor(bindings: readonly VercelBinding[], transport = fetch) {
    this.transport = transport;
    const remote = new Set<string>();
    for (const entry of bindings) {
      const result = binding.extend({ token: tokenShape }).safeParse(entry);
      const key = entry.team + ':' + entry.vercelProject;
      if (!result.success || remote.has(key) || this.projects.has(entry.project))
        throw new Error('A Vercel project binding must be exclusive and valid');
      this.projects.set(entry.project, result.data);
      remote.add(key);
    }
  }
  configured(project: string) { return this.projects.has(project); }

  async status(project: string, revision: string) {
    const config = this.projects.get(project);
    if (!config) return empty(revision);
    const key = project + ':' + revision;
    const cached = this.cache.get(key);
    if (cached && cached.expires > Date.now()) return cached.status;
    const checking = this.inflight.get(key);
    if (checking) return checking;
    if (this.inflight.size >= 8) throw new InputError('Deployment status is busy. Retry shortly.', 429);
    const fetch = this.read(config, revision).then(status => {
      if (this.cache.size >= 100) this.cache.delete(this.cache.keys().next().value!);
      this.cache.set(key, { expires: Date.now() + 15_000, status });
      return status;
    }).finally(() => this.inflight.delete(key));
    this.inflight.set(key, fetch);
    return fetch;
  }

  private async read(config: VercelBinding, revision: string): Promise<DeploymentStatus> {
    const query = new URLSearchParams({ teamId: config.team, projectId: config.vercelProject, sha: revision, limit: '20' });
    const response = await this.transport('https://api.vercel.com/v7/deployments?' + query, {
      headers: { Authorization: 'Bearer ' + config.token, Accept: 'application/json' },
      redirect: 'error', signal: AbortSignal.timeout(6000),
    }).catch(() => { throw new InputError('Vercel deployment status is unavailable', 502); });
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 401 || response.status === 403 || response.status === 404)
        throw new InputError('Vercel access is unavailable for this project', 403);
      throw new InputError('Vercel deployment status is unavailable', response.status === 429 ? 429 : 502);
    }
    const value = list.safeParse(await boundedResponse(response));
    if (!value.success || value.data.deployments.some(item => item.projectId !== config.vercelProject || item.team.id !== config.team))
      throw new InputError('Could not verify the Vercel deployment scope', 502);

    const deployments = value.data.deployments.flatMap(item => {
      const sourced = item.gitSource?.sha ?? item.meta?.githubCommitSha ?? item.meta?.gitlabCommitSha ??
        item.meta?.bitbucketCommitSha ?? item.meta?.cursorOriginCommitSha ?? item.meta?.gitCommitSha;
      if (sourced !== revision) return [];
      const current = item.readyState.toLowerCase();
      const state = states.has(current) ? current as ExternalDeployment['state'] : 'unknown';
      const url = state === 'ready' && item.url && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.vercel\.app$/.test(item.url)
        ? 'https://' + item.url : null;
      return [{ id: item.uid, revision, state, environment: item.target ?? null, url, createdAt: new Date(item.created).toISOString() }];
    });
    return { configured: true, revision, observedAt: new Date().toISOString(), truncated: value.data.pagination.next !== null, deployments };
  }
}

export function registerVercel(api: FastifyInstance, workspace: Workspace, vercel: VercelDeployments,
  authorize: (request: FastifyRequest, project: string) => void) {
  api.get('/api/projects/:project/vercel/capabilities', request => {
    const { project } = z.object({ project: z.uuid() }).parse(request.params);
    workspace.requireProjectAccess(project);
    authorize(request, project);
    return { configured: vercel.configured(project) };
  });
  for (const route of previewPaths) {
    api.get('/api/projects/:project' + route + '/vercel/deployments', async request => {
      const target = previewTarget(request.params);
      const { revision } = z.object({ revision: digest }).parse(request.query);
      await workspace.previewRevision(target.project, target.ref, revision);
      authorize(request, target.project);
      const result = await vercel.status(target.project, revision);
      await workspace.previewRevision(target.project, target.ref, revision);
      authorize(request, target.project);
      return result;
    });
  }
}
