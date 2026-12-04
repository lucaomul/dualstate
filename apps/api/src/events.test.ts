import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it, vi } from 'vitest';
import { WorkspaceEvents } from './events.ts';

it('replays shared invalidations across restart with monotonic cursors and current authorization', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ds-event-replay-'));
  const path = join(dir, 'events.sqlite');
  const writer = new WorkspaceEvents(path);
  const peer = new WorkspaceEvents(path);
  let restarted: WorkspaceEvents | undefined;
  try {
    let active = true;
    const stream = peer.connect(event => event.project === 'allowed', () => active);
    let output = '';
    stream.on('data', chunk => { output += String(chunk); });
    writer.publish({ project: 'allowed' });
    writer.publish({ project: 'private' });
    await vi.waitFor(() => expect(output).toContain('id: 1\ndata: workspace'));
    expect(output).not.toContain('id: 2\n');
    stream.destroy();
    peer.close();
    writer.publish({ project: 'allowed' });
    restarted = new WorkspaceEvents(path);
    output = '';
    const resumed = restarted.connect(event => event.project === 'allowed', () => active, 1);
    resumed.on('data', chunk => { output += String(chunk); });
    await vi.waitFor(() => expect(output).toContain('id: 3\ndata: workspace'));
    expect(output).not.toContain('id: 1\n');
    active = false;
    writer.publish({ project: 'allowed' });
    await vi.waitFor(() => expect(resumed.readableEnded).toBe(true));
    expect(output).not.toContain('id: 4\n');
  } finally {
    writer.close();
    restarted?.close();
    await rm(dir, { recursive: true, force: true });
  }
});

it('resets expired cursors and keeps sequence numbers monotonic after cleanup', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ds-event-retention-'));
  let now = 0;
  const path = join(dir, 'events.sqlite');
  const original = new WorkspaceEvents(path, () => now);
  original.publish({ project: 'project' });
  original.close();
  now += 8 * 86_400_000;
  const restored = new WorkspaceEvents(path, () => now);
  try {
    expect(restored.stats().retained).toBe(0);
    const stream = restored.connect(() => true, () => true, 0);
    let output = '';
    stream.on('data', chunk => { output += String(chunk); });
    restored.publish({ project: 'project' });
    await vi.waitFor(() => expect(output).toContain('id: 2\ndata: workspace'));
    expect(output).toContain('id: 1\nevent: reset');
  } finally {
    restored.close();
    await rm(dir, { recursive: true, force: true });
  }
});
