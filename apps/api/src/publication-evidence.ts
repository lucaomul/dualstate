import { z } from 'zod';
import type {
  PublicationEvidence,
  PublicationEvidenceKind,
} from '../../../packages/shared/src/publication-evidence.ts';
import { InputError } from './git.ts';

export const evidencePageSize = 25;
const id = z.number().int().positive().safe(),
  sha = z.string().regex(/^[0-9a-f]{40}$/),
  time = z.iso.datetime({ offset: true }).nullable();
export const checkPage = z.object({
  total_count: z.number().int().nonnegative(),
  check_runs: z
    .array(
      z.object({
        id,
        name: z.string().min(1).max(255),
        head_sha: sha,
        status: z.string().max(40),
        conclusion: z.string().max(40).nullable(),
        completed_at: time,
      }),
    )
    .max(evidencePageSize),
});
export const reviewPage = z
  .array(
    z.object({
      id,
      commit_id: sha.nullable(),
      user: z.object({ login: z.string().max(100) }).nullable(),
      state: z.enum(['APPROVED', 'CHANGES_REQUESTED', 'COMMENTED', 'DISMISSED', 'PENDING']),
      submitted_at: time.optional(),
    }),
  )
  .max(evidencePageSize);
type Read = <T>(path: string, schema: z.ZodType<T>) => Promise<T>;

export async function readPublicationEvidence(
  read: Read,
  slug: string,
  number: number,
  revision: string,
  kind: PublicationEvidenceKind,
  page: number,
): Promise<PublicationEvidence> {
  const query = new URLSearchParams({ per_page: String(evidencePageSize), page: String(page) });
  const prefix = '/repos/' + slug;
  if (kind === 'checks') {
    query.set('filter', 'latest');
    const response = await read(prefix + '/commits/' + revision + '/check-runs?' + query, checkPage);
    if (response.check_runs.some((run) => run.head_sha !== revision))
      throw new InputError('GitHub returned check runs for another revision', 409);
    return {
      kind,
      revision,
      page,
      more: page * evidencePageSize < response.total_count,
      observedAt: new Date().toISOString(),
      items: response.check_runs.map(({ id, name, status, conclusion, completed_at }) => ({
        id,
        name,
        status,
        conclusion,
        completedAt: completed_at,
      })),
    };
  }
  const reviews = await read(prefix + '/pulls/' + number + '/reviews?' + query, reviewPage);
  const current = reviews.filter((review) => review.commit_id === revision);
  return {
    kind,
    revision,
    page,
    more: reviews.length === evidencePageSize,
    observedAt: new Date().toISOString(),
    otherRevisions: reviews.length - current.length,
    items: current.map((review) => ({
      id: review.id,
      reviewer: review.user?.login ?? null,
      state: review.state,
      submittedAt: review.submitted_at ?? null,
    })),
  };
}
