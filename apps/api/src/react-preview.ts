import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { previewPaths, previewTarget } from './preview-target.ts';
import { InputError } from './git.ts';
import { renderStaticPreview } from './application-preview.ts';
import { SavedPreviews, type RenderedOutput } from './saved-previews.ts';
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
  saved: SavedPreviews,
  authorize: (req: FastifyRequest, project: string, role: ProjectRole) => void,
) {
  let active = 0;

  const snapshots = new Map<string, { expires: number; result: RenderedOutput }>();
  const revSchema = z.object({ revision: z.string().regex(/^[a-f0-9]{40}$/) });
  const history = '/api/projects/:project/react-preview/saved';
  api.get(history, (req) => {
    const { project } = z.object({ project: z.uuid() }).parse(req.params);
    authorize(req, project, 'reader');
    return { renders: saved.inventory(project) };
  });
  async function replay(req: FastifyRequest, project: string, revision: string) {
    authorize(req, project, 'reader');
    const { output, legacy, ...retention } = saved.lookup(project, revision);
    if (legacy) {
      // Legacy rows predate integrity receipts. Reapply the same HTML policy before serving.
      output.document = (await renderStaticPreview(revision, 'index.html', output.document, async () => undefined)).document;
      authorize(req, project, 'reader');
    }
    if (retention.expires <= Date.now()) throw new InputError('Saved render expired', 404);
    return { ...output, ...retention };
  }
  api.get(history + '/:revision', (req) => {
    const { project, revision } = revSchema.extend({ project: z.uuid() }).parse(req.params);
    return replay(req, project, revision);
  });
  api.delete(history + '/:revision', (req) => {
    const { project, revision } = revSchema.extend({ project: z.uuid() }).parse(req.params);
    authorize(req, project, 'maintainer');
    return saved.remove(project, revision);
  });
  const archive = '/api/projects/:project/integrations/:report/react-preview/archive';
  const archiveParams = z.object({project:z.uuid(),report:z.uuid()});
  async function approvedRevision(project: string, report: string, revision: string) {
    const candidate = workspace.integrationReport(project, report);
    if (!candidate.approved || candidate.approval?.revision !== revision || candidate.candidate !== revision)
      throw new InputError('An approved report at the exact revision is required',409);
    await workspace.previewRevision(project,{report},revision);
  }
  api.get(archive, async (req,reply) => {
    const {project,report} = archiveParams.parse(req.params);
    const {revision} = revSchema.parse(req.query);
    await approvedRevision(project,report,revision);
    authorize(req,project,'reader');
    const result = saved.archived(project,report,revision);
    if (!result) throw new InputError('No protected render for this report',404);
    return reply.header('Cache-Control','private, no-store').send(result);
  });
  api.post(archive, async (req,reply) => {
    const {project,report} = archiveParams.parse(req.params);
    const {revision} = revSchema.extend({confirm:z.literal(true)}).strict().parse(req.body);
    authorize(req,project,'maintainer');
    await approvedRevision(project,report,revision);
    authorize(req,project,'maintainer');
    reply.header('Cache-Control','private, no-store');
    const existing = saved.archived(project,report,revision);
    if (existing) return existing;
    const {output,legacy,expires,sha256} = saved.lookup(project,revision);
    if (legacy) {
      output.document = (await renderStaticPreview(revision,'index.html',output.document,async () => undefined)).document;
      if (saved.lookup(project,revision).sha256 !== sha256) throw new InputError('Saved render changed',409);
    }
    authorize(req,project,'maintainer');
    if (expires <= Date.now()) throw new InputError('Saved render expired',404);
    return saved.archive(project,report,revision,output);
  });
  for (const path of previewPaths) {
    const endpoint = '/api/projects/:project' + path + '/react-preview';
    const stored = endpoint + '/saved';
    api.get(stored, async (req) => {
      const { project, ref } = previewTarget(req.params),
        { revision } = revSchema.parse(req.query);
      await workspace.previewRevision(project, ref, revision);
      return replay(req, project, revision);
    });
    api.post(stored, async (req) => {
      const { project, ref } = previewTarget(req.params),
        { revision } = revSchema.parse(req.body);
      await workspace.previewRevision(project, ref, revision);
      authorize(req, project, 'contributor');
      const output = snapshots.get(project + ':' + revision);
      if (!output || output.expires <= Date.now())
        throw new InputError('Render this revision before saving its output', 409);
      return saved.save(project, revision, output.result);
    });
    api.delete(stored, async (req) => {
      const { project, ref } = previewTarget(req.params),
        { revision } = revSchema.parse(req.body);
      await workspace.previewRevision(project, ref, revision);
      authorize(req, project, 'maintainer');
      return saved.remove(project, revision);
    });
    api.get(endpoint, async (req) => {
      const { project, ref } = previewTarget(req.params),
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
      const { project, ref } = previewTarget(req.params),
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
        // A live state can advance while its immutable archive is at the broker.
        await workspace.previewRevision(project, ref, revision);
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
