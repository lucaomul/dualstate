import { z } from 'zod';
import { InputError, MAX_FILE, sourcePath } from './git.ts';
import type { ProjectRole } from '../../../packages/shared/src/index.ts';

/** Internal boundary for a future operator-selected provider. There is no deployed provider or HTTP endpoint. */
export interface ProposalProvider {
  propose(input: {
    prompt: string;
    mode: 'review' | 'draft';
    revision: string;
    files: ReadonlyArray<{ path: string; content: string }>;
  }, signal: AbortSignal): Promise<unknown>;
}

const proposal = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('review'), text: z.string().min(1).max(4000) }).strict(),
  z.object({ kind: z.literal('draft'), path: z.string().min(1).max(240), content: z.string().max(MAX_FILE) }).strict(),
]);
const scopeSchema = z.object({
  project: z.uuid(), state: z.uuid(), revision: z.string().regex(/^[0-9a-f]{40}$/),
  allowedPaths: z.array(z.string().max(240)).max(12),
});

export async function requestProposal(
  provider: ProposalProvider,
  input: {
    scope: z.infer<typeof scopeSchema>; role: ProjectRole; mode: 'review' | 'draft';
    prompt: string; files: ReadonlyArray<{ path: string; content: string }>;
  },
  options: { signal?: AbortSignal; timeoutMs?: number } = {},
) {
  if (input.role === 'reader' && input.mode === 'draft') throw new InputError('Contributor access is required to request a draft', 403);
  const scope = scopeSchema.parse(input.scope);
  const paths = new Set(scope.allowedPaths.map(sourcePath));
  if (input.files.length > paths.size || Buffer.byteLength(input.prompt) > 4000) throw new InputError('Proposal context exceeds its limit', 413);
  let bytes = 0;
  const files = input.files.map(file => {
    const path = sourcePath(file.path);
    if (!paths.has(path)) throw new InputError('File is outside the authorized proposal context', 403);
    bytes += Buffer.byteLength(file.content);
    if (bytes > MAX_FILE || file.content.includes('\0')) throw new InputError('Proposal context exceeds its limit', 413);
    return { path, content: file.content };
  });
  const timeout = AbortSignal.timeout(z.number().int().min(1).max(60_000).parse(options.timeoutMs ?? 15_000));
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  const interruption = () => options.signal?.aborted
    ? new InputError('Proposal request was cancelled', 409) : new InputError('Proposal provider timed out', 504);
  if (signal.aborted) throw interruption();
  let onAbort: () => void = () => { /* Replaced while the proposal is pending. */ };
  let output: unknown;
  try {
    const interrupted = new Promise<never>((_, reject) => {
      onAbort = () => reject(interruption());
      signal.addEventListener('abort', onAbort, { once: true });
    });
    output = await Promise.race([
      interrupted,
      provider.propose({ prompt: input.prompt, mode: input.mode, revision: scope.revision, files }, signal),
    ]);
  } catch {
    // Provider errors can contain private text or credentials.
    if (signal.aborted) throw interruption();
    throw new InputError('Proposal provider failed', 502);
  } finally { signal.removeEventListener('abort', onAbort); }
  const verified = proposal.safeParse(output);
  if (!verified.success) throw new InputError('Provider returned an unsupported proposal', 422);
  const result = verified.data;
  if (result.kind === 'draft' && (input.mode !== 'draft' || !paths.has(sourcePath(result.path)))) {
    throw new InputError('Proposed file is outside the allowed scope', 403);
  }
  if (result.kind === 'draft' && (Buffer.byteLength(result.content) > MAX_FILE || result.content.includes('\0'))) {
    throw new InputError('Proposed file exceeds its limit', 413);
  }
  return { project: scope.project, state: scope.state, revision: scope.revision, proposal: result };
}
