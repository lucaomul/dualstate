import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { CompanionJobs } from './companion-jobs.ts';
import { CompanionStore } from './companion-store.ts';
import { WorkspaceEvents } from './events.ts';

it('recovers terminal notifications after restart and deduplicates replay after the event was committed', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ds-pip-outbox-'));
  let now = 1000;
  const file = join(root, 'companion.sqlite');
  let store = new CompanionStore(file, () => now);
  let jobs = new CompanionJobs(store.db, () => now);
  const events = new WorkspaceEvents(join(root, 'events.sqlite'), () => now);
  try {
    const { id } = jobs.schedule('project', 'owner', 'state', 'revision', now,
      { kind:'local-member', actor:'member', expires:1_000_000 });
    await jobs.tick(() => true, async () => ({ summary:'private source detail', diagnostics:null }));
    expect(jobs.list('project','owner')[0].eventStatus).toBe('pending');
    store.db.close();
    store = new CompanionStore(file, () => now);
    jobs = new CompanionJobs(store.db, () => now);
    const actors: string[] = [];
    const publish = (actor: string, effect: string) => {
      actors.push(actor);
      events.publish({ membership:actor }, effect);
    };
    jobs.deliverEvents(() => true, () => true, (actor, effect) => {
      publish(actor, effect);
      throw new Error('receipt unavailable');
    });
    const retry = jobs.list('project','owner')[0];
    expect(retry).toMatchObject({ id, eventStatus:'retrying', eventAttempts:1 });
    jobs.deliverEvents(() => true, () => true, publish);
    expect(actors).toEqual(['member']);
    now = retry.nextEventAt!;
    jobs.deliverEvents(() => true, () => true, publish);
    jobs.deliverEvents(() => true, () => true, publish);
    expect(jobs.list('project','owner')[0]).toMatchObject({eventStatus:'published',eventAttempts:2});
    expect(actors).toEqual(['member','member']);
    expect(events.stats()).toMatchObject({retained:1,duplicateEffects:1});
    expect(jobs.list('other','owner')).toEqual([]);
    expect(jobs.list('project','stranger')).toEqual([]);
    store.eraseAccount('owner');
    expect(jobs.list('project','owner')).toEqual([]);
  } finally { store.db.close(); events.close(); await rm(root,{recursive:true,force:true}); }
});

it('holds quiet or muted notifications and suppresses revoked grants before publishing', async () => {
  let now = 1000;
  const store = new CompanionStore(':memory:', () => now);
  const jobs = new CompanionJobs(store.db, () => now);
  try {
    jobs.schedule('p','owner','s','r',now,{kind:'local-member',actor:'a',team:'t',expires:1_000_000});
    await jobs.tick(() => true, async () => ({summary:'done',diagnostics:null}));
    store.notifications.set('p','owner',0,[]);
    const permits = () => store.allowsTaskEvent('p','owner','analysis');
    let published = 0;
    const publish = () => { published++; };
    jobs.deliverEvents(() => true, permits, publish);
    const receipt = () => jobs.list('p','owner')[0];
    expect(receipt()).toMatchObject({eventStatus:'held',eventAttempts:0});
    now = receipt().nextEventAt!;
    store.notifications.set('p','owner',1,['analysis']);
    store.policy('p','owner',{start:0,end:0,snooze:now+60000});
    jobs.deliverEvents(() => true, permits, publish);
    expect(receipt()).toMatchObject({eventStatus:'held',eventAttempts:0});
    now = receipt().nextEventAt!;
    jobs.deliverEvents((grant,project) => grant.team !== 't' || project !== 'p', permits, publish);
    expect(receipt()).toMatchObject({eventStatus:'suppressed',eventAttempts:0});
    expect(published).toBe(0);
  } finally { store.db.close(); }
});

it('stops retrying at the attempt limit and preserves the completed job result', async () => {
  let now = 1000;
  const store = new CompanionStore(':memory:', () => now);
  const jobs = new CompanionJobs(store.db, () => now);
  try {
    jobs.schedule('p','u','s','r',now,{kind:'local-member',actor:'a',expires:1_000_000});
    await jobs.tick(() => true, async () => ({ summary:'done', diagnostics:null }));
    for (let attempt = 1; attempt <= 5; attempt++) {
      jobs.deliverEvents(() => true, () => true, () => { throw new Error('offline'); });
      const receipt = jobs.list('p','u')[0];
      expect(receipt).toMatchObject({ status:'complete',eventAttempts:attempt,eventStatus:attempt < 5 ? 'retrying':'failed' });
      if (attempt < 5) { expect(receipt.nextEventAt).toBe(now + 1000 * 2 ** (attempt - 1)); now = receipt.nextEventAt!; }
      else expect(receipt.nextEventAt).toBeNull();
    }
  } finally { store.db.close(); }
});
