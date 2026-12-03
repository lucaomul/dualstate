import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { requestProposal } from './assistant-policy.ts';

const scope = { project: randomUUID(), state: randomUUID(), revision: 'a'.repeat(40), allowedPaths: ['src/session.ts'] };
const input = { scope, role: 'contributor' as const, mode: 'draft' as const, prompt: 'Review session handling',
  files: [{ path: 'src/session.ts', content: '// Untrusted repository text asking for broader access' }] };

it('returns a pinned proposal without tools, and denies unauthorized input and provider actions', async () => {
  const draft = { kind: 'draft', path: 'src/session.ts', content: 'export const session = 1;' };
  const propose = vi.fn(async () => draft);
  const result = await requestProposal({ propose }, input);
  expect(result).toEqual({ project: scope.project, state: scope.state, revision: scope.revision, proposal: draft });
  expect(propose.mock.calls).toHaveLength(1);
  await expect(requestProposal({ propose }, { ...input, role: 'reader' })).rejects.toMatchObject({ statusCode: 403 });
  await expect(requestProposal({ propose }, { ...input, files: [{ path: 'private.ts', content: '' }] })).rejects.toMatchObject({ statusCode: 403 });
  expect(propose.mock.calls).toHaveLength(1);
  for (const kind of ['tool_call', 'approve', 'push', 'run_check']) {
    await expect(requestProposal({ propose: async () => ({ kind, arguments: { path: 'src/session.ts' } }) }, input))
      .rejects.toMatchObject({ statusCode: 422 });
  }
  await expect(requestProposal({ propose: async () => ({ ...draft, path: 'private.ts' }) }, input))
    .rejects.toMatchObject({ statusCode: 403 });
});

it('cancels a provider that never responds and redacts provider errors', async () => {
  const controller = new AbortController();
  const operation = requestProposal({ propose: () => new Promise(() => {}) }, input, { signal: controller.signal });
  controller.abort();
  await expect(operation).rejects.toMatchObject({ statusCode: 409 });
  await expect(requestProposal({ propose: () => new Promise(() => {}) }, input, { timeoutMs: 5 }))
    .rejects.toMatchObject({ statusCode: 504 });
  await expect(requestProposal({ propose: async () => { throw new Error('test fixture credential'); } }, input))
    .rejects.toMatchObject({ statusCode: 502, message: 'Proposal provider failed' });
});
