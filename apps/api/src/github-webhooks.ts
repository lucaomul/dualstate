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

export async function registerGitHubWebhooks(api: FastifyInstance, secret: string, installation: number,
  receive: (delivery: string, repo: number, branch: string, revision: string) => void) {
  await api.register(async scoped => {
    scoped.removeContentTypeParser('application/json');
    scoped.addContentTypeParser('application/json', { parseAs: 'buffer', bodyLimit: 256 * 1024 },
      (_request, body, done) => done(null, body));
    scoped.post(githubWebhookRoute, { bodyLimit: 256 * 1024 }, (request, reply) => {
      const signature = request.headers['x-hub-signature-256'];
      if (!Buffer.isBuffer(request.body) || typeof signature !== 'string' || !/^sha256=[a-f0-9]{64}$/.test(signature)) {
        throw new InputError('Invalid GitHub webhook signature', 401);
      }
      const actual = createHmac('sha256', secret).update(request.body).digest();
      if (!timingSafeEqual(actual, Buffer.from(signature.slice(7), 'hex'))) throw new InputError('Invalid GitHub webhook signature', 401);
      if (request.headers['x-github-event'] !== 'push') return reply.code(204).send();
      const delivery = z.uuid().parse(request.headers['x-github-delivery']);
      let payload: unknown;
      try { payload = JSON.parse(request.body.toString('utf8')); }
      catch { throw new InputError('Invalid GitHub webhook payload'); }
      const push = event.parse(payload);
      if (push.installation.id === installation && push.ref.startsWith('refs/heads/') && !push.deleted) {
        receive(delivery, push.repository.id, push.ref.slice('refs/heads/'.length), push.after);
      }
      return reply.code(204).send();
    });
  });
}
