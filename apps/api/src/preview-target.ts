import { z } from 'zod';
const state = z.union([z.uuid(), z.literal('stable')]);
const params = z.object({
  project: z.uuid(),
  state: state.optional(),
  report: z.uuid().optional(),
  input: state.optional(),
  checkpoint: z
    .string()
    .regex(/^[a-f0-9]{40}$/)
    .optional(),
});
export const previewPaths = [
  '/states/:state',
  '/integrations/:report',
  '/integrations/:report/inputs/:input',
  '/states/:state/checkpoints/:checkpoint',
];
export type PreviewRef = { state: string; checkpoint?: string } | { report: string; input?: string };
export function previewTarget(raw: unknown) {
  const p = params.parse(raw);
  const ref: PreviewRef = p.state
    ? { state: p.state, checkpoint: p.checkpoint }
    : { report: p.report!, input: p.input };
  return { project: p.project, ref };
}
