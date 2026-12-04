import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as pause } from 'node:timers/promises';
import { expect, it } from 'vitest';
import { createApi } from './server.ts';
import { KeyVault } from './builder-provider.ts';
import { git } from './git.ts';

async function fixture(transport?: typeof fetch) {
  const root = await mkdtemp(join(tmpdir(), 'dualstate-team-'));
  const admin = randomBytes(24).toString('hex');
  const builderKey = randomBytes(32).toString('base64');
  const start = () => createApi({ root, token: admin, builderKey, providerTransport: transport });
  let api = await start();
  async function call(
    token: string,
    method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH',
    path: string,
    body?: object,
    status: number | number[] = 200,
  ) {
    const response = await api.inject({
      method,
      url: '/api' + path,
      headers: { authorization: 'Bearer ' + token },
      payload: body,
    });
    expect(Array.isArray(status) ? status : [status], response.body).toContain(response.statusCode);
    return response.json();
  }
  const starter = await call(admin, 'POST', '/projects', { name: 'Personal' });
  const member = async (name: string) =>
    (await call(admin, 'POST', '/projects/' + starter.id + '/members', { name, role: 'reader' })).token as string;
  return {
    listen: () => api.listen({ host: '127.0.0.1', port: 0 }),
    root,
    restart: async () => { await api.close(); api = await start(); },
    admin,
    call,
    member,
    close: async () => {
      await api.close();
      await rm(root, { recursive: true, force: true });
    },
  };
}

it('isolates organization and project grants, scoped invitations, team membership and shared discussions', async () => {
  const f = await fixture();
  const { call, member } = f;
  try {
    const a = await member('Owner'),
      b = await member('Reviewer'),
      outsider = await member('Different organization');
    const org = '/organizations/' + (await call(a, 'POST', '/organizations', { name: 'Release engineering' })).id;
    const foreign = '/organizations/' + (await call(outsider, 'POST', '/organizations', { name: 'Other team' })).id;
    await call(outsider, 'GET', org, undefined, 404);
    const invite = await call(a, 'POST', org + '/invitations');
    await call(b, 'POST', '/organizations/join', { code: invite.code });
    await call(outsider, 'POST', '/organizations/join', { code: invite.code }, 404);
    const revoked = await call(a, 'POST', org + '/invitations');
    await call(a, 'DELETE', org + '/invitations/' + revoked.id);
    await call(outsider, 'POST', '/organizations/join', { code: revoked.code }, 404);
    const team = (await call(a, 'POST', org + '/teams', { name: 'Editors' })).id;
    const otherTeam = (await call(outsider, 'POST', foreign + '/teams', { name: 'Other' })).id;
    const person = (await call(b, 'GET', '/access/session')).actor.id;
    const project = await call(a, 'POST', org + '/projects', { name: 'Private release' });
    const base = '/projects/' + project.id;
    await call(b, 'GET', base, undefined, 404);
    await call(a, 'PUT', org + '/teams/' + otherTeam + '/members', { actor: person, enabled: true }, 404);
    await call(a, 'PUT', org + '/teams/' + team + '/members', { actor: person, enabled: true });
    const roleRoute = org + '/members/' + person + '/administrator';
    await call(b, 'PUT', roleRoute, { enabled: true }, 403);
    await call(a, 'PUT', roleRoute, { enabled: true });
    await call(b, 'POST', org + '/teams', { name: 'Documentation' });
    await call(b, 'GET', org + '/github', undefined, 403);
    await call(b, 'GET', base, undefined, 404);
    await call(a, 'PUT', roleRoute, { enabled: false });
    await call(b, 'POST', org + '/teams', { name: 'Denied' }, 403);
    const grant = org + '/teams/' + team + '/projects/' + project.id;
    await call(b, 'PUT', grant, { role: 'maintainer' }, 403);
    await call(a, 'PUT', grant, { role: 'reader' });
    await call(b, 'GET', base);
    await call(b, 'POST', base + '/states', { name: 'Feature', owner: 'Reviewer' }, 403);
    await call(a, 'PUT', grant, { role: 'contributor' });
    const state = await call(b, 'POST', base + '/states', { name: 'Feature', owner: 'Reviewer' });
    const room = await call(b, 'POST', base + '/spaces', {
      state: state.id,
      revision: state.head,
      title: 'Contract review',
      kind: 'discussion',
    });
    const post = base + '/spaces/' + room.id + '/messages';
    const unauthorized = (await call(outsider, 'GET', '/access/session')).actor.id;
    await call(b, 'POST', post, { text: 'Unrelated project member', mention: unauthorized }, 400);
    await call(b, 'POST', post, { text: 'Please review this revision.', mention: person });
    expect(await call(b, 'GET', base + '/spaces/mentions')).toEqual([
      expect.objectContaining({ room: room.id, revision: state.head, name: 'Reviewer' }),
    ]);
    await call(outsider, 'GET', base + '/spaces/mentions', undefined, 404);
    await call(outsider, 'GET', base + '/spaces/' + room.id, undefined, 404);
    await call(a, 'DELETE', org + '/members/' + person);
    await call(b, 'GET', base + '/spaces/' + room.id, undefined, 404);
    await call(b, 'GET', base + '/spaces/mentions', undefined, 404);
    expect((await call(b, 'GET', '/access/session')).roles[project.id]).toBeUndefined();
  } finally {
    await f.close();
  }
});

it('streams a credential-scoped draft from a controlled provider, retains its SHA and protects the private conversation', async () => {
  const secret = randomBytes(25).toString('hex');
  const f = await fixture(async (url, init) => {
    expect(init?.headers).toMatchObject({ Authorization: 'Bearer ' + secret });
    if (String(url).endsWith('/models')) return Response.json({ data: [{ id: 'controlled-model' }] });
    expect(String(url)).toBe('https://api.openai.com/v1/chat/completions');
    expect(JSON.parse(String(init?.body)).messages.at(-1).content).toContain('original source');
    return new Response('data: {"choices":[{"delta":{"content":"replacement"}}]}\n\ndata: [DONE]\n\n');
  });
  const { call, admin } = f;
  try {
    const viewer = await f.member('Viewer');
    const project = await call(admin, 'POST', '/projects', {
      name: 'Builder',
      files: [{ path: 'demo.ts', content: '// original source' }],
    });
    const base = '/projects/' + project.id;
    const state = await call(admin, 'POST', base + '/states', { name: 'Draft state', owner: 'Owner' });
    const room = await call(admin, 'POST', base + '/spaces', {
      state: state.id,
      revision: state.head,
      title: 'Draft',
      kind: 'assistant',
    });
    const route = base + '/spaces/' + room.id;
    const send = {
      provider: 'openai',
      model: 'controlled-model',
      text: 'Propose a replacement',
      path: 'demo.ts',
      draft: true,
    };
    await call(admin, 'POST', route + '/messages', send, 409);
    await call(admin, 'PUT', '/builder/providers/openai', { key: secret });
    expect(await call(viewer, 'GET', '/builder/providers')).toMatchObject({ connected: [] });
    const db = new DatabaseSync(join(f.root, 'builder.sqlite'));
    try {
      expect(String(db.prepare('SELECT cipher FROM credentials').get()?.cipher)).not.toContain(secret);
    } finally {
      db.close();
    }
    const reader = await call(admin, 'POST', base + '/members', { name: 'Reader', role: 'reader' });
    await call(reader.token, 'GET', route, undefined, 404);
    await call(admin, 'POST', route + '/messages', send);
    let status = '';
    for (let i = 0; i < 50; i++) {
      const row = (await call(admin, 'GET', route)).messages.at(-1);
      status = row.status;
      if (status === 'draft') {
        expect(row).toMatchObject({ revision: state.head, text: 'replacement', path: 'demo.ts' });
        break;
      }
      await pause(20);
    }
    expect(status).toBe('draft');
    const proposal = (await call(admin, 'GET', route)).messages.at(-1);
    const disposition = route + '/proposals/' + proposal.id + '/disposition';
    const teammate = await call(admin, 'POST', base + '/members', { name: 'Teammate', role: 'contributor' });
    await call(teammate.token, 'POST', disposition, {status:'rejected'}, 404);
    await call(admin, 'POST', disposition, {status:'rejected'});
    expect((await call(admin, 'GET', route)).messages.at(-1)).toMatchObject({status:'rejected', revision:state.head});
    await call(admin, 'POST', disposition, {status:'draft'});
    expect((await call(admin, 'GET', route)).messages.at(-1).status).toBe('draft');
    expect((await call(admin, 'GET', base + '/states/' + state.id + '/file?path=demo.ts')).content).toBe(
      '// original source',
    );
    await call(admin, 'DELETE', '/builder/providers/openai');
    await call(admin, 'POST', route + '/messages', send, 409);
  } finally {
    await f.close();
  }
});
it('binds encrypted credentials to the actor and provider', () => {
  const vault = new KeyVault(randomBytes(32).toString('base64'));
  const cipher = vault.seal('secret', 'first/openrouter');
  expect(vault.open(cipher, 'first/openrouter')).toBe('secret');
  expect(() => vault.open(cipher, 'second/openrouter')).toThrow('unavailable');
});

it('records exact Git file preservation evidence, enforces maintainer roles and blocks only the constrained candidate', async () => {
  const f = await fixture();
  const { call, admin } = f;
  try {
    const project = await call(admin, 'POST', '/projects', {
      name: 'Review',
      files: [
        { path: 'contract.ts', content: 'export const version=1' },
        { path: 'readme.md', content: 'guide' },
      ],
    });
    const base = '/projects/' + project.id;
    const contributor = await call(admin, 'POST', base + '/members', { name: 'Contributor', role: 'contributor' });
    const state = await call(admin, 'POST', base + '/states', { name: 'Version two', owner: 'Designer' });
    await call(admin, 'PUT', base + '/states/' + state.id + '/file', {
      path: 'contract.ts',
      content: 'export const version=2',
      revision: state.head,
    });
    const candidate = await call(admin, 'POST', base + '/integrations', { states: [state.id] });
    const url = base + '/integrations/' + candidate.id;
    const body = { candidate: candidate.candidate, path: 'contract.ts', description: 'Clients depend on this version' };
    await call(contributor.token, 'POST', url + '/intents', body, 403);
    await call(admin, 'POST', url + '/intents', { ...body, candidate: '0'.repeat(40) }, 409);
    await call(admin, 'POST', url + '/intents', { ...body, path: 'absent.ts' }, 404);
    await call(admin, 'POST', url + '/intents', { ...body, path: 'readme.md' });
    await call(admin, 'POST', url + '/intents', body);
    const passport = await call(admin, 'GET', url + '/passport');
    expect(passport.pathIntents.map((r: { status: string }) => r.status)).toEqual(['preserved', 'changed']);
    expect(passport.pathIntents[1]).toMatchObject({ base: project.stable, revision: candidate.candidate });
    const pip = await call(admin, 'GET', base + '/pip');
    expect(pip.findings).toContainEqual(
      expect.objectContaining({
        rule: 'intent',
        severity: 'blocker',
        evidence: [expect.objectContaining({ revision: candidate.candidate, paths: ['contract.ts'] })],
      }),
    );
    await call(admin, 'POST', url + '/approve', { candidate: candidate.candidate }, 409);
    expect((await call(admin, 'GET', base)).stable).toBe(project.stable);
  } finally {
    await f.close();
  }
});

it('cancels a streaming response on command and again when a contributor loses project access', async () => {
  let stops = 0;
  const f = await fixture(async (url, init) => {
    if (String(url).endsWith('/models')) return Response.json({ data: [{ id: 'controlled' }] });
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"partial"}}]}\n\n'));
        init!.signal!.addEventListener(
          'abort',
          () => {
            stops++;
            controller.error(new Error('aborted'));
          },
          { once: true },
        );
      },
    });
    return new Response(body);
  });
  const { call, admin } = f;
  try {
    const project = await call(admin, 'POST', '/projects', { name: 'Limited' });
    const base = '/projects/' + project.id;
    const person = await call(admin, 'POST', base + '/members', { name: 'Engineer', role: 'contributor' });
    const state = await call(person.token, 'POST', base + '/states', { name: 'Active', owner: 'Engineer' });
    const room = await call(person.token, 'POST', base + '/spaces', {
      state: state.id,
      revision: state.head,
      title: 'Live review',
      kind: 'assistant',
    });
    const route = base + '/spaces/' + room.id;
    await call(person.token, 'PUT', '/builder/providers/openrouter', { key: randomBytes(24).toString('hex') });
    const start = () =>
      call(person.token, 'POST', route + '/messages', { text: 'Review', provider: 'openrouter', model: 'controlled' });
    await start();
    await expect.poll(async () => (await call(person.token, 'GET', route)).messages.at(-1)?.text).toBe('partial');
    const origin = await f.listen();
    const response = await fetch(origin + '/api' + route + '/live', {
      headers: { authorization: 'Bearer ' + person.token },
      signal: AbortSignal.timeout(3000),
    });
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
    expect((await reader.read()).value).toContain('"snapshot":"partial"');
    await call(person.token, 'POST', route + '/cancel');
    expect((await reader.read()).done).toBe(true);
    await expect.poll(async () => (await call(person.token, 'GET', route)).messages.at(-1)?.status).toBe('cancelled');
    const cancelled = (await call(person.token, 'GET', route)).messages.at(-1);
    expect(cancelled.attempt).toEqual({model:'controlled', draft:false, includeImpact:false, retryText:'Review'});
    expect(cancelled.revision).toBe(state.head);
    await call(person.token, 'PUT', base + '/states/' + state.id + '/file',
      {path:'entry.ts', revision:state.head, content:'export const version = 2;'});
    await call(person.token, 'POST', route + '/messages', {
      text:cancelled.attempt.retryText, provider:'openrouter', model:cancelled.attempt.model, expectedRevision:cancelled.revision,
    }, 409);
    await start();
    await call(admin, 'PATCH', base + '/members/' + person.member.id, { role: null });
    await expect.poll(() => stops).toBe(2);
    await call(person.token, 'GET', route, undefined, 404);
  } finally {
    await f.close();
  }
});

it('reviews four file operations and commits them atomically with a private recoverable receipt', async () => {
  const changes = [
    { kind: 'add', path: 'added.ts', content: 'export const added = 1;\n' },
    { kind: 'update', path: 'main.ts', content: 'export const main = 2;\n' },
    { kind: 'rename', path: 'from.ts', to: 'to.ts' },
    { kind: 'delete', path: 'obsolete.ts' },
  ];
  const f = await fixture(async (url, init) => {
    if (String(url).endsWith('/models')) return Response.json({ data: [{ id: 'controlled' }] });
    const context = JSON.parse(JSON.parse(String(init?.body)).messages.at(-1).content);
    expect(context.files.map((file: { path: string }) => file.path)).toEqual(['added.ts', 'main.ts', 'from.ts', 'to.ts', 'obsolete.ts']);
    expect(context.files[0].content).toBeNull();
    return new Response('data: ' + JSON.stringify({ choices: [{ delta: { content: JSON.stringify({ changes }) } }] }) + '\n\ndata: [DONE]\n\n');
  });
  const { call, admin } = f;
  try {
    const project = await call(admin, 'POST', '/projects', {
      name: 'Atomic Builder', files: [{ path: 'main.ts', content: 'export const main = 1;\n' },
        { path: 'from.ts', content: 'export const moved = 1;\n' }, { path: 'obsolete.ts', content: '// old\n' }],
    });
    const base = '/projects/' + project.id;
    const owner = await call(admin, 'POST', base + '/members', { name: 'Proposer', role: 'contributor' });
    const teammate = await call(admin, 'POST', base + '/members', { name: 'Teammate', role: 'contributor' });
    const state = await call(owner.token, 'POST', base + '/states', { name: 'Review state', owner: 'Proposer' });
    const room = await call(owner.token, 'POST', base + '/spaces', { state: state.id, revision: state.head, title: 'Changes', kind: 'assistant' });
    const route = base + '/spaces/' + room.id;
    const stateUrl = base + '/states/' + state.id;
    await call(owner.token, 'PUT', '/builder/providers/openai', { key: randomBytes(24).toString('hex') });
    const submit = async () => {
      await call(owner.token, 'POST', route + '/messages', { provider: 'openai', model: 'controlled', text: 'Change all selected files',
        changePaths: ['added.ts', 'main.ts', 'from.ts', 'to.ts', 'obsolete.ts'], expectedRevision: state.head });
      let result;
      await expect.poll(async () => {
        result = (await call(owner.token, 'GET', route)).messages.at(-1);
        return result.status;
      }).toBe('draft');
      return route + '/proposals/' + result!.id;
    };
    const proposal = await submit(), stale = await submit();
    const review = await call(owner.token, 'GET', proposal);
    const accept = { revision: state.head, confirm: true };
    expect(review).toMatchObject({ status: 'draft', stale: false, receipt: null, files: [
      { kind: 'add', before: null, after: changes[0].content },
      { kind: 'update', before: 'export const main = 1;\n', after: changes[1].content },
      { kind: 'rename', to: 'to.ts', before: 'export const moved = 1;\n', after: 'export const moved = 1;\n' },
      { kind: 'delete', after: null },
    ] });
    await call(teammate.token, 'GET', proposal, undefined, 404);
    await call(teammate.token, 'POST', proposal + '/apply', accept, 404);
    await call(owner.token, 'POST', proposal + '/apply', { revision: state.head }, 400);
    await call(owner.token, 'POST', proposal + '/disposition', { status: 'rejected' });
    await call(owner.token, 'POST', proposal + '/apply', accept, 409);
    await call(owner.token, 'POST', proposal + '/disposition', { status: 'draft' });

    const folder = join(f.root, project.id, 'work', state.id);
    const lockedIndex = resolve(folder, (await git(folder, 'rev-parse', '--git-path', 'index')).trim()) + '.lock';
    await writeFile(lockedIndex, '', { flag: 'wx' });
    try {
      await call(owner.token, 'POST', proposal + '/apply', accept, 409);
      expect((await call(owner.token, 'GET', proposal)).receipt).toBeNull();
      expect((await git(folder, 'rev-parse', 'HEAD')).trim()).toBe(state.head);
      expect(await git(folder, 'status', '--porcelain')).toBe('');
      expect(await call(owner.token, 'GET', stateUrl + '/files')).toEqual(['from.ts', 'main.ts', 'obsolete.ts']);
    } finally { await rm(lockedIndex, { force: true }); }

    await call(admin, 'PATCH', base + '/members/' + owner.member.id, { role: 'reader' });
    await call(owner.token, 'POST', proposal + '/apply', accept, 403);
    await call(admin, 'PATCH', base + '/members/' + owner.member.id, { role: 'contributor' });
    const attempts = await Promise.all([call(owner.token, 'POST', proposal + '/apply', accept, [200, 409]),
      call(owner.token, 'POST', proposal + '/apply', accept, [200, 409])]);
    expect(attempts.filter(result => result.replayed === false)).toHaveLength(1);
    const applied = attempts.find(result => result.replayed === false);
    expect(applied).toMatchObject({ state: state.id, replayed: false, receipt: { base: state.head, actor: owner.member.id } });
    expect((await git(folder, 'rev-parse', 'HEAD^')).trim()).toBe(state.head);
    expect(await call(owner.token, 'GET', stateUrl + '/files')).toEqual(['added.ts', 'main.ts', 'to.ts']);
    expect((await call(owner.token, 'GET', stateUrl + '/file?path=to.ts')).content).toBe('export const moved = 1;\n');
    expect((await call(owner.token, 'GET', base)).stable).toBe(project.stable);
    expect((await call(owner.token, 'GET', stale)).stale).toBe(true);
    await call(owner.token, 'POST', stale + '/apply', accept, 409);
    await call(owner.token, 'POST', proposal + '/disposition', { status: 'rejected' }, 409);

    // Reproduce a process interruption after the Git advance but before the receipt acknowledgement.
    const db = new DatabaseSync(join(f.root, 'workspace.sqlite'));
    db.prepare('UPDATE builder_applications SET completed=0').run();
    db.close();
    await f.restart();
    expect((await call(owner.token, 'GET', proposal)).receipt).toEqual(applied.receipt);
    expect(await call(owner.token, 'POST', proposal + '/apply', accept)).toMatchObject({ replayed: true, receipt: applied.receipt });
  } finally { await f.close(); }
});

it('reports provider throttling and rejects out-of-scope or conflicting multi-file responses without publishing', async () => {
  const results: (number | object)[] = [429,
    { changes: [{ kind: 'delete', path: 'secret.ts' }] },
    { changes: [{ kind: 'update', path: 'main.ts', content: 'changed' }, { kind: 'delete', path: 'main.ts' }] },
    { changes: [{ kind: 'add', path: 'main.ts/child.ts', content: 'collision' }] }];
  const f = await fixture(async url => {
    if (String(url).endsWith('/models')) return Response.json({ data: [{ id: 'controlled' }] });
    const next = results.shift();
    return typeof next === 'number' ? new Response(null, { status: next })
      : new Response('data: ' + JSON.stringify({ choices: [{ delta: { content: JSON.stringify(next) } }] }) + '\n\ndata: [DONE]\n\n');
  });
  try {
    const { call, admin } = f;
    const project = await call(admin, 'POST', '/projects', { name: 'Limits', files: [{ path: 'main.ts', content: 'original' }] });
    const base = '/projects/' + project.id;
    const state = await call(admin, 'POST', base + '/states', { name: 'Private draft', owner: 'Proposer' });
    const room = await call(admin, 'POST', base + '/spaces', { state: state.id, revision: state.head, title: 'Rejected', kind: 'assistant' });
    const route = base + '/spaces/' + room.id;
    await call(admin, 'PUT', '/builder/providers/openai', { key: randomBytes(24).toString('hex') });
    const send = { provider: 'openai', model: 'controlled', text: 'Update the selected files', changePaths: ['main.ts', 'main.ts/child.ts'] };
    await call(admin, 'POST', route + '/messages', { ...send, changePaths: ['../outside.ts'] }, 400);
    for (const reason of ['rate_limited', 'invalid_proposal', 'invalid_proposal', 'invalid_proposal']) {
      await call(admin, 'POST', route + '/messages', send);
      let result;
      await expect.poll(async () => {
        result = (await call(admin, 'GET', route)).messages.at(-1);
        return result.status;
      }).toBe('failed');
      expect(result).toMatchObject({ revision: state.head, attempt: { failure: reason, changePaths: send.changePaths } });
      await call(admin, 'POST', route + '/proposals/' + result!.id + '/apply', { revision: state.head, confirm: true }, 404);
    }
    expect(await call(admin, 'GET', base + '/states/' + state.id + '/file?path=main.ts')).toMatchObject({ revision: state.head, content: 'original' });
  } finally { await f.close(); }
});

it('enforces a changed organization review policy on existing candidates and records its exact version', async () => {
  const f = await fixture();
  try {
    const { call, admin } = f;
    const owner = await f.member('Owner'), peer = await f.member('Peer'), other = await f.member('Outside');
    const orgId = (await call(owner, 'POST', '/organizations', { name: 'Protected reviews' })).id;
    const org = '/organizations/' + orgId;
    const grant = await call(owner, 'POST', org + '/invitations');
    await call(peer, 'POST', '/organizations/join', { code: grant.code });
    const ownerId = (await call(owner, 'GET', '/access/session')).actor.id;
    const peerId = (await call(peer, 'GET', '/access/session')).actor.id;
    const team = org + '/teams/' + (await call(owner, 'POST', org + '/teams', { name: 'Maintainers' })).id;
    for (const actor of [ownerId, peerId]) await call(owner, 'PUT', team + '/members', { actor, enabled: true });
    const p = await call(owner, 'POST', org + '/projects', { name: 'Team project' });
    await call(owner, 'PUT', team + '/projects/' + p.id, { role: 'maintainer' });
    const base = '/projects/' + p.id;
    const state = await call(owner, 'POST', base + '/states', { name: 'Candidate work', owner: 'Owner' });
    await call(owner, 'PUT', base + '/states/' + state.id + '/file', { path: 'note.txt', content: 'Reviewed change', revision: state.head });
    const candidate = await call(owner, 'POST', base + '/integrations', { states: [state.id] });
    const target = base + '/integrations/' + candidate.id;
    const update = { version: 0, requirePeerReview: true, confirm: true };
    await call(other, 'GET', org + '/review-policy', undefined, 404);
    await call(peer, 'PUT', org + '/review-policy', update, 403);
    await call(admin, 'PUT', org + '/review-policy', update, 404);
    expect(await call(owner, 'PUT', org + '/review-policy', update)).toEqual({
      version: 1, requirePeerReview: true, workspaceRequiresPeerReview: false,
    });
    await call(owner, 'PUT', org + '/review-policy', update, 409);
    const policy = { scope: 'organization', organization: orgId, version: 1 };
    expect((await call(owner, 'GET', target + '/checks')).peerReview).toEqual({ status: 'needs_reviewer', policy });
    expect((await call(owner, 'GET', base + '/pip')).findings.some((item: { rule: string }) => item.rule === 'peer_review')).toBe(true);
    const approve = { candidate: candidate.candidate };
    await call(owner, 'POST', target + '/review', { ...approve, decision: 'looks_good' });
    await call(owner, 'POST', target + '/approve', approve, 409);
    await call(peer, 'POST', target + '/review', { ...approve, decision: 'looks_good' });
    await call(owner, 'PUT', team + '/members', { actor: peerId, enabled: false });
    await call(owner, 'POST', target + '/approve', approve, 409);
    await call(owner, 'PUT', team + '/members', { actor: peerId, enabled: true });
    await f.restart();
    await call(owner, 'POST', target + '/approve', approve);
    expect((await call(peer, 'GET', target + '/passport')).approval).toMatchObject({
      decision: { revision: candidate.candidate, peerPolicy: policy }, peerReview: { actor: { id: peerId } },
    });
    await call(owner, 'PUT', org + '/review-policy', { ...update, version: 1, requirePeerReview: false });
    expect(await call(owner, 'GET', org + '/review-policy/history')).toEqual([
      { version: 2, requirePeerReview: false, actor: ownerId, at: expect.any(Number) },
      { version: 1, requirePeerReview: true, actor: ownerId, at: expect.any(Number) },
    ]);
    expect((await call(peer, 'GET', target + '/passport')).approval.decision.peerPolicy).toEqual(policy);
  } finally { await f.close(); }
});

it('applies versioned organization file preservation to every candidate and retains approval evidence', async () => {
  const f = await fixture();
  try {
    const { call } = f;
    const owner = await f.member('Owner'), peer = await f.member('Peer');
    const orgId = (await call(owner, 'POST', '/organizations', { name: 'Shared contracts' })).id;
    const org = '/organizations/' + orgId;
    const invite = await call(owner, 'POST', org + '/invitations');
    await call(peer, 'POST', '/organizations/join', { code: invite.code });
    const ownerId = (await call(owner, 'GET', '/access/session')).actor.id;
    const peerId = (await call(peer, 'GET', '/access/session')).actor.id;
    const team = org + '/teams/' + (await call(owner, 'POST', org + '/teams', { name: 'Maintainers' })).id;
    for (const actor of [ownerId, peerId]) await call(owner, 'PUT', team + '/members', { actor, enabled: true });
    const p = await call(owner, 'POST', org + '/projects', { name: 'API service' });
    await call(owner, 'PUT', team + '/projects/' + p.id, { role: 'maintainer' });
    const base = '/projects/' + p.id;
    async function candidate(name: string, path: string, content: string) {
      const state = await call(peer, 'POST', base + '/states', { name, owner: 'Maintainer' });
      await call(peer, 'PUT', base + '/states/' + state.id + '/file', { path, content, revision: state.head });
      const report = await call(peer, 'POST', base + '/integrations', { states: [state.id] });
      return { revision: report.candidate, url: base + '/integrations/' + report.id };
    }
    const bootstrap = await candidate('Initial contract', 'contract.txt', 'v1');
    await call(peer, 'POST', bootstrap.url + '/approve', { candidate: bootstrap.revision });
    const altered = await candidate('Changes contract', 'contract.txt', 'v2');
    const safe = await candidate('Updates docs', 'docs.txt', 'No interface changes');
    const policy = { version: 0, paths: ['contract.txt', 'absent.txt'], confirm: true };
    const endpoint = org + '/intent-policy';
    await call(peer, 'PUT', endpoint, policy, 403);
    await call(owner, 'PUT', endpoint, { ...policy, paths: ['../contract.txt'] }, 400);
    await call(owner, 'PUT', endpoint, { ...policy, paths: ['contract.txt', 'Contract.txt'] }, 422);
    expect(await call(owner, 'PUT', endpoint, policy)).toEqual({ version: 1, paths: ['absent.txt', 'contract.txt'] });
    await call(owner, 'PUT', endpoint, policy, 409);
    expect((await call(peer, 'GET', altered.url + '/checks')).organizationIntents).toMatchObject({
      organization: orgId, version: 1, base: bootstrap.revision, candidate: altered.revision,
      files: [{ path: 'absent.txt', status: 'absent_from_base' }, { path: 'contract.txt', status: 'changed' }],
    });
    const warning = (await call(peer, 'GET', base + '/pip')).findings.find((finding: { rule: string }) => finding.rule === 'intent');
    expect(warning).toMatchObject({ severity: 'blocker', evidence: [{ paths: ['contract.txt'], revision: altered.revision }] });
    await call(peer, 'POST', altered.url + '/approve', { candidate: altered.revision }, 409);
    expect((await call(peer, 'GET', base)).stable).toBe(bootstrap.revision);
    const namedTest = { file: 'tests/docs.test.mjs', name: 'checks docs', whenChanged: 'docs.txt' };
    const testPolicy = { ...policy, version: 1, tests: [namedTest] };
    await call(peer, 'PUT', endpoint, testPolicy, 403);
    await call(owner, 'PUT', endpoint, { ...testPolicy, tests: [namedTest, namedTest] }, 422);
    expect(await call(owner, 'PUT', endpoint, testPolicy)).toMatchObject({ version: 2, tests: [namedTest] });
    await call(peer, 'GET', endpoint + '/history', undefined, 403);
    expect(await call(owner, 'GET', endpoint + '/history')).toMatchObject([{ version: 2, tests: [namedTest] }, { version: 1 }]);
    await call(owner, 'PUT', endpoint, testPolicy, 409);
    expect((await call(peer, 'GET', altered.url + '/checks')).testIntents.results).toEqual([]);
    const current = (await call(peer, 'GET', safe.url + '/passport')).testIntents;
    expect(current).toMatchObject({ revision: safe.revision, results: [{ scope: 'organization', policyVersion: 2, status: 'unavailable' }] });
    await call(peer, 'PUT', safe.url + '/test-intents', { candidate: safe.revision, requirements: [], fingerprint: current.fingerprint, confirm: true });
    expect((await call(peer, 'GET', safe.url + '/passport')).testIntents).toEqual(current);
    await call(peer, 'POST', safe.url + '/approve', { candidate: safe.revision, testIntentFingerprint: current.fingerprint }, 409);
    expect(await call(owner, 'PUT', endpoint, { ...testPolicy, version: 2, tests: [] })).toMatchObject({ version: 3 });
    await call(peer, 'POST', safe.url + '/approve', { candidate: safe.revision, testIntentFingerprint: current.fingerprint }, 409);
    await call(peer, 'POST', safe.url + '/approve', { candidate: safe.revision });
    await call(owner, 'PUT', endpoint, { ...policy, version: 3, paths: [] });
    await f.restart();
    expect((await call(peer, 'GET', safe.url + '/passport')).organizationIntents).toMatchObject({
      version: 3, base: bootstrap.revision, candidate: safe.revision,
      files: [{ path: 'absent.txt', status: 'absent_from_base' }, { path: 'contract.txt', status: 'preserved' }],
    });
  } finally { await f.close(); }
});

it('inherits forbidden dependency policy and prevents candidate rules from weakening it', async () => {
  const f=await fixture();
  const {call}=f;
  try {
    const owner=await f.member('Policy owner');
    const org='/organizations/'+(await call(owner,'POST','/organizations',{name:'Boundaries'})).id;
    const actor=(await call(owner,'GET','/access/session')).actor.id;
    const team=org+'/teams/'+(await call(owner,'POST',org+'/teams',{name:'Maintainers'})).id;
    await call(owner,'PUT',team+'/members',{actor,enabled:true});
    const p=await call(owner,'POST',org+'/projects',{name:'Service'});
    await call(owner,'PUT',team+'/projects/'+p.id,{role:'maintainer'});
    const base='/projects/'+p.id;
    const state=await call(owner,'POST',base+'/states',{name:'Boundary',owner:'Maintainer'});
    const one=await call(owner,'PUT',base+'/states/'+state.id+'/file',{path:'secret.ts',content:'export const secret = 1;',revision:state.head});
    await call(owner,'PUT',base+'/states/'+state.id+'/file',{path:'public.ts',content:"import {secret} from './secret'; export const value=secret;",revision:one.revision});
    const report=await call(owner,'POST',base+'/integrations',{states:[state.id]});
    const url=base+'/integrations/'+report.id;
    const requirement={kind:'no_dependency',file:'public.ts',name:'secret.ts'};
    await call(owner,'PUT',org+'/intent-policy',{version:0,paths:[],tests:[requirement],confirm:true});
    const evidence=(await call(owner,'GET',url+'/passport')).testIntents;
    expect(evidence.results).toMatchObject([{scope:'organization',policyVersion:1,status:'failed',requirement}]);
    await call(owner,'PUT',url+'/test-intents',{candidate:report.candidate,requirements:[],fingerprint:evidence.fingerprint,confirm:true});
    const after=(await call(owner,'GET',url+'/passport')).testIntents;
    expect(after.results).toEqual(evidence.results);
    await call(owner,'POST',url+'/approve',{candidate:report.candidate,testIntentFingerprint:after.fingerprint},409);
    expect((await call(owner,'GET',base)).stable).toBe(p.stable);
  } finally {await f.close();}
},15_000);
