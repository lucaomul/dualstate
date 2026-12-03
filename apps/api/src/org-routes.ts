import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { WorkspaceMembers } from './access.ts';
import type { GitHubConnections } from './github-connect.ts';
import { InputError } from './git.ts';
import type { Workspace } from './workspace.ts';

const id = z.uuid(),
  name = z.string().trim().min(1).max(80);
const orgParams = z.object({ org: id });
const routeOptions = { config: { organization: true } };
export function organizationRoutes(
  api: FastifyInstance,
  members: WorkspaceMembers,
  workspace: Workspace,
  invalidate: (actor?: string, project?: string) => void,
  requireActiveSession: (req: FastifyRequest) => void,
  installations: GitHubConnections,
) {
  const orgs = members.organizations;
  const root = '/api/organizations';
  function identity(req: FastifyRequest) {
    if (!req.access?.membershipEnabled) throw new InputError('Sign in to manage organizations', 403);
    return req.access.actor;
  }
  function account(req: FastifyRequest, label: string) {
    const actor = identity(req);
    return !req.access!.admin && req.principal?.kind === 'supabase'
      ? members.organizationAccount(req.principal.identity, label)
      : actor;
  }
  function manage(req: FastifyRequest) {
    const { org } = orgParams.parse(req.params);
    orgs.manage(org, identity(req).id);
    return org;
  }
  const channel = root + '/:org/channels/:channel/threads';
  const channelParams = orgParams.extend({ channel: z.union([id, z.literal('general')]) });
  const sequence = z.coerce.number().int().positive().safe();
  const threadParams = channelParams.extend({ thread: sequence });
  const page = z.object({ before: sequence.default(Number.MAX_SAFE_INTEGER) });
  const message = z.object({ nonce: id, text: z.string().trim().min(1).max(4000), mention: z.string().min(1).max(100).optional() }).strict();
  api.get(channel, routeOptions, req => orgs.channels.list(channelParams.parse(req.params), identity(req), page.parse(req.query).before));
  api.post(channel, routeOptions, req => orgs.channels.post(channelParams.parse(req.params), identity(req), null, message.extend({title:name}).parse(req.body)));
  api.get(channel + '/:thread', routeOptions, req => {
    const {thread,...scope} = threadParams.parse(req.params);
    return orgs.channels.read(scope, identity(req), thread, page.parse(req.query).before);
  });
  api.post(channel + '/:thread', routeOptions, req => {
    const {thread,...scope} = threadParams.parse(req.params);
    return orgs.channels.post(scope, identity(req), thread, message.parse(req.body));
  });
  api.get(root, routeOptions, (req) => orgs.list(identity(req).id));
  api.post(root, routeOptions, (req) => {
    const data = z.object({ name, displayName: name.default('Workspace member') }).parse(req.body);
    return orgs.create(data.name, account(req, data.displayName));
  });
  api.post(root + '/join', routeOptions, (req) => {
    const data = z
      .object({ code: z.string().regex(/^[A-Za-z0-9_-]{43}$/), displayName: name.default('Workspace member') })
      .parse(req.body);
    return orgs.join(data.code, () => account(req, data.displayName));
  });
  api.get(root + '/:org', routeOptions, (req) => orgs.detail(orgParams.parse(req.params).org, identity(req).id));
  api.post(root + '/:org/invitations', routeOptions, (req) => orgs.invite(manage(req)));
  api.delete(root + '/:org/invitations/:invite', routeOptions, (req) => {
    orgs.revoke(manage(req), z.object({ invite: id }).parse(req.params).invite);
    return { revoked: true };
  });
  api.put(root + '/:org/members/:actor/administrator', routeOptions, (req) => {
    const { org, actor } = orgParams.extend({ actor: z.string().min(1).max(100) }).parse(req.params);
    orgs.owner(org, identity(req).id);
    const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body);
    orgs.delegate(org, actor, enabled);
    invalidate();
    return { enabled };
  });
  api.delete(root + '/:org/members/:actor', routeOptions, (req) => {
    const { actor } = z.object({ actor: z.string().max(100) }).parse(req.params);
    const org = manage(req);
    if (orgs.isAdmin(org, actor)) orgs.owner(org, identity(req).id);
    orgs.remove(org, actor);
    invalidate(actor);
    return { removed: true };
  });
  api.post(root + '/:org/teams', routeOptions, (req) =>
    orgs.team(manage(req), z.object({ name }).parse(req.body).name),
  );
  api.put(root + '/:org/teams/:team/members', routeOptions, (req) => {
    const { team } = z.object({ team: id }).parse(req.params);
    const { actor, enabled } = z.object({ actor: z.string().max(100), enabled: z.boolean() }).parse(req.body);
    const org = manage(req);
    orgs.assign(org, team, actor, enabled);
    if (!enabled) for (const project of orgs.teamProjects(org, team)) invalidate(actor, project);
    if (enabled) invalidate();
    return { enabled };
  });
  function installation(req: FastifyRequest) {
    const org = manage(req),
      app = installations?.get(org);
    orgs.owner(org, identity(req).id);
    if (!app) throw new InputError('No GitHub installation is configured for this organization', 409);
    return { org, app };
  }
  api.get(root + '/:org/github', routeOptions, (req) => {
    const org = manage(req);
    orgs.owner(org, identity(req).id);
    return installations.status(org);
  });
  api.get(root + '/:org/github/repositories', routeOptions, async (req) => {
    const response = await installation(req).app.repositories(
      z.object({ page: z.coerce.number().int().min(1).max(100).default(1) }).parse(req.query).page,
    );
    requireActiveSession(req);
    return response;
  });
  api.get(root + '/:org/github/repositories/:repository/branches', routeOptions, async (req) => {
    const { app } = installation(req);
    const response = await app.branches(
      z.object({ repository: z.coerce.number().int().positive().safe() }).parse(req.params).repository,
      z.object({ page: z.coerce.number().int().min(1).max(100).default(1) }).parse(req.query).page,
    );
    requireActiveSession(req);
    return response;
  });
  api.post(root + '/:org/github/import', routeOptions, async (req) => {
    const { org, app } = installation(req);
    const data = z
      .object({ name, repository: z.number().int().positive().safe(), branch: z.string().min(1).max(120) })
      .parse(req.body);
    const source = await app.source(data.repository);
    requireActiveSession(req);
    const project = orgs.reserve(org, data.name);
    try {
      return await workspace.importGit(
        data.name,
        source.url,
        data.branch,
        { installation: app.installationId, repository: source.id, credential: source.credential },
        project,
      );
    } catch (issue) {
      if (!workspace.projectIds().has(project)) orgs.release(project);
      throw issue;
    }
  });
  api.post(root + '/:org/projects', routeOptions, async (req) => {
    const org = manage(req);
    const input = z.object({ name }).parse(req.body);
    const project = orgs.reserve(org, input.name);
    try {
      return await workspace.create(input.name, [], project);
    } catch (error) {
      if (!workspace.projectIds().has(project)) orgs.release(project);
      throw error;
    }
  });
  api.put(root + '/:org/teams/:team/projects/:project', routeOptions, (req) => {
    const { team, project } = z.object({ team: id, project: id }).parse(req.params);
    const { role } = z.object({ role: z.enum(['reader', 'contributor', 'maintainer']).nullable() }).parse(req.body);
    const org = manage(req);
    orgs.grant(org, team, project, role);
    for (const member of orgs.detail(org, identity(req).id).assignments)
      if (member.team === team) invalidate(String(member.actor), project);
    return { role };
  });
}
