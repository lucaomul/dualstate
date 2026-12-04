import { testIntentSchema } from './test-intents.ts';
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
  workspaceRequiresPeerReview: boolean,
  policyChanged: (org: string) => void,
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
  function channelActor(req: FastifyRequest, org: string) {
    const actor = identity(req);
    orgs.requireMember(org, actor.id);
    return actor;
  }
  api.get(channel, routeOptions, req => {
    const scope = channelParams.parse(req.params);
    return orgs.channels.list(scope, channelActor(req, scope.org), page.parse(req.query).before);
  });
  api.post(channel, routeOptions, req => {
    const scope = channelParams.parse(req.params);
    return orgs.channels.post(scope, channelActor(req, scope.org), null, message.extend({title:name}).parse(req.body));
  });
  api.get(channel + '/:thread', routeOptions, req => {
    const {thread,...scope} = threadParams.parse(req.params);
    return orgs.channels.read(scope, channelActor(req, scope.org), thread, page.parse(req.query).before);
  });
  api.post(channel + '/:thread', routeOptions, req => {
    const {thread,...scope} = threadParams.parse(req.params);
    return orgs.channels.post(scope, channelActor(req, scope.org), thread, message.parse(req.body));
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
  const reviewPolicy = root + '/:org/review-policy';
  api.get(reviewPolicy, routeOptions, req => {
    const { org } = orgParams.parse(req.params);
    orgs.requireMember(org, identity(req).id);
    return { ...orgs.reviewPolicy(org), workspaceRequiresPeerReview };
  });
  api.get(reviewPolicy + '/history', routeOptions, req =>
    orgs.reviewPolicyHistory(orgParams.parse(req.params).org, identity(req).id));
  api.put(reviewPolicy, routeOptions, req => {
    const { org } = orgParams.parse(req.params);
    const input = z.object({ version: z.number().int().nonnegative().safe(), requirePeerReview: z.boolean(), confirm: z.literal(true) })
      .strict().parse(req.body);
    const result = orgs.setReviewPolicy(org, identity(req).id, input.version, input.requirePeerReview);
    if (result.version !== input.version) policyChanged(org);
    return { ...result, workspaceRequiresPeerReview };
  });
  const intentPolicy = root + '/:org/intent-policy';
  api.get(intentPolicy, routeOptions, req => {
    const { org } = orgParams.parse(req.params);
    orgs.requireMember(org, identity(req).id);
    return orgs.intentPolicy(org);
  });
  api.get(intentPolicy + '/history', routeOptions, req =>
    orgs.intentHistory(orgParams.parse(req.params).org, identity(req).id));
  api.put(intentPolicy, routeOptions, req => {
    const { org } = orgParams.parse(req.params);
    const input = z.object({ version: z.number().int().nonnegative().safe(),
      paths: z.array(z.string().trim().min(1).max(240)).max(16), tests: z.array(testIntentSchema).max(16).optional(), confirm: z.literal(true) }).strict().parse(req.body);
    const result = orgs.setIntentPolicy(org, identity(req).id, input.version, input.paths, input.tests);
    if (result.version !== input.version) policyChanged(org);
    return result;
  });
  const transferPath = root + '/:org/ownership';
  const offerParams = orgParams.extend({offer:id});
  function requireDisconnected(org:string) {
    if (installations.status(org).binding) throw new InputError('Disconnect the GitHub installation before changing organization ownership',409);
  }
  api.post(transferPath,routeOptions, req=>{
    const {org}=orgParams.parse(req.params), actor=identity(req).id;
    orgs.owner(org,actor);
    requireDisconnected(org);
    const {recipient}=z.object({recipient:z.string().min(1).max(100)}).strict().parse(req.body);
    return orgs.offerOwnership(org,actor,recipient);
  });
  api.post(transferPath+'/:offer/accept',routeOptions,req=>{
    const {org,offer}=offerParams.parse(req.params), actor=identity(req).id;
    z.object({confirm:z.literal(true)}).strict().parse(req.body);
    if (orgs.detail(org,actor).transfer?.id !== offer) throw new InputError('Ownership offer unavailable',404);
    requireDisconnected(org);
    const result=orgs.acceptOwnership(org,offer,actor);
    invalidate();
    return result;
  });
  api.delete(transferPath+'/:offer',routeOptions,req=>{
    const {org,offer}=offerParams.parse(req.params);
    return orgs.cancelOwnership(org,offer,identity(req).id);
  });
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
    function verify() {
      requireActiveSession(req);
      orgs.owner(org,identity(req).id);
      if (installations.get(org)!==app) throw new InputError('GitHub connection changed',409);
    }
    return { org, app, verify };
  }
  api.get(root + '/:org/github', routeOptions, (req) => {
    const org = manage(req);
    orgs.owner(org, identity(req).id);
    return installations.status(org);
  });
  api.get(root + '/:org/github/repositories', routeOptions, async (req) => {
    const {app,verify}=installation(req);
    const response = await app.repositories(
      z.object({ page: z.coerce.number().int().min(1).max(100).default(1) }).parse(req.query).page,
    );
    verify();
    return response;
  });
  api.get(root + '/:org/github/repositories/:repository/branches', routeOptions, async (req) => {
    const { app,verify } = installation(req);
    const response = await app.branches(
      z.object({ repository: z.coerce.number().int().positive().safe() }).parse(req.params).repository,
      z.object({ page: z.coerce.number().int().min(1).max(100).default(1) }).parse(req.query).page,
    );
    verify();
    return response;
  });
  api.post(root + '/:org/github/import', routeOptions, async (req) => {
    const { org, app,verify } = installation(req);
    const data = z
      .object({ name, repository: z.number().int().positive().safe(), branch: z.string().min(1).max(120) })
      .parse(req.body);
    const source = await app.source(data.repository);
    verify();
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
