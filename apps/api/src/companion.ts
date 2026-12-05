import {CompanionExport} from './companion-export.ts';
import { taskKinds } from './companion-notifications.ts';
import { accountIdentity, personalScope } from './account-store.ts';
import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { CompanionMemory } from '../../../packages/shared/src/companion.ts';
import type { PipSnapshot } from '../../../packages/shared/src/pip.ts';
import type { WorkspaceMembers } from './access.ts';
import { InputError } from './git.ts';
import type { Workspace } from './workspace.ts';
import type { ProjectTimeline } from './project-activity.ts';
import type { SupabaseAuth } from './supabase-auth.ts';
import type { AnalysisQueue } from './jobs.ts';
import { CompanionStore } from './companion-store.ts';
import { CompanionJobs, type WatchGrant } from './companion-jobs.ts';
import type { CandidateChecks } from './checks.ts';

const id = z.uuid(),
  revision = z.string().regex(/^[0-9a-f]{40}$/);
const fields = z.object({
  note: z.string().trim().min(1).max(600),
  source: z.string().trim().min(1).max(180),
  pinned: z.boolean().default(false),
  days: z.union([z.literal(7), z.literal(30), z.literal(90)]).default(30),
  state: id.optional(),
  revision: revision.nullable().default(null),
});
const version = z.number().int().positive();
function owner(req: FastifyRequest) {
  return personalScope(accountIdentity(req.access!.actor.id,req.principal?.kind==='supabase' ? req.principal.identity : undefined));
}
interface Options {
  store: CompanionStore;
  timeline: ProjectTimeline;
  members: WorkspaceMembers;
  workspace: Workspace;
  analysis: AnalysisQueue;
  checks: CandidateChecks;
  taskChanged: (actor: string, effect?: string) => void;
  checkDispatched: (project: string, report: string, revision: string) => void;
  snapshot: (project: string, actor: string) => Promise<PipSnapshot>;
  requireRole: (req: FastifyRequest, project: string, role: 'reader' | 'contributor') => void;
  localToken?: string;
  supabase?: SupabaseAuth;
}
export function companionRoutes(api: FastifyInstance, o: Options) {
  const { store, timeline, members, workspace } = o,
    jobs = new CompanionJobs(store.db);
  const exporter=new CompanionExport(store.db);
  const adminEpoch = createHash('sha256')
    .update('Pip scheduled analysis:' + (o.localToken ?? 'local-loopback'))
    .digest('hex');
  function grant(req: FastifyRequest): WatchGrant {
    const principal = req.principal!,
      actor = req.access!.actor.id;
    const expires = Date.now() + 86_400_000;
    if (principal.kind === 'supabase')
      return {
        kind: principal.kind,
        actor,
        issuer: principal.identity.issuer,
        subject: principal.identity.subject,
        expires: Math.min(expires, principal.identity.expiresAt),
      };
    return {
      kind: principal.kind,
      actor,
      expires,
      epoch: principal.kind === 'local-admin' ? adminEpoch : members.sessionEpoch(actor),
    };
  }
  function taskGrant(req:FastifyRequest,project:string,team?:string){
    const result=grant(req);if(!team)return result;
    if(!members.organizations.teamTaskAccess(project,team,result.actor))throw new InputError('Contributor access through the selected team is required',403);
    result.team=team;
    // Older workers compare these authority fields exactly and therefore reject team-bound grants.
    if(result.kind==='supabase')result.issuer+=':team:'+team;else result.epoch+=':team:'+team;
    return result;
  }
  function allowed(g: WatchGrant, project: string) {
    const suffix=g.team?':team:'+g.team:'';
    if(g.team&&!members.organizations.teamTaskAccess(project,g.team,g.actor))return false;
    if (g.kind === 'local-admin') return !o.supabase && g.epoch === adminEpoch+suffix;
    if (g.kind === 'local-member' && (o.supabase || !o.localToken || members.sessionEpoch(g.actor)+suffix !== g.epoch))
      return false;
    if (g.kind === 'supabase') {
      if (!o.supabase || g.issuer !== o.supabase.issuer+suffix || !g.subject) return false;
      const identity = { issuer: o.supabase.issuer, subject: g.subject, expiresAt: g.expires };
      if (o.supabase.isAdministrator(identity)) return g.actor === 'supabase:' + g.subject;
      if (members.findExternal(identity)?.id !== g.actor) return false;
    }
    const role = members.session({ id: g.actor, name: '' }).roles[project];
    return role === 'maintainer' || role === 'contributor';
  }
  let processing: Promise<void> | undefined;
  let cleanup = 0;
  async function tick() {
    if (Date.now() > cleanup) {
      store.clean();
      jobs.clean();
      cleanup = Date.now() + 3600_000;
    }
    jobs.deliverEvents(allowed, (project, actor, kind) => store.allowsTaskEvent(project,actor,kind), o.taskChanged);
    await store.collect(async (project) => (await o.snapshot(project, '')).findings);
    await jobs.tick(allowed, async (job, signal, check) => {
      if (job.report) {
        const report = job.report;
        if (job.kind === 'candidate_review') {
          return workspace.dispatchCandidateCheck(job.project, report, job.revision, () => {
            check();
            const candidate = workspace.integrationReport(job.project, report);
            const current = o.checks.status(job.project, report).check;
            const result = current?.revision === job.revision ? current : null;
            const notes = candidate.notes.filter(note => note.revision === job.revision).length;
            const reviews = (candidate.reviews ?? []).filter(review => review.revision === job.revision).length;
            return { summary: `${reviews} recorded reviews, ${notes} revision-linked notes, checks ${result?.status ?? 'not recorded'}.`,
              diagnostics: candidate.impact?.diagnostics.slice(0, 20) ?? null, checkId: result?.id };
          });
        }
        const note = (checkId: string) => ({
          summary: 'Check request recorded for this revision. Open the integration to see its result.',
          diagnostics: null, checkId,
        });
        const previous = o.checks.scheduledDispatch(job.id);
        if (previous) return note(previous);
        if (o.checks.profile !== job.profile) throw new InputError('The check runner profile changed', 409);
        return workspace.dispatchCandidateCheck(job.project, report, job.revision, () => {
          check();
          const checkId = o.checks.enqueueScheduled(job.project, report, job.revision, job.id);
          o.checkDispatched(job.project, report, job.revision);
          return note(checkId);
        });
      }
      const target = await workspace.analysisTarget(job.project, job.state);
      if (target.revision !== job.revision) throw new InputError('The selected state changed before analysis', 409);
      check();
      const cached = o.analysis.latest(job.project, job.state, job.revision);
      const report =
        cached?.status === 'complete' && cached.report
          ? cached.report
          : await workspace.runAnalysis(job.project, target.base, job.revision, signal);
      check();
      if ((await workspace.analysisTarget(job.project, job.state)).revision !== job.revision)
        throw new InputError('The state changed during analysis', 409);
      return {
        summary:
          report.changed.length +
          ' changed files, ' +
          report.diagnostics.length +
          ' compiler diagnostics, ' +
          report.unsupported.length +
          ' unsupported paths',
        diagnostics: report.diagnostics.slice(0, 20),
      };
    });
  }
  const timer = setInterval(() => {
    if (!processing)
      processing = tick()
        .catch(() => {
          console.error('Pip worker cycle interrupted');
        })
        .finally(() => {
          processing = undefined;
        });
  }, 500);
  timer.unref();
  api.addHook('preClose', async () => {
    clearInterval(timer);
    jobs.stop();await processing;
  });
  const base = '/api/projects/:project/pip';
  const projectId = (req: FastifyRequest) => z.object({ project: id }).parse(req.params).project;
  function location(req: FastifyRequest, scope: CompanionMemory['scope']) {
    if (scope === 'personal') {
      if (!req.access?.membershipEnabled) throw new InputError('Sign in to store private memories', 409);
      return { space: owner(req), moderate: false };
    }
    if (scope === 'team') {
      const { org, team } = z.object({ org: id, team: id }).parse(req.params);
      if (!members.organizations.isTeamMember(org, team, req.access!.actor.id))
        throw new InputError('Team not found', 404);
      return {
        space: org + '/' + team,
        moderate:
          members.organizations.isOwner(org, req.access!.actor.id) ||
          members.organizations.isAdmin(org, req.access!.actor.id),
      };
    }
    const project = projectId(req);
    workspace.requireProjectAccess(project);
    o.requireRole(req, project, req.method === 'GET' ? 'reader' : 'contributor');
    return { space: project, moderate: req.access!.admin || req.access!.roles[project] === 'maintainer' };
  }
  for (const [scope, path] of [
    ['personal', '/api/pip/memories'],
    ['project', base + '/memories'],
    ['team', '/api/organizations/:org/teams/:team/pip/memories'],
  ] as const) {
    const config = { config: { companionAccount: scope !== 'project' } };
    api.get(path + '/history', config, (req) => store.history(scope, location(req, scope).space));
    api.get(path, config, (req) => {
      const { space, moderate } = location(req, scope);
      return store.memories(scope, space).map((row) => ({
        ...row,
        editable:
          (moderate || row.owner === owner(req)) &&
          (scope !== 'project' || req.access!.admin || req.access!.roles[space] !== 'reader'),
      }));
    });
    async function save(req: FastifyRequest, edit: boolean) {
      const { space, moderate } = location(req, scope);
      const data = (edit ? fields.extend({ version }).strict() : fields.strict()).parse(req.body);
      const memoryId = edit ? z.object({ memory: id }).parse(req.params).memory : undefined;
      const existing = memoryId && store.memories(scope, space).find((row) => row.id === memoryId);
      const preserved = existing && !data.state && existing.revision === data.revision;
      if ((data.revision || data.state) && !preserved) {
        if (scope !== 'project' || !data.revision || !data.state)
          throw new InputError('Select a project state for a revision-linked memory', 422);
        if ((await workspace.analysisTarget(space, data.state)).revision !== data.revision)
          throw new InputError('The source revision changed', 409);
        o.requireRole(req, space, 'contributor');
      }
      return store.save(
        scope,
        space,
        owner(req),
        data,
        edit
          ? {
              id: z.object({ memory: id }).parse(req.params).memory,
              version: z.object({ version }).parse(req.body).version,
              moderate,
            }
          : undefined,
      );
    }
    api.post(path, config, (req) => save(req, false));
    api.put(path + '/:memory', config, (req) => save(req, true));
    api.delete(path + '/:memory', config, (req) => {
      const { space, moderate } = location(req, scope);
      store.remove(
        scope,
        space,
        owner(req),
        z.object({ memory: id }).parse(req.params).memory,
        z.object({ version }).parse(req.body).version,
        moderate,
      );
      return { removed: true };
    });
  }
  api.get(base + '/briefing', (req) => {
    const p = projectId(req);
    workspace.requireProjectAccess(p);
    const briefing = store.briefing(p, owner(req), timeline);
    return { ...briefing, scheduled: jobs.briefing(p, owner(req), briefing.quiet) };
  });
  const preference = { config: { readerPreference: true } };
  api.put(base + '/briefing/acknowledge', preference, (req) => {
    const p = projectId(req);
    workspace.requireProjectAccess(p);
    const { event, activity } = z
      .object({ event: z.number().int().nonnegative(), activity: z.number().int().nonnegative() })
      .parse(req.body);
    store.acknowledge(p, owner(req), event, activity, timeline);
    return { acknowledged: true };
  });
  api.put(base + '/briefing/policy', preference, (req) => {
    const p = projectId(req);
    workspace.requireProjectAccess(p);
    const hour = z.number().int().min(0).max(23);
    const { start, end, snooze } = z
      .object({
        start: hour,
        end: hour,
        snooze: z
          .number()
          .int()
          .min(0)
          .max(Date.now() + 7 * 86_400_000),
      })
      .parse(req.body);
    store.policy(p, owner(req), { start, end, snooze });
    return { start, end, snooze };
  });
  api.get(base+'/task-catalog',req=>{
    const project=projectId(req);o.requireRole(req,project,'reader');
    const role=members.session(req.access!.actor).roles[project],canSchedule=req.access!.admin||role==='maintainer'||role==='contributor';
    return {version:1,tasks:taskKinds.options.map(kind=>({kind,canSchedule:canSchedule&&(kind!=='candidate_check'||!!o.checks.profile),recurrence:kind==='candidate_review'})),teams:members.organizations.taskTeams(project,req.access!.actor.id)};
  });
  api.get(base+'/notifications',req=>store.notifications.get(projectId(req),owner(req)));
  api.put(base+'/notifications',preference,req=>{
    const input=z.object({version:z.number().int().nonnegative(),enabledKinds:z.array(taskKinds).max(3)}).strict().parse(req.body);
    const result=store.notifications.set(projectId(req),owner(req),input.version,input.enabledKinds);o.taskChanged(req.access!.actor.id);return result;
  });
  api.post(base+'/jobs/:job/retry',async req=>{
    const project=projectId(req),job=z.object({job:id}).parse(req.params).job;
    const input=z.object({revision,confirm:z.literal(true)}).strict().parse(req.body);
    o.requireRole(req,project,'contributor');const target=jobs.retryTarget(project,owner(req),job);
    if(target.revision!==input.revision)throw new InputError('Task revision changed',409);
    const retry=()=>{o.requireRole(req,project,'contributor');return jobs.retry(project,owner(req),job,input.revision,taskGrant(req,project,target.team));};
    if(target.report)return workspace.dispatchCandidateCheck(project,target.report,input.revision,retry);
    if((await workspace.analysisTarget(project,target.state)).revision!==input.revision)throw new InputError('Source revision changed',409);
    return retry();
  });
  api.post(base+'/jobs/series/:series',req=>{
    const project=projectId(req);o.requireRole(req,project,'contributor');
    const input=z.object({revision,action:z.enum(['pause','resume','cancel']),confirm:z.literal(true)}).strict().parse(req.body);
    return jobs.controlSeries(project,owner(req),z.object({series:id}).parse(req.params).series,input.revision,input.action,g=>allowed(g,project));
  });
  api.get(base+'/jobs/results/export',req=>{
    const project=projectId(req);o.requireRole(req,project,'reader');
    const page=exporter.page(project,owner(req),req.query,true);
    o.requireRole(req,project,'reader');
    return page;
  });
  api.get(base+'/jobs/export',req=>{
    const project=projectId(req);o.requireRole(req,project,'reader');
    const identity=owner(req),page=exporter.page(project,identity,req.query);
    o.requireRole(req,project,'reader');
    return {...page,preferences:{notifications:store.notifications.get(project,identity),briefing:store.db.prepare('SELECT start,end,snooze FROM inbox WHERE project=? AND actor=?').get(project,identity)??{start:0,end:0,snooze:0}}};
  });
  api.get(base + '/jobs', (req) => jobs.list(projectId(req), owner(req)));
  api.get(base + '/jobs/:job/history', (req) =>
    jobs.history(projectId(req), owner(req), z.object({ job: id }).parse(req.params).job),
  );
  api.post(base + '/jobs', async (req) => {
    const p = projectId(req);
    const data = z
      .object({ state: id, revision, team:id.optional(), delaySeconds: z.number().int().min(0).max(86_399).default(0), requestKey: id.optional() })
      .strict()
      .parse(req.body);
    if ((await workspace.analysisTarget(p, data.state)).revision !== data.revision)
      throw new InputError('The selected revision changed', 409);
    o.requireRole(req, p, 'contributor');
    return jobs.schedule(p, owner(req), data.state, data.revision, Date.now() + data.delaySeconds * 1000, taskGrant(req,p,data.team), undefined, data.requestKey);
  });
  for (const kind of ['candidate_check', 'candidate_review'] as const) {
    api.post(base + '/jobs/' + kind.replace('_', '-'), async req => {
      const project = projectId(req);
      const { report, revision: candidate, delaySeconds, requestKey, recurrence,team } = z.object({
        team:id.optional(),
        recurrence: kind === 'candidate_review'
          ? z.object({ occurrences: z.number().int().min(2).max(8), intervalSeconds: z.number().int().min(60).max(86400) }).strict().optional()
          : z.never().optional(),
        report: id, revision, delaySeconds: z.number().int().min(0).max(86_399).default(0), requestKey: id.optional(),
      }).strict().parse(req.body);
      const profile = o.checks.profile;
      if (kind === 'candidate_check' && !profile) throw new InputError('An isolated check runner is not configured', 503);
      return workspace.dispatchCandidateCheck(project, report, candidate, () => {
        o.requireRole(req, project, 'contributor');
        return jobs.schedule(project, owner(req), '', candidate, Date.now() + delaySeconds * 1000, taskGrant(req,project,team),
          kind === 'candidate_check' ? { report, profile } : { report, kind }, requestKey, recurrence);
      });
    });
  }
  api.patch(base + '/jobs/:job', req => {
    const project = projectId(req);
    o.requireRole(req, project, 'contributor');
    const { paused } = z.object({ paused: z.boolean() }).strict().parse(req.body);
    jobs.pause(project, owner(req), z.object({ job: id }).parse(req.params).job, paused);
    return { paused };
  });
  api.put(base + '/jobs/:job/acknowledge', preference, req => {
    jobs.acknowledge(projectId(req), owner(req), z.object({ job: id }).parse(req.params).job);
    return { acknowledged: true };
  });
  api.delete(base + '/jobs/:job', preference, (req) => {
    jobs.cancel(projectId(req), owner(req), z.object({ job: id }).parse(req.params).job);
    return { cancelled: true };
  });
}
