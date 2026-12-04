import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { InputError } from './git.ts';

export const githubWebhookRoute = '/api/github/webhooks';

const event = z.object({
  ref: z.string().max(131),
  after: z.string().regex(/^[a-f0-9]{40}$/),
  deleted: z.boolean(),
  repository: z.object({ id: z.number().int().positive().safe() }),
  installation: z.object({ id: z.number().int().positive().safe() }),
});
const providerId = z.number().int().positive().safe();
const installationAction = z.object({ action: z.enum(['deleted', 'suspend']),
  installation: z.object({ app_id: providerId, account: z.object({ id: providerId }) }) });
const removedRepositories = z.object({ action: z.literal('removed'),
  repositories_removed: z.array(z.object({ id: providerId })).min(1).max(1000) });

export async function registerGitHubWebhooks(api: FastifyInstance, secrets: ReadonlyMap<number,string> | (()=>ReadonlyMap<number,string>),
  receive: (installation:number, delivery: string, repo: number, branch: string, revision: string, deleted?:boolean) => void,
  revoke: (installation: number, delivery: string, repositories: number[] | null) => void, fallbackSecret?:string) {
  await api.register(async scoped => {
    scoped.removeContentTypeParser('application/json');
    scoped.addContentTypeParser('application/json', { parseAs: 'buffer', bodyLimit: 256 * 1024 },
      (_request, body, done) => done(null, body));
    scoped.post(githubWebhookRoute, { bodyLimit: 256 * 1024 }, (request, reply) => {
      const signature = request.headers['x-hub-signature-256'];
      if (!Buffer.isBuffer(request.body) || typeof signature !== 'string' || !/^sha256=[a-f0-9]{64}$/.test(signature)) {
        throw new InputError('Invalid GitHub webhook signature', 401);
      }
      let payload: unknown;
      try { payload = JSON.parse(request.body.toString('utf8')); }
      catch { throw new InputError('Invalid GitHub webhook payload'); }
      const envelope=z.object({installation:z.object({id:z.number().int().positive().safe()})}).safeParse(payload);
      const installation=envelope.success?envelope.data.installation.id:undefined;
      const keys=typeof secrets==='function'?secrets():secrets;
      const configured=installation===undefined?undefined:keys.get(installation);
      // A single signing key also authenticates ping and unrelated installation events on a shared App.
      const candidates=configured?[configured]:[fallbackSecret,...(keys.size===1?[[...keys.values()][0]]:[])].filter((key):key is string=>!!key);
      if(!candidates.length)throw new InputError('Unknown webhook installation',401);
      const received=Buffer.from(signature.slice(7),'hex');
      if(!candidates.some(key=>timingSafeEqual(createHmac('sha256',key).update(request.body as Buffer).digest(),received)))throw new InputError('Invalid GitHub webhook signature',401);
      if (!configured || installation===undefined) return reply.code(204).send();
      const type = request.headers['x-github-event'];
      if (type !== 'push' && type !== 'installation' && type !== 'installation_repositories') return reply.code(204).send();
      const action = z.object({ action: z.string() }).safeParse(payload);
      if (type === 'installation' && installationAction.safeParse(payload).success) {
        revoke(installation, z.uuid().parse(request.headers['x-github-delivery']), null);
      }
      if (type === 'installation_repositories' && action.success && action.data.action === 'removed') {
        const change = removedRepositories.parse(payload);
        revoke(installation, z.uuid().parse(request.headers['x-github-delivery']), change.repositories_removed.map(repo => repo.id));
      }
      if (type !== 'push') return reply.code(204).send();
      const delivery = z.uuid().parse(request.headers['x-github-delivery']);
      const push = event.parse(payload);
      if (push.ref.startsWith('refs/heads/')) {
        receive(installation,delivery, push.repository.id, push.ref.slice('refs/heads/'.length), push.after,push.deleted);
      }
      return reply.code(204).send();
    });
  });
}
