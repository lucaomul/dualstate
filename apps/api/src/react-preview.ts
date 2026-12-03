import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { InputError } from './git.ts';
import { renderStaticPreview } from './application-preview.ts';
import type { Workspace } from './workspace.ts';
import type { ProjectRole } from '../../../packages/shared/src/index.ts';

export interface PreviewBroker {
  port: number;
  token: string;
}
export function reactPreviewRoutes(
  api: FastifyInstance,
  workspace: Workspace,
  broker: PreviewBroker | undefined,
  authorize: (req: FastifyRequest, project: string, role: ProjectRole) => void,
) {
  let active = 0;
  type Snapshot = { revision: string; entry: string; document: string; runtime: string; limitations: string[] };
  const snapshots = new Map<string, { expires: number; result: Snapshot }>();
  const targets = ['/states/:state', '/integrations/:report', '/integrations/:report/inputs/:input'];
  const paramsSchema = z.object({
    project: z.uuid(),
    state: z.union([z.uuid(), z.literal('stable')]).optional(),
    report: z.uuid().optional(),
    input: z.union([z.uuid(), z.literal('stable')]).optional(),
  });
  const revSchema = z.object({ revision: z.string().regex(/^[a-f0-9]{40}$/) });
  for (const path of targets) {
    const endpoint = '/api/projects/:project' + path + '/react-preview';
    function target(req: FastifyRequest) {
      const params = paramsSchema.parse(req.params);
      return {
        project: params.project,
        ref: params.state ? { state: params.state } : { report: params.report!, input: params.input },
      };
    }
    api.get(endpoint, async (req) => {
      const { project, ref } = target(req),
        { revision } = revSchema.parse(req.query);
      await workspace.previewRevision(project, ref, revision);
      authorize(req, project, 'reader');
      const key = project + ':' + revision;
      const snapshot = snapshots.get(key);
      if (!snapshot || snapshot.expires <= Date.now()) {
        snapshots.delete(key);
        throw new InputError('No recent React output for this revision. A contributor can render it.', 404);
      }
      return snapshot.result;
    });
    api.post(endpoint, async (req) => {
      if (!broker) throw new InputError('Isolated React renderer is unavailable', 503);
      if (active >= 2) throw new InputError('Both preview slots are busy', 429);
      const { project, ref } = target(req),
        { revision } = revSchema.parse(req.body);
      active++;
      try {
        const archive = await workspace.previewArchive(project, ref, revision);
        authorize(req, project, 'contributor');
        const response = await fetch('http://127.0.0.1:' + broker.port + '/render', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + broker.token },
          body: new Uint8Array(archive),
          redirect: 'error',
          signal: AbortSignal.timeout(35000),
        }).catch(() => {
          throw new InputError('Preview worker unavailable or timed out', 503);
        });
        if (!response.ok)
          throw new InputError(
            response.status === 422
              ? 'Vite could not load or render a supported default App component'
              : 'Preview worker unavailable or resource limit reached',
            response.status === 422 ? 422 : 503,
          );
        const data = z
          .object({ entry: z.enum(['src/App.tsx', 'src/App.jsx', 'App.tsx', 'App.jsx']), html: z.string().max(262144) })
          .parse(await response.json());
        const sanitized = await renderStaticPreview(revision, 'index.html', data.html, async () => undefined);
        authorize(req, project, 'contributor');
        const result = {
          revision,
          entry: data.entry,
          document: sanitized.document,
          runtime: 'vite-react-ssr',
          limitations: sanitized.limitations,
        };
        const key = project + ':' + revision;
        snapshots.delete(key);
        while (snapshots.size >= 16) snapshots.delete(snapshots.keys().next().value!);
        snapshots.set(key, { expires: Date.now() + 5 * 60000, result });
        return result;
      } finally {
        active--;
      }
    });
  }
}
