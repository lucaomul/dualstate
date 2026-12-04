import { randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { InputError, MAX_FILE, sourcePath } from './git.ts';
import type { Workspace } from './workspace.ts';

const scope = z.object({ project: z.uuid(), state: z.uuid() });
const revision = z.string().regex(/^[a-f0-9]{40}$/);
const path = z.string().min(1).max(240).transform(sourcePath);
const tools = z.enum(['read_source', 'list_selected_paths']);
type Grant = { actor: string; project: string; state: string; revision: string; paths: string[];
  tools: z.infer<typeof tools>[]; expires: number; remaining: number };

/** Ephemeral human-issued capabilities. Restart invalidates all grants; repository text cannot issue one. */
export function agentToolRoutes(api: FastifyInstance, workspace: Workspace,
  verify: (req: FastifyRequest, project: string, minimum: 'reader') => void,
  now: () => number = Date.now) {
  const grants = new Map<string, Grant>();
  const root = '/api/projects/:project/states/:state/agent-tools';
  const route = { config: { readerPreference: true } };
  function prune() { for (const [id, grant] of grants) if (grant.expires <= now()) grants.delete(id); }
  async function current(req: FastifyRequest, project: string, state: string, selected: string) {
    verify(req, project, 'reader');
    if (await workspace.sourceRevision(project, state) !== selected) throw new InputError('Agent tool revision is stale', 409);
    verify(req, project, 'reader');
  }
  api.get(root, req => {
    const { project } = scope.parse(req.params);
    verify(req, project, 'reader');
    return { version: 1, tools: tools.options, maxCalls: 8, maxDurationSeconds: 300, maxOutputBytes: MAX_FILE,
      writes: false, grantRequired: true };
  });
  api.post(root + '/grants', route, async req => {
    const { project, state } = scope.parse(req.params);
    const input = z.object({ revision, paths: z.array(path).min(1).max(12), tools: z.array(tools).min(1).max(2),
      calls: z.number().int().min(1).max(8).default(4), confirm: z.literal(true) }).strict().parse(req.body);
    await current(req, project, state, input.revision);
    prune();
    const actor = req.access!.actor.id;
    if (grants.size >= 1024 || [...grants.values()].filter(g => g.actor === actor).length >= 12)
      throw new InputError('Too many active agent tool grants', 429);
    const token = randomBytes(32).toString('base64url');
    const grant: Grant = { actor, project, state, revision: input.revision, paths: [...new Set(input.paths)],
      tools: [...new Set(input.tools)], expires: now() + 300_000, remaining: input.calls };
    grants.set(token, grant);
    return { token, revision: grant.revision, expires: grant.expires, remaining: grant.remaining };
  });
  function authorized(req: FastifyRequest, token: string) {
    prune();
    const { project, state } = scope.parse(req.params);
    verify(req, project, 'reader');
    const grant = grants.get(token);
    if (!grant || grant.actor !== req.access!.actor.id || grant.project !== project || grant.state !== state)
      throw new InputError('Agent tool grant is unavailable', 404);
    return grant;
  }
  api.post(root + '/revoke', route, req => {
    const { token } = z.object({ token: z.string().length(43) }).strict().parse(req.body);
    authorized(req, token);
    grants.delete(token);
    return { revoked: true };
  });
  api.post(root + '/execute', route, async req => {
    const input = z.object({ token: z.string().length(43), tool: tools, path: path.optional() }).strict().parse(req.body);
    const grant = authorized(req, input.token);
    if (!grant.tools.includes(input.tool) || (input.tool === 'read_source' && (!input.path || !grant.paths.includes(input.path))))
      throw new InputError('Agent tool action is outside the explicit grant', 403);
    if (grant.remaining <= 0) throw new InputError('Agent tool call budget exhausted', 429);
    // Reserve before yielding so concurrent requests cannot exceed the human-selected budget.
    grant.remaining--;
    const check = () => {
      authorized(req, input.token);
      return current(req, grant.project, grant.state, grant.revision).then(() => { authorized(req, input.token); });
    };
    await check();
    const result = input.tool === 'read_source'
      ? await workspace.file(grant.project, grant.state, input.path!) : { paths: grant.paths };
    if ('revision' in result && result.revision !== grant.revision) throw new InputError('Agent tool revision is stale', 409);
    if ('content' in result && Buffer.byteLength(result.content) > MAX_FILE) throw new InputError('Agent tool output exceeds its limit', 413);
    await check();
    return { tool: input.tool, revision: grant.revision, result, remaining: grant.remaining };
  });
  api.addHook('onClose', async () => { grants.clear(); });
}
