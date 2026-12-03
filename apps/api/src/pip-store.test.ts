import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { PipStore } from './pip-store.ts';

it('persists scoped work, rejects stale edits and dependency cycles, and guards milestone completion', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dualstate-pip-store-'));
  const file = join(root, 'pip.sqlite');
  let store = new PipStore(file);
  try {
    const milestone = store.createMilestone('project', 'luca', 'Authentication');
    expect(() => store.createMilestone('project', 'shay', 'Next')).toThrow('current milestone');
    const a = store.save('project', 'luca', { title: 'Interface', target: 'auth.ts', assignee: 'luca', milestone: milestone.id, status: 'open' });
    const b = store.save('project', 'shay', { title: 'Consumer', target: 'consumer.ts', dependsOn: a.id, assignee: 'shay', status: 'open' });
    expect(() => store.save('project', 'luca', { ...a, dependsOn: b.id }, a)).toThrow('cycles');
    expect(() => store.save('other', 'luca', { ...b, dependsOn: a.id })).toThrow('dependency in this project');
    expect(() => store.completeMilestone('project', 'shay', milestone.id)).toThrow('open work items');
    store.save('project', 'luca', { ...a, status: 'done' }, a);
    expect(() => store.save('project', 'shay', a, a)).toThrow('changed');
    expect(store.completeMilestone('project', 'luca', milestone.id).status).toBe('completed');
    store.respond('project', 'luca', 'fact', 'acknowledged');
    store.respond('project', 'luca', 'fact', 'acknowledged');
    store.close();
    store = new PipStore(file);
    expect(store.tasks('other')).toEqual([]);
    expect(store.tasks('project').find(item => item.id === b.id)).toMatchObject({ assignee: 'shay', dependsOn: a.id });
    expect(store.dispositions('project', 'luca').get('fact')).toBe('acknowledged');
    expect(store.dispositions('project', 'shay').get('fact')).toBeUndefined();
    expect(store.history('project', 'luca').filter(item => item.action === 'acknowledged')).toHaveLength(1);
    expect(store.history('project', 'shay').some(item => item.action === 'acknowledged')).toBe(false);
  } finally { store.close(); await rm(root, { force: true, recursive: true }); }
});
