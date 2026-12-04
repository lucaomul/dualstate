import { z } from 'zod';
import { sourcePath } from './git.ts';

function safeText(value: string) {
  // Strip terminal control codes before persisting runner output.
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '')
    .replace(/\b(?:gh[pousr]_|sk_(?:live|test)_|whsec_)[a-zA-Z0-9_-]+\b/g, '[redacted]')
    .replace(/\b(Bearer )[a-zA-Z0-9._~+/-]+=*/gi, '$1[redacted]');
}

export const testReportSchema = z.object({
  complete: z.boolean(),
  framework: z.enum(['node', 'vitest']).optional(),
  diagnostics: z.string().max(4096).transform(safeText).optional(),
  tests: z.array(z.object({
    file: z.string().max(240).refine(value => { try { return sourcePath(value) === value; } catch { return false; } }),
    name: z.string().trim().min(1).max(180).transform(safeText),
    suites: z.array(z.string().max(120).transform(safeText)).max(8).optional(),
    line: z.number().int().min(0).max(1_000_000),
    status: z.enum(['passed', 'failed', 'skipped']),
    durationMs: z.number().int().min(0).max(300_000),
    error: z.string().max(480).transform(safeText).optional(),
  }).strict()).max(100),
  output: z.string().max(4096).transform(safeText),
}).strict();
export type TestReport = z.infer<typeof testReportSchema>;
