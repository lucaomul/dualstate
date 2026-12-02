import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it, vi } from 'vitest';
import { AnalysisQueue } from './jobs.ts';
import { analyze } from './impact.ts';

it('persists pending and completed jobs, deduplicates revisions and cancels pending work', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'dualstate-jobs-'));
  const db = join(parent, 'jobs.sqlite');
  const simpleImpact = analyze(new Map(), new Map(), []);
  const stopped = vi.fn((_job, signal: AbortSignal) => new Promise<never>((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error('Stopped')), { once: true });
  }));
  let queue = new AnalysisQueue(db, stopped);
  try {
    const first = queue.enqueue('p', 's', 'base', 'head');
    expect(queue.enqueue('p', 's', 'base', 'head').id).toBe(first.id);
    await vi.waitFor(() => expect(stopped).toHaveBeenCalledOnce());
    const cancelled = queue.enqueue('p', 't', 'base', 'next');
    queue.cancel('p', 't', cancelled.id);
    expect(queue.latest('p', 't', 'next')?.status).toBe('cancelled');
    await queue.close();
    queue = new AnalysisQueue(db, async () => simpleImpact);
    await vi.waitFor(() => expect(queue.latest('p', 's', 'head')?.status).toBe('complete'));
    expect(queue.latest('p', 's', 'head')?.report).toEqual(simpleImpact);
    const running = queue.enqueue('p', 's', 'base', 'other');
    expect(running.id).not.toBe(first.id);
  } finally {
    await queue.close();
    await rm(parent, { force: true, recursive: true });
  }
});
