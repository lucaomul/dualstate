import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { ProjectRole, RepositoryProfile } from '../../../packages/shared/src/index.ts';
import type { FeatureDirectory } from '../../../packages/shared/src/feature-map.ts';
import { InputError } from './git.ts';
import type { Workspace } from './workspace.ts';
import type { PipStore } from './pip-store.ts';

const projectParams = z.object({ project: z.uuid() });
const featureParams = projectParams.extend({ feature: z.uuid() });
const name = z.string().trim().min(1).max(80);
const sha = z.string().regex(/^[a-f0-9]{40}$/);
const version = z.number().int().positive();
const source = z.object({ state: z.union([z.literal('stable'), z.uuid()]), revision: sha });
export function featureMapRoutes(
  api: FastifyInstance,
  workspace: Workspace,
  pip: PipStore,
  authorize: (req: FastifyRequest, project: string, role: ProjectRole) => void,
  dirty: (project: string) => void,
  canAssign: (project: string, actor: string) => boolean,
  assignees: (project: string) => { id: string; name: string }[],
) {
  const path = '/api/projects/:project/features',
    features = pip.features;
  api.get(path, (req) => {
    const { project } = projectParams.parse(req.params);
    workspace.requireProjectAccess(project);
    const tasks = pip.tasks(project);
    const directory: FeatureDirectory = {
      features: features
        .list(project)
        .map((feature) => ({
          ...feature,
          work: tasks
            .filter((task) => task.feature === feature.id)
            .map(({ id, state, assignee, status, target, claimedRevision }) => ({ id, state, assignee, status, target, claimedRevision })),
        })),
    };
    return directory;
  });
  api.get(path + '/assignees', req => {
    const { project } = projectParams.parse(req.params);
    authorize(req, project, 'maintainer');
    workspace.requireProjectAccess(project);
    return assignees(project).map(({ id, name }) => ({ id, name }));
  });
  api.post(path, async (req) => {
    const { project } = projectParams.parse(req.params);
    const input = source
      .extend({ name, paths: z.array(z.string().min(1).max(512)).min(1).max(8) })
      .strict()
      .parse(req.body);
    const profile: RepositoryProfile = await workspace.discoverRepository(project, input.state, input.revision);
    return workspace.bindStateEvidence(project, input.state, input.revision, undefined, () => {
      authorize(req, project, 'contributor');
      return features.confirm(project, input.state, profile, input.paths, input.name, req.access!.actor.id);
    });
  });
  api.patch(path + '/:feature', (req) => {
    const { project, feature } = featureParams.parse(req.params);
    const input = z.object({ name, version }).strict().parse(req.body);
    authorize(req, project, 'maintainer');
    return features.rename(project, feature, input.name, input.version);
  });
  api.post(path + '/:feature/work', async (req) => {
    const { project, feature } = featureParams.parse(req.params);
    const input = z
      .object({ state: z.uuid(), revision: sha, path: z.string().max(512), version, assignee: z.uuid().optional() })
      .strict()
      .parse(req.body);
    return workspace.bindStateEvidence(project, input.state, input.revision, input.path, () => {
      authorize(req, project, 'contributor');
      const metadata = features.get(project, feature);
      if (metadata.version !== input.version)
        throw new InputError('The feature changed. Reload before claiming work.', 409);
      if (!metadata.evidence.some((signal) => signal.path === input.path))
        throw new InputError('Choose a confirmed feature path', 422);
      const actor = req.access!.actor.id;
      const assignee = input.assignee ?? actor;
      const delegated = assignee !== actor;
      if (delegated) {
        authorize(req, project, 'maintainer');
        if (!canAssign(project, assignee)) throw new InputError('Choose an active project contributor', 422);
      }
      const existing = pip
        .tasks(project)
        .find(
          (task) =>
            task.feature === feature &&
            task.assignee === assignee &&
            task.state === input.state &&
            task.target === input.path &&
            task.status !== 'done',
        );
      if (existing) {
        if (delegated || existing.status !== 'open') return existing;
        const started = pip.save(project, actor, { ...existing, status: 'in_progress' }, existing);
        dirty(project);
        return started;
      }
      const task = pip.save(project, actor, {
        title: metadata.name,
        target: input.path,
        state: input.state,
        assignee,
        status: delegated ? 'open' : 'in_progress',
        feature,
        claimedRevision: input.revision,
      });
      dirty(project);
      return task;
    });
  });
}
