import { InputError } from './git.ts';
import { createHmac, randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { createApi } from './server.ts';
import { CompanionStore, quietAt } from './companion-store.ts';
import { CompanionJobs } from './companion-jobs.ts';
import { ProjectTimeline } from './project-activity.ts';
import type { Briefing } from '../../../packages/shared/src/companion.ts';
import type { PipFinding } from '../../../packages/shared/src/pip.ts';
async function session(runner?: { token: string; profile: string }) {
  const root = await mkdtemp(join(tmpdir(), 'ds-companion-')),
    admin = randomBytes(32).toString('hex');
  let api = await createApi({ root, token: admin, runner });
  async function call(
    token: string,
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    url: string,
    payload?: object,
    status = 200,
  ) {
    const res = await api.inject({ method, url: '/api' + url, payload, headers: { authorization: 'Bearer ' + token } });
    expect(res.statusCode, res.body).toBe(status);
    return res.json();
  }
  const project = await call(admin, 'POST', '/projects', {
    name: 'Contract team',
    files: [
      { path: 'src/session.ts', content: 'export interface Session { user: string }\n' },
      {
        path: 'src/view.ts',
        content: "import type { Session } from './session';\nexport const view = (s:Session) => s.user;\n",
      },
    ],
  });
  const base = '/projects/' + project.id;
  const enroll = (name: string, role: string) => call(admin, 'POST', base + '/members', { name, role });
  const [a, b] = await Promise.all([enroll('Luca', 'contributor'), enroll('Shay', 'contributor')]);
  return {
    root,
    admin,
    call,
    base,
    a,
    b,
    restart: async () => {
      await api.close();
      api = await createApi({ root, token: admin, runner });
    },
    close: async () => {
      await api.close();
      await rm(root, { recursive: true, force: true });
    },
  };
}

it('isolates private, project and team memories, checks live membership and preserves versioned edits', async () => {
  const f = await session(),
    { call, a, b, base, admin } = f;
  try {
    const note = { note: 'Check session compatibility', source: 'Contract review', days: 7, pinned: true };
    const mine = await call(a.token, 'POST', '/pip/memories', note);
    expect(await call(b.token, 'GET', '/pip/memories')).toEqual([]);
    await call(b.token, 'DELETE', '/pip/memories/' + mine.id, { version: 1 }, 404);
    await call(a.token, 'POST', '/pip/memories', note, 409);
    await call(a.token, 'POST', '/pip/memories', { ...note, note: 'secret=' + randomBytes(16).toString('hex') }, 422);
    const item = await call(a.token, 'POST', base + '/pip/memories', note);
    expect((await call(b.token, 'GET', base + '/pip/memories'))[0]).toMatchObject({ id: item.id, editable: false });
    const route = base + '/pip/memories/' + item.id;
    await call(b.token, 'PUT', route, { ...note, version: 1 }, 403);
    await call(a.token, 'PUT', route, { ...note, note: 'Revised decision', version: 1 });
    await call(a.token, 'DELETE', route, { version: 1 }, 409);
    await f.restart();
    expect((await call(a.token, 'GET', '/pip/memories'))[0].id).toBe(mine.id);
    await call(admin, 'DELETE', route, { version: 2 });
    const org = '/organizations/' + (await call(a.token, 'POST', '/organizations', { name: 'Systems' })).id;
    const team = org + '/teams/' + (await call(a.token, 'POST', org + '/teams', { name: 'Platform' })).id;
    const invite = await call(a.token, 'POST', org + '/invitations');
    await call(b.token, 'POST', '/organizations/join', { code: invite.code });
    const teamNotes = team + '/pip/memories';
    await call(a.token, 'PUT', team + '/members', { actor: b.member.id, enabled: true });
    await call(b.token, 'POST', teamNotes, note);
    await call(a.token, 'GET', teamNotes, undefined, 404);
    await call(a.token, 'PUT', team + '/members', { actor: a.member.id, enabled: true });
    expect((await call(a.token, 'GET', teamNotes))[0]).toMatchObject({ note: note.note, editable: true });
    await call(a.token, 'PUT', team + '/members', { actor: b.member.id, enabled: false });
    await call(b.token, 'GET', teamNotes, undefined, 404);
    await call(admin, 'PATCH', base + '/members/' + b.member.id, { role: null });
    await call(b.token, 'GET', base + '/pip/briefing', undefined, 404);
    await call(b.token, 'GET', base + '/pip/memories', undefined, 404);
    await call(a.token, 'DELETE', '/pip/memories/' + mine.id, { version: 1 });
  } finally {
    await f.close();
  }
});

it('collects actual cross-state dependency evidence while the reader is away and preserves personal acknowledgments after restart', async () => {
  const f = await session(),
    { call, base, a, b, admin } = f;
  try {
    const p = base + '/pip/briefing';
    const left = await call(a.token, 'POST', base + '/states', { name: 'Contract', owner: 'Shay' });
    const right = await call(b.token, 'POST', base + '/states', { name: 'Consumer', owner: 'Luca' });
    const prior: Briefing = await call(a.token, 'GET', p);
    await call(a.token, 'PUT', p + '/acknowledge', prior.through);
    const src = await call(b.token, 'PUT', base + '/states/' + left.id + '/file', {
      path: 'src/session.ts',
      revision: left.head,
      content: 'export interface Session { user: number }\n',
    });
    const consumer = await call(a.token, 'PUT', base + '/states/' + right.id + '/file', {
      path: 'src/view.ts',
      revision: right.head,
      content: "import type {Session} from './session';\nexport const view=(s:Session):string=>s.user.toUpperCase();\n",
    });
    await expect
      .poll(
        async () => {
          const inbox: Briefing = await call(b.token, 'GET', p);
          return inbox.events.some(
            (e) => e.finding.rule === 'dependency' && e.finding.evidence.every((v) => v.source === 'impact'),
          );
        },
        { timeout: 20000 },
      )
      .toBe(true);
    await f.restart();
    const unread: Briefing = await call(a.token, 'GET', p);
    const hit = unread.events.find(
      (x) => x.finding.rule === 'dependency' && x.finding.evidence.every((e) => e.source === 'impact'),
    )!;
    expect(hit.finding).toMatchObject({
      action: { kind: 'comparison' },
      severity: 'warning',
      evidence: [
        expect.objectContaining({ state: left.id, revision: src.revision, paths: ['src/session.ts'] }),
        expect.objectContaining({ state: right.id, revision: consumer.revision, paths: ['src/view.ts'] }),
      ],
    });
    expect(unread.activity.map((x) => x.actor)).toEqual(expect.arrayContaining(['Shay', 'Luca']));
    await call(admin, 'PATCH', base + '/members/' + a.member.id, { role: 'reader' });
    await call(a.token, 'PUT', p + '/acknowledge', { ...unread.through, event: unread.through.event + 500 }, 409);
    await call(a.token, 'PUT', p + '/acknowledge', unread.through);
    expect((await call(a.token, 'GET', p)).events).toEqual([]);
    expect((await call(b.token, 'GET', p)).events.length).toBeGreaterThan(0);
    await call(a.token, 'PUT', p + '/policy', { start: 22, end: 7, snooze: Date.now() + 60_000 });
    expect((await call(a.token, 'GET', p)).quiet).toBe(true);
    expect((await call(b.token, 'GET', p)).policy.snooze).toBe(0);
  } finally {
    await f.close();
  }
}, 30000);

it('runs a revision-bound scheduled check after restart, rejects moved states and revoked grants, and scopes cancellation', async () => {
  const f = await session(),
    { call, base, a, b, admin } = f;
  try {
    const state = await call(a.token, 'POST', base + '/states', { name: 'Checks', owner: 'Luca' });
    const head = await call(a.token, 'PUT', base + '/states/' + state.id + '/file', {
      revision: state.head,
      path: 'bad.ts',
      content: 'export const answer: number = "bad";',
    });
    const url = base + '/pip/jobs',
      jobInput = { state: state.id, revision: head.revision };
    const first = await call(a.token, 'POST', url, { ...jobInput, delaySeconds: 1 });
    expect(await call(a.token, 'POST', url, jobInput)).toEqual(first);
    await call(b.token, 'DELETE', url + '/' + first.id, undefined, 404);
    await f.restart();
    await expect.poll(async () => (await call(a.token, 'GET', url))[0]?.status, { timeout: 12000 }).toBe('complete');
    const finished = (await call(a.token, 'GET', url))[0];
    expect(finished.revision).toBe(head.revision);
    expect(finished.analysis).toContainEqual(expect.objectContaining({ path: 'bad.ts', code: 2322 }));
    expect(
      (await call(a.token, 'GET', url + '/' + first.id + '/history')).map((x: { status: string }) => x.status),
    ).toEqual(['queued', 'running', 'complete']);
    const cancelled = await call(a.token, 'POST', url, { ...jobInput, delaySeconds: 45 });
    await call(a.token, 'DELETE', url + '/' + cancelled.id);
    await call(b.token, 'POST', url, { ...jobInput, delaySeconds: 1 });
    await call(admin, 'PATCH', base + '/members/' + b.member.id, { role: 'reader' });
    await expect.poll(async () => (await call(b.token, 'GET', url))[0]?.detail, { timeout: 6000 }).toContain('revoked');
    await call(b.token, 'POST', url, jobInput, 403);
    const stale = await call(a.token, 'POST', url, { ...jobInput, delaySeconds: 1 });
    await call(a.token, 'PUT', base + '/states/' + state.id + '/file', {
      revision: head.revision,
      path: 'bad.ts',
      content: 'export const answer=42;',
    });
    await expect
      .poll(async () => (await call(a.token, 'GET', url)).find((x: { id: string }) => x.id === stale.id)?.detail, {
        timeout: 6000,
      })
      .toContain('changed');
  } finally {
    await f.close();
  }
}, 30000);

it('deduplicates evidence by material revision, clears expired pinned notes and paginates without skipping intervening events', () => {
  let now = Date.now();
  const store = new CompanionStore(':memory:', () => now),
    timeline = new ProjectTimeline(':memory:');
  try {
    const note = { note: 'Stable API', source: 'Release meeting', days: 7, pinned: true, revision: null };
    store.save('personal', 'test', 'test', note);
    const sample: PipFinding = {
      id: 'a',
      rule: 'overlap',
      ruleId: 'r',
      version: 1,
      severity: 'warning',
      conclusion: 'overlap',
      action: { kind: 'coordination' },
      recommendation: 'Compare',
      evidence: [
        {
          source: 'git',
          entity: 'a',
          project: 'p',
          label: 'State',
          revision: 'a',
          observedAt: 'first',
          status: 'verified',
        },
      ],
    };
    for (let i = 0; i < 32; i++) {
      const observed = { ...sample, evidence: [{ ...sample.evidence[0], revision: String(i) }] };
      store.record('p', [observed]);
      store.record('p', [
        { ...observed, disposition: 'dismissed', evidence: [{ ...observed.evidence[0], observedAt: 'later' }] },
      ]);
      timeline.add({ project: 'p', actor: 'a', action: 'state_created' });
    }
    const page = store.briefing('p', 'user', timeline);
    expect(page.more).toBe(true);
    expect(page.events).toHaveLength(25);
    expect(page.events.every((e) => !e.finding.disposition)).toBe(true);
    store.acknowledge('p', 'user', page.through.event, page.through.activity, timeline);
    expect(store.briefing('p', 'user', timeline).events).toHaveLength(7);
    expect(store.briefing('other', 'user', timeline).events).toHaveLength(0);
    now += 8 * 86_400_000;
    store.clean();
    expect(store.memories('personal', 'test')).toEqual([]);
    now += 30 * 86_400_000;
    store.clean();
    expect(store.briefing('p', 'user', timeline).events).toHaveLength(0);
  } finally {
    timeline.close();
    store.db.close();
  }
});
it.each([
  [22, 7, 23, true],
  [22, 7, 6, true],
  [22, 7, 7, false],
  [9, 17, 12, true],
  [9, 17, 17, false],
  [9, 9, 9, false],
])('evaluates quiet hours %s to %s at %s UTC', (start, end, hour, expected) => {
  expect(quietAt({ start: Number(start), end: Number(end), snooze: 0 }, Date.UTC(2026, 1, 1, Number(hour)))).toBe(
    expected,
  );
});
it('recovers abandoned local worker leases and audits the terminal interruption after bounded retries', () => {
  const store = new CompanionStore(':memory:');
  try {
    const job = new CompanionJobs(store.db).schedule('p', 'x', 's', 'r', Date.now(), {
      actor: 'x',
      kind: 'local-member',
      expires: Date.now() + 99999,
    });
    store.db.prepare("UPDATE companion_jobs SET status='running',attempts=1 WHERE id=?").run(job.id);
    const recovered = new CompanionJobs(store.db);
    expect(recovered.list('p', 'x')[0].status).toBe('queued');
    store.db.prepare("UPDATE companion_jobs SET status='running',attempts=3 WHERE id=?").run(job.id);
    expect(new CompanionJobs(store.db).list('p', 'x')[0].status).toBe('failed');
  } finally {
    store.db.close();
  }
});

it('stops work when its authorization changes during execution and records no completed evidence', async () => {
  const store = new CompanionStore(':memory:');
  try {
    const queue = new CompanionJobs(store.db);
    queue.schedule('project', 'user', 'state', 'sha', Date.now(), {
      kind: 'local-member',
      actor: 'user',
      expires: Date.now() + 60_000,
    });
    let authorized = true;
    const run = queue.tick(
      () => authorized,
      async (_job, signal) => {
        await new Promise<void>((resolve) => {
          signal.addEventListener('abort', () => resolve(), { once: true });
        });
        return { summary: 'No longer authorized', diagnostics: [] };
      },
    );
    authorized = false;
    await run;
    expect(queue.list('project', 'user')[0]).toMatchObject({ status: 'failed', analysis: null });
    expect(queue.list('project', 'user')[0].detail).toContain('revoked');
  } finally {
    store.db.close();
  }
});

it('keeps content out of the memory audit and honors source retention when a note is deleted', () => {
  const store = new CompanionStore(':memory:');
  try {
    const input = {
      note: 'Private development preference',
      source: 'Personal review',
      pinned: false,
      days: 7,
      revision: null,
    };
    const row = store.save('personal', 'space', 'owner', input);
    store.save('personal', 'space', 'owner', { ...input, pinned: true }, { id: row.id, version: 1, moderate: false });
    store.remove('personal', 'space', 'owner', row.id, 2, false);
    const audit = store.history('personal', 'space');
    expect(audit.map((e) => e.action)).toEqual(['deleted', 'updated', 'created']);
    expect(JSON.stringify(audit)).not.toContain(input.note);
    expect(store.history('team', 'space')).toEqual([]);
  } finally {
    store.db.close();
  }
});

it('dispatches scheduled candidate checks at the pinned revision and protects stale, revoked, and restarted jobs', async () => {
  const f = await session({ token: randomBytes(32).toString('hex'), profile: 'sha256:' + 'b'.repeat(64) });
  const { call, base, a, b, admin } = f;
  const jobs = base + '/pip/jobs';
  try {
    async function prepare(name: string) {
      const state = await call(a.token, 'POST', base + '/states', { name, owner: 'Maintainer' });
      const saved = await call(a.token, 'PUT', base + '/states/' + state.id + '/file',
        { path: 'note.txt', content: name, revision: state.head });
      const report = await call(a.token, 'POST', base + '/integrations', { states: [state.id] });
      return { state: state.id, head: saved.revision, request: { report: report.id, revision: report.candidate, delaySeconds: 2 },
        checks: base + '/integrations/' + report.id + '/checks' };
    }
    const current = await prepare('Current'), stale = await prepare('Stale'), revoked = await prepare('Revoked');
    const due = await call(a.token, 'POST', jobs + '/candidate-check', current.request);
    expect(await call(a.token, 'POST', jobs + '/candidate-check', current.request)).toEqual(due);
    const staleJob = await call(a.token, 'POST', jobs + '/candidate-check', stale.request);
    const revokedJob = await call(b.token, 'POST', jobs + '/candidate-check', revoked.request);
    await call(b.token, 'DELETE', jobs + '/' + due.id, undefined, 404);
    await call(admin, 'PATCH', base + '/members/' + b.member.id, { role: 'reader' });
    await call(a.token, 'PUT', base + '/states/' + stale.state + '/file',
      { path: 'note.txt', content: 'Newer source', revision: stale.head });
    await f.restart();
    const getJob = async (token: string, id: string) => (await call(token, 'GET', jobs)).find((job: { id: string }) => job.id === id);
    await expect.poll(async () => (await getJob(a.token, due.id)).status, { timeout: 8000 }).toBe('complete');
    const check = (await call(a.token, 'GET', current.checks)).check;
    expect(check).toMatchObject({ status: 'queued', revision: current.request.revision });
    expect(await getJob(a.token, due.id)).toMatchObject({ kind: 'candidate_check', report: current.request.report, checkId: check.id, analysis: null });
    await expect.poll(async () => (await getJob(a.token, staleJob.id)).status, { timeout: 8000 }).toBe('failed');
    await expect.poll(async () => (await getJob(b.token, revokedJob.id)).detail, { timeout: 8000 }).toContain('revoked');
    expect((await call(a.token, 'GET', stale.checks)).check).toBeNull();
    expect((await call(a.token, 'GET', revoked.checks)).check).toBeNull();

    // Simulate process interruption after durable dispatch and before the Pip receipt was acknowledged.
    const storage = new DatabaseSync(join(f.root, 'companion.sqlite'));
    storage.prepare("UPDATE companion_jobs SET status='running',check_id=NULL WHERE id=?").run(due.id);
    storage.close();
    await f.restart();
    await expect.poll(async () => (await getJob(a.token, due.id)).status, { timeout: 8000 }).toBe('complete');
    expect((await getJob(a.token, due.id)).checkId).toBe(check.id);
    expect((await call(a.token, 'GET', current.checks)).check.id).toBe(check.id);
  } finally { await f.close(); }
}, 30_000);

it('resumes a persisted review summary, keeps delivery quiet and prevents cross-member task access', async () => {
  const f = await session();
  const { call, a, b, base } = f;
  try {
    const state = await call(a.token, 'POST', base + '/states', { name: 'Session', owner: 'Luca' });
    await call(a.token, 'PUT', base + '/states/' + state.id + '/file', { path: 'src/session.ts', revision: state.head,
      content: 'export interface Session { user: string; optional?: boolean }' });
    const report = await call(a.token, 'POST', base + '/integrations', { states: [state.id] });
    await call(a.token, 'POST', base + '/integrations/' + report.id + '/notes', { text: 'Ready to review', revision: report.candidate });
    const pip = base + '/pip';
    const request = { report: report.id, revision: report.candidate, delaySeconds: 2, requestKey: 'bf63b298-e831-4032-991b-c47ff15775a7' };
    const job = await call(a.token, 'POST', pip + '/jobs/candidate-review', request);
    expect(await call(a.token, 'POST', pip + '/jobs/candidate-review', request)).toEqual(job);
    await call(b.token, 'PATCH', pip + '/jobs/' + job.id, { paused: true }, 404);
    await call(a.token, 'PATCH', pip + '/jobs/' + job.id, { paused: true });
    await call(a.token, 'PUT', pip + '/briefing/policy', { start: 0, end: 0, snooze: Date.now() + 60_000 });
    await f.restart();
    expect((await call(a.token, 'GET', pip + '/jobs'))[0]).toMatchObject({ status: 'paused', kind: 'candidate_review' });
    await call(a.token, 'PATCH', pip + '/jobs/' + job.id, { paused: false });
    await expect.poll(async () => (await call(a.token, 'GET', pip + '/jobs'))[0].status, { timeout: 8000 }).toBe('complete');
    expect((await call(a.token, 'GET', pip + '/briefing')).scheduled).toEqual([]);
    await call(a.token, 'PUT', pip + '/briefing/policy', { start: 0, end: 0, snooze: 0 });
    expect((await call(a.token, 'GET', pip + '/briefing')).scheduled).toMatchObject([
      { id: job.id, status: 'complete', revision: report.candidate, detail: expect.stringContaining('1 revision-linked notes') },
    ]);
    await call(b.token, 'PUT', pip + '/jobs/' + job.id + '/acknowledge', undefined, 404);
    await call(a.token, 'PUT', pip + '/jobs/' + job.id + '/acknowledge');
    expect((await call(a.token, 'GET', pip + '/briefing')).scheduled).toEqual([]);
    expect(await call(a.token, 'POST', pip + '/jobs/candidate-review', request)).toEqual(job);
    expect(await call(b.token, 'GET', pip + '/jobs')).toEqual([]);
  } finally { await f.close(); }
}, 30_000);

it('backs off transient failures and bounds attempts without repeating a completed request', async () => {
  const store = new CompanionStore(':memory:');
  let now = 1000;
  try {
    const jobs = new CompanionJobs(store.db, () => now);
    const grant = { actor: 'owner', kind: 'local-member' as const, expires: now + 60_000 };
    const job = jobs.schedule('project', 'owner', 'state', 'sha', now, grant, undefined, 'request-one');
    const fail = async () => { throw new InputError('Temporarily unavailable', 503); };
    await jobs.tick(() => true, fail);
    expect(jobs.list('project', 'owner')[0]).toMatchObject({ due: 3000, attempts: 1, status: 'queued' });
    await jobs.tick(() => true, fail);
    expect(jobs.list('project', 'owner')[0].attempts).toBe(1);
    now = 3000;
    await jobs.tick(() => true, fail);
    expect(jobs.list('project', 'owner')[0]).toMatchObject({ due: 7000, attempts: 2, status: 'queued' });
    now = 7000;
    await jobs.tick(() => true, fail);
    expect(jobs.list('project', 'owner')[0]).toMatchObject({ attempts: 3, status: 'failed' });
    expect(jobs.schedule('project', 'owner', 'state', 'sha', now, grant, undefined, 'request-one')).toEqual(job);
    expect(jobs.history('project', 'owner', job.id).map(item => item.status)).toEqual([
      'queued', 'running', 'queued', 'running', 'queued', 'running', 'failed',
    ]);
  } finally { store.db.close(); }
});

it.each(['revoked','expired','cancelled','complete'])('resumes one recurring occurrence per interval and stops when %s', async outcome => {
  let now = 1000;
  const store = new CompanionStore(':memory:', () => now);
  try {
    let queue = new CompanionJobs(store.db, () => now);
    const grant = {actor:'member',kind:'local-member' as const,expires:150000};
    const candidate = {report:'candidate',kind:'candidate_review' as const};
    const schedule = () => queue.schedule('tenant','private','','sha',now,grant,candidate,'request',
      {occurrences:3,intervalSeconds:60});
    const {id} = schedule();
    expect(schedule().id).toBe(id);
    let authorized = true, runs = 0;
    const run = () => queue.tick((g, p) => authorized && g.actor === 'member' && p === 'tenant', async () => {
      runs++;
      return {summary:'Read-only review',diagnostics:null};
    });
    await Promise.all([run(),run()]);
    queue = new CompanionJobs(store.db, () => now);
    const second = queue.list('tenant','private').find(j => j.occurrence === 2)!;
    expect(second).toMatchObject({series:id,status:'queued'});
    expect(queue.list('other','private')).toEqual([]);
    expect(queue.list('tenant','other')).toEqual([]);
    expect(() => queue.cancel('other','private',second.id)).toThrow();
    expect(queue.briefing('tenant','private',true)).toEqual([]);
    expect(queue.briefing('tenant','private',false)).toMatchObject([{id}]);
    queue.pause('tenant','private',second.id,true);
    now = second.due;
    await run();
    expect(runs).toBe(1);
    queue.pause('tenant','private',second.id,false);
    if (outcome === 'revoked') authorized = false;
    if (outcome === 'expired') now = grant.expires;
    if (outcome === 'cancelled') queue.cancel('tenant','private',second.id);
    await run();
    now += 60000;
    await run();
    await run();
    expect(runs).toBe(outcome === 'complete' ? 3 : 1);
    expect(queue.list('tenant','private').filter(j => j.status === 'queued')).toEqual([]);
    expect(queue.list('tenant','private').find(j => j.id === second.id)?.status)
      .toBe(outcome === 'complete' ? 'complete' : outcome === 'cancelled' ? 'cancelled' : 'failed');
  } finally {store.db.close();}
});

it('filters the trusted task catalog, enforces selected-team grants despite other project access, and persists private preferences',async()=>{
 const f=await session(),{call,a,b,admin}=f;
 try{
 const org='/organizations/'+(await call(a.token,'POST','/organizations',{name:'Scoped tasks'})).id;
 const invitation=await call(a.token,'POST',org+'/invitations');await call(b.token,'POST','/organizations/join',{code:invitation.code});
 const p=await call(a.token,'POST',org+'/projects',{name:'Team scheduling'}),base='/projects/'+p.id;
 const team=(await call(a.token,'POST',org+'/teams',{name:'Platform'})).id;
 const other=(await call(a.token,'POST',org+'/teams',{name:'Other project access'})).id;
 for(const t of [team,other]){
  await call(a.token,'PUT',org+'/teams/'+t+'/members',{actor:b.member.id,enabled:true});
  await call(a.token,'PUT',org+'/teams/'+t+'/projects/'+p.id,{role:'contributor'});
 }
 const catalog=await call(b.token,'GET',base+'/pip/task-catalog');
 expect(catalog.teams.map((row:{id:string})=>row.id).sort()).toEqual([team,other].sort());
 expect(catalog.tasks.find((row:{kind:string})=>row.kind==='candidate_check').canSchedule).toBe(false);
 const state=await call(b.token,'POST',base+'/states',{name:'Scoped state',owner:'Shay'});
 const job={state:state.id,revision:state.head,delaySeconds:2};
 const scoped=await call(b.token,'POST',base+'/pip/jobs',{...job,team,requestKey:'28f5b322-8cb7-4359-a47e-20b94365a021'});
 await call(b.token,'POST',base+'/pip/jobs',{...job,requestKey:'28f5b322-8cb7-4359-a47e-20b94365a021'},409);
 const projectJob=await call(b.token,'POST',base+'/pip/jobs',job);expect(projectJob.id).not.toBe(scoped.id);
 await call(b.token,'POST',base+'/pip/jobs',{...job,team:'8b5d26f4-9f8c-4980-a71b-e56e8f4e8391'},403);
 const db=new DatabaseSync(join(f.root,'companion.sqlite'));
 const scopedGrant=JSON.parse(String(db.prepare('SELECT grant_json FROM companion_jobs WHERE id=?').get(scoped.id)?.grant_json));
 const projectGrant=JSON.parse(String(db.prepare('SELECT grant_json FROM companion_jobs WHERE id=?').get(projectJob.id)?.grant_json));db.close();
 expect(scopedGrant.epoch).toBe(projectGrant.epoch+':team:'+team); // A pre-upgrade worker fails closed.
 await call(a.token,'PUT',org+'/teams/'+team+'/members',{actor:b.member.id,enabled:false});
 await expect.poll(async()=>(await call(b.token,'GET',base+'/pip/jobs')).find((row:{id:string})=>row.id===scoped.id)?.detail,{timeout:10000}).toContain('revoked');
 await expect.poll(async()=>(await call(b.token,'GET',base+'/pip/jobs')).find((row:{id:string})=>row.id===projectJob.id)?.status,{timeout:10000}).toBe('complete');
 await call(b.token,'POST',base+'/pip/jobs/'+scoped.id+'/retry',{revision:state.head,confirm:true},403);
 expect(await call(a.token,'GET',base+'/pip/jobs/'+scoped.id+'/history',undefined,404)).toBeDefined();
 const route=base+'/pip/notifications';
 await call(b.token,'PUT',route,{version:0,enabledKinds:[]});
 await call(b.token,'PUT',route,{version:0,enabledKinds:['analysis']},409);
 await call(b.token,'PUT',route,{version:1,enabledKinds:['shell']},400);
 await f.restart();expect(await call(b.token,'GET',route)).toEqual({version:1,enabledKinds:[]});
 expect((await call(admin,'GET',route)).enabledKinds).toHaveLength(3);
 }finally{await f.close();}
},30000);

it('exports bounded private task/history pages with restart-stable signed cursors and current authorization',async()=>{
 const f=await session(),{call,a,b,base,admin}=f;
 try{
 const state=await call(a.token,'POST',base+'/states',{name:'Exports',owner:'Luca'});
 for(let i=0;i<5;i++){const job=await call(a.token,'POST',base+'/pip/jobs',{state:state.id,revision:state.head,delaySeconds:3600,requestKey:crypto.randomUUID()});await call(a.token,'DELETE',base+'/pip/jobs/'+job.id);}
 await call(b.token,'POST',base+'/pip/jobs',{state:state.id,revision:state.head,delaySeconds:3600});
 const url=base+'/pip/jobs/export';const first=await call(a.token,'GET',url+'?limit=2');expect(first.items).toHaveLength(2);expect(first.items[0].history.map((h:{status:string})=>h.status)).toEqual(['queued','cancelled']);
 expect(JSON.stringify(first)).not.toMatch(/grant_json|epoch|issuer|subject|authorizationExpires/);
 await call(b.token,'GET',url+'?cursor='+first.next,undefined,400);
 await call(a.token,'GET',url+'?cursor='+first.next+'x',undefined,400);
 await call(a.token,'GET',url+'?cursor='+first.next+'&limit=3',undefined,400);
 await call(a.token,'GET',url+'?limit=21',undefined,400);
 await f.restart();let cursor=first.next;const ids=first.items.map((row:{id:string})=>row.id);
 while(cursor){const page=await call(a.token,'GET',url+'?cursor='+cursor);ids.push(...page.items.map((row:{id:string})=>row.id));cursor=page.next;}
 expect(ids).toHaveLength(5);expect(new Set(ids).size).toBe(5);expect(ids).toEqual([...ids].sort());
 expect((await call(b.token,'GET',url)).items).toHaveLength(1);
 await call(admin,'PATCH',base+'/members/'+a.member.id,{role:null});
 await call(a.token,'GET',url+'?cursor='+first.next,undefined,404);
 }finally{await f.close();}
},30000);

it('exports opt-in source results with secret omissions, scoped cursors and no execution side effects',async()=>{
 const f=await session(),{call,a,b,base,admin}=f;
 const db=new DatabaseSync(join(f.root,'companion.sqlite'));
 try{
 const state=await call(a.token,'POST',base+'/states',{name:'Source export',owner:'Luca'});
 for(let i=0;i<5;i++){
  const job=await call(a.token,'POST',base+'/pip/jobs',{state:state.id,revision:state.head,delaySeconds:3600,requestKey:crypto.randomUUID()});
  await call(a.token,'DELETE',base+'/pip/jobs/'+job.id);
 }
 db.prepare('UPDATE companion_jobs SET detail=?,analysis=?').run('secret=never-export-this',JSON.stringify([
  {path:'src/session.ts',line:1,code:2322,message:'Type mismatch',hiddenPrompt:'do not export'},
  {path:'src/secret.ts',line:2,code:1,message:'Bearer private-token'},
 ]));
 const before=JSON.stringify(db.prepare('SELECT * FROM companion_jobs ORDER BY id').all());
 const history=JSON.stringify(db.prepare('SELECT * FROM job_history').all());
 const url=base+'/pip/jobs/results/export',metadata=base+'/pip/jobs/export';
 const page=await call(a.token,'GET',url+'?limit=1');
 expect(page.project).toBe(base.split('/').pop());
 expect(page.items[0]).toMatchObject({revision:state.head,detail:null,analysis:[
  {path:'src/session.ts',line:1,code:2322,message:'Type mismatch'},
  {path:'src/secret.ts',line:2,code:1,message:null},
 ],omitted:['detail','analysis.1.message']});
 expect(JSON.stringify(page)).not.toMatch(/never-export|private-token|hiddenPrompt|grant_json|epoch/);
 const meta=await call(a.token,'GET',metadata+'?limit=1');
 expect(meta.items[0]).not.toHaveProperty('detail');
 await call(a.token,'GET',metadata+'?cursor='+page.next,undefined,400);
 await call(a.token,'GET',url+'?cursor='+meta.next,undefined,400);
 await call(b.token,'GET',url+'?cursor='+page.next,undefined,400);
 await call(a.token,'GET',url+'?cursor='+page.next+'x',undefined,400);
 await call(a.token,'GET',url+'?cursor='+page.next+'&limit=2',undefined,400);
 const decoded=JSON.parse(Buffer.from(page.next.split('.')[0],'base64url').toString());
 const expired=Buffer.from(JSON.stringify({...decoded,expires:Date.now()-1})).toString('base64url');
 const key=Buffer.from(String(db.prepare('SELECT secret FROM companion_export_key WHERE id=1').get()!.secret),'hex');
 const signature=createHmac('sha256',key).update(expired).digest('base64url');
 await call(a.token,'GET',url+'?cursor='+expired+'.'+signature,undefined,400);
 const foreign=await call(admin,'POST','/projects',{name:'Other'});
 await call(a.token,'GET','/projects/'+foreign.id+'/pip/jobs/results/export?cursor='+page.next,undefined,404);
 await f.restart();
 expect((await call(a.token,'GET',url+'?cursor='+page.next)).items).toHaveLength(1);
 expect(JSON.stringify(db.prepare('SELECT * FROM companion_jobs ORDER BY id').all())).toBe(before);
 expect(JSON.stringify(db.prepare('SELECT * FROM job_history').all())).toBe(history);
 db.prepare("UPDATE companion_jobs SET analysis='{'").run();
 await call(a.token,'GET',url,undefined,409);
 expect((await call(a.token,'GET',metadata)).items).toHaveLength(5);
 for(const malformed of ['{',JSON.stringify([{path:'file.ts',line:-1,code:1,message:'bad'}]),JSON.stringify([{path:'file.ts',line:1,code:1,message:'x'.repeat(8193)}]),JSON.stringify([{path:'file.ts',line:1,code:1,message:'€'.repeat(3000)}])]){
  db.prepare('UPDATE companion_jobs SET analysis=?').run(malformed);
  await call(a.token,'GET',url,undefined,409);
 }
 const large=JSON.stringify(Array.from({length:7},()=>({path:'file.ts',line:1,code:1,message:'x'.repeat(8000)})));
 db.prepare('UPDATE companion_jobs SET analysis=?,detail=?').run(large,'Summary');
 await call(a.token,'GET',url+'?limit=5',undefined,413);
 // Each field fits its bound, but the aggregate can require a smaller page.
 expect((await call(a.token,'GET',url+'?limit=1')).items).toHaveLength(1);
 db.prepare('UPDATE companion_jobs SET analysis=?,detail=?').run('[]','x'.repeat(8193));
 await call(a.token,'GET',url,undefined,409);
 await call(admin,'PATCH',base+'/members/'+a.member.id,{role:null});
 await call(a.token,'GET',url+'?cursor='+page.next,undefined,404);
 }finally{db.close();await f.close();}
},30000);
