import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { previewPaths, previewTarget, type PreviewRef } from './preview-target.ts';
import { InputError } from './git.ts';
import type { ProjectRole } from '../../../packages/shared/src/index.ts';
import type { Workspace } from './workspace.ts';
import type { PreviewBroker } from './react-preview.ts';

const rev = z.string().regex(/^[a-f0-9]{40}$/);
const verb = (action: string) => z.object({ action: z.literal(action) });
const input = z.discriminatedUnion('action', [
  verb('frame'),
  verb('refresh'),
  z.object({ action: z.literal('inspect'), x: z.number().int().min(0).max(1440), y: z.number().int().min(0).max(900) }),
  z.object({ action: z.literal('click'), x: z.number().int().min(0).max(1440), y: z.number().int().min(0).max(900) }),
  z.object({
    action: z.literal('key'),
    key: z.enum(['Tab', 'Enter', 'Space', 'Backspace', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Escape']),
  }),
  z.object({ action: z.literal('text'), text: z.string().min(1).max(240) }),
  z.object({ action: z.literal('scroll'), dy: z.number().int().min(-900).max(900) }),
  z.object({
    action: z.literal('resize'),
    width: z.number().int().min(320).max(1440),
    height: z.number().int().min(240).max(900),
  }),
]);
const location = z.object({
  path: z.string().min(1).max(240),
  tag: z.string().max(80),
  line: z.number().int().positive().max(262144),
  oid: rev,
});
const frame = z.object({
  revision: rev,
  location: location.nullable(),
  update: z.enum(['initial', 'reload', 'vite-hmr']),
  width: z.number().int().min(320).max(1440),
  height: z.number().int().min(240).max(900),
  image: z
    .string()
    .max(720000)
    .regex(/^\/9j\/[A-Za-z0-9+/=]+$/),
  diagnostics: z.array(z.string().max(600)).max(10),
  text: z.string().max(1500),
});

const brokerFailure = z.object({
  code: z.enum(['missing_entry', 'missing_profile', 'startup_failed', 'update_failed', 'action_failed', 'operation_timeout', 'busy']),
});
const messages: Record<z.infer<typeof brokerFailure>['code'], string> = {
  missing_profile: 'This deployment is missing the operator-approved framework preview image.',
  missing_entry: 'This revision has no supported HTML entry or default React App.',
  startup_failed: 'The isolated browser could not start this revision. Check the preview requirements and try again.',
  update_failed: 'The isolated browser could not update to this revision. Start a fresh preview to retry.',
  action_failed: 'The isolated browser could not complete the action.',
  operation_timeout: 'The isolated preview timed out. Start a fresh preview to retry.',
  busy: 'The isolated preview is processing another action.',
};

type Session = {
  project: string;
  actor: string;
  ref: PreviewRef;
  syncing?: boolean;
  revision: string;
  remote?: string;
  expires: number;
  verify: () => void;
};
const maxLiveSessions = 2;
export function livePreviewRoutes(
  api: FastifyInstance,
  workspace: Workspace,
  broker: PreviewBroker | undefined,
  authorize: (req: FastifyRequest, p: string, r: ProjectRole) => void,
  budget: (project: string) => { limit: number; organization?: string } | undefined,
) {
  const sessions = new Map<string, Session>();
  const counters = { capacityRejected: 0, brokerUnavailable: 0, cleanupFailures: 0 };
  async function remote(path: string, method: string, body?: Uint8Array<ArrayBuffer> | object) {
    if (!broker) throw new InputError('Isolated live browser is unavailable', 503);
    const binary = body instanceof Uint8Array;
    const res = await fetch('http://127.0.0.1:' + broker.port + '/sessions' + path, {
      method,
      headers: {
        Authorization: 'Bearer ' + broker.token,
        'Content-Type': binary ? 'application/octet-stream' : 'application/json',
      },
      body: binary ? body : body && JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(35000),
    }).catch(() => {
      counters.brokerUnavailable++;
      throw new InputError('Live browser worker is unavailable', 503);
    });
    if (!res.ok) {
      if (res.status === 404) throw new InputError('Live browser expired. Start a new session.', 404);
      if (res.status === 429) {
        counters.capacityRejected++;
        throw new InputError('Live browser capacity reached.', 429);
      }
      const failure = brokerFailure.safeParse(await res.json().catch(() => undefined));
      throw new InputError(failure.success ? messages[failure.data.code] : 'Browser build or action failed', res.status);
    }
    return res.json();
  }
  async function stop(id: string) {
    const s = sessions.get(id);
    sessions.delete(id);
    if (s?.remote) await cleanup(s.remote);
  }
  async function cleanup(id: string) {
    try { await remote('/' + id, 'DELETE'); }
    catch (error) {
      if (!(error instanceof InputError) || error.statusCode !== 404) counters.cleanupFailures++;
    }
  }
  const sweep = setInterval(() => {
    for (const [id, s] of sessions) {
      try {
        s.verify();
        if (Date.now() >= s.expires) void stop(id);
      } catch {
        void stop(id);
      }
    }
  }, 1000).unref();
  api.addHook('onClose', async () => {
    clearInterval(sweep);
    await Promise.allSettled([...sessions.keys()].map(stop));
  });
  const base = '/api/projects/:project';
  for (const path of previewPaths)
    api.post(base + path + '/live-preview', async (req) => {
      if (!broker) throw new InputError('Isolated live browser is unavailable', 503);
      const p = previewTarget(req.params),
        { revision } = z.object({ revision: rev }).parse(req.body),
        actor = req.access!.actor.id;
      if (sessions.size >= maxLiveSessions) {
        counters.capacityRejected++;
        throw new InputError('Stop an existing live browser first', 429);
      }
      const id = randomUUID(),
        ref = p.ref;
      const s: Session = {
        project: p.project,
        actor,
        ref,
        revision,
        expires: Date.now() + 180000,
        verify: () => authorize(req, p.project, 'contributor'),
      };
      sessions.set(id, s);
      try {
        s.verify();
        const beforeExport = budget(p.project);
        if (beforeExport) workspace.previewStartBudget.check(p.project, beforeExport.organization, beforeExport.limit);
        const archive = await workspace.previewArchive(p.project, ref, revision);
        s.verify();
        const beforeDispatch = budget(p.project);
        if (beforeDispatch) workspace.previewStartBudget.admit(p.project, beforeDispatch.organization, beforeDispatch.limit);
        const result = await remote('?revision=' + revision, 'POST', new Uint8Array(archive));
        // Capture the broker allocation before inspecting its frame so malformed output is reclaimable.
        const allocation = z.object({ id:z.uuid() }).safeParse(result);
        if (!allocation.success) throw new InputError('Live worker returned an invalid session',502);
        s.remote = allocation.data.id;
        if (!sessions.has(id)) {
          await cleanup(s.remote);
          throw new InputError('Session ended', 409);
        }
        const started = z.object({expires:z.number().int().positive(),frame}).safeParse(result);
        if (!started.success) throw new InputError('Live worker returned an invalid initial frame',502);
        const data = started.data;
        s.expires = Math.min(s.expires, data.expires);
        if (data.frame.revision !== revision) throw new InputError('Browser revision mismatch', 409);
        await workspace.previewRevision(p.project, ref, revision);
        if (!sessions.has(id) || Date.now() >= s.expires) throw new InputError('Session ended', 409);
        s.verify();
        return { id, expires: s.expires, frame: data.frame };
      } catch (error) {
        await stop(id);
        throw error;
      }
    });
  const control = base + '/live-sessions/:session';
  function session(req: FastifyRequest) {
    const { project, session: id } = z.object({ project: z.uuid(), session: z.uuid() }).parse(req.params);
    const s = sessions.get(id);
    if (!s?.remote || s.actor !== req.access!.actor.id || s.project !== project)
      throw new InputError('Live browser not found', 404);
    s.verify();
    authorize(req, project, 'contributor');
    return { s, id };
  }
  api.delete(control, async (req) => {
    const { id } = session(req);
    await stop(id);
    return { stopped: true };
  });
  api.post(control, async (req) => {
    const { s, id } = session(req);
    const body = z.object({ revision: rev, action: input }).parse(req.body);
    if (s.syncing || body.revision !== s.revision) throw new InputError('Preview revision changed', 409);
    try {
      const data = z.object({ frame }).parse(await remote('/' + s.remote, 'POST', body.action));
      s.verify();
      authorize(req, s.project, 'contributor');
      if (data.frame.revision !== body.revision) throw new InputError('Preview revision mismatch', 409);
      const source =
        body.action.action === 'inspect' && data.frame.location
          ? await workspace.previewLocation(s.project, s.ref, s.revision, data.frame.location)
          : null;
      if (!sessions.has(id) || Date.now() >= s.expires || s.syncing || s.revision !== body.revision)
        throw new InputError('Session ended or revision changed', 409);
      authorize(req, s.project, 'contributor');
      return { ...data.frame, location: undefined, source };
    } catch (error) {
      if (error instanceof InputError && error.statusCode === 404) await stop(id);
      throw error;
    }
  });
  api.post(control + '/sync', async (req) => {
    const { s, id } = session(req),
      body = z.object({ previous: rev, revision: rev }).parse(req.body);
    if (s.syncing) throw new InputError('A preview update is already in progress', 409);
    if (s.revision !== body.previous) throw new InputError('Preview revision changed', 409);
    s.syncing = true;
    let dispatched = false;
    try {
      const archive = await workspace.previewArchive(s.project, s.ref, body.revision);
      s.verify();
      if (!sessions.has(id) || Date.now() >= s.expires) throw new InputError('Session ended',409);
      dispatched = true;
      const data = z
        .object({ frame })
        .parse(await remote('/' + s.remote + '/sync?revision=' + body.revision, 'POST', new Uint8Array(archive)));
      s.verify();
      if (data.frame.revision !== body.revision) throw new InputError('Preview revision mismatch', 409);
      await workspace.previewRevision(s.project,s.ref,body.revision);
      if (!sessions.has(id) || Date.now() >= s.expires) throw new InputError('Session ended',409);
      s.verify();
      authorize(req,s.project,'contributor');
      s.revision = body.revision;
      return data.frame;
    } catch (issue) {
      // A refused busy request did not change the worker. Other post-dispatch failures can leave its revision unknown.
      if (dispatched && !(issue instanceof InputError && issue.statusCode === 429)) await stop(id);
      throw issue;
    } finally {
      s.syncing = false;
    }
  });
  return () => ({ configured: Boolean(broker), active: sessions.size, limit: maxLiveSessions, ...counters });
}
