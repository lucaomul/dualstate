import { DatabaseSync } from 'node:sqlite';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createApi } from './server.ts';

it('keeps organization and team threads scoped through retries, paging, restarts and membership loss', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ds-channels-'));
  const admin = randomBytes(32).toString('hex');
  let app = await createApi({ root, token: admin });
  const call = async (
    token: string,
    path: string,
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    data?: object,
    status = 200,
  ) => {
    const response = await app.inject({
      method,
      url: '/api' + path,
      headers: { authorization: 'Bearer ' + token },
      payload: data,
    });
    expect(response.statusCode, response.body).toBe(status);
    return response.json();
  };
  try {
    const project = await call(admin, '/projects', 'POST', { name: 'Identities' });
    const member = (name: string) =>
      call(admin, '/projects/' + project.id + '/members', 'POST', { name, role: 'reader' });
    const a = await member('Developer'),
      b = await member('Reviewer'),
      outside = await member('Separate tenant');
    const base = '/organizations/' + (await call(admin, '/organizations', 'POST', { name: 'Release engineering' })).id;
    const foreign =
      '/organizations/' + (await call(outside.token, '/organizations', 'POST', { name: 'Another company' })).id;
    for (const person of [a, b]) {
      const invite = await call(admin, base + '/invitations', 'POST');
      await call(person.token, '/organizations/join', 'POST', { code: invite.code });
    }
    const team = (await call(admin, base + '/teams', 'POST', { name: 'Release' })).id;
    const assign = (actor: string, enabled: boolean) =>
      call(admin, base + '/teams/' + team + '/members', 'PUT', { actor, enabled });
    await assign(a.member.id, true);
    await assign(b.member.id, true);
    const channel = base + '/channels/' + team + '/threads',
      general = base + '/channels/general/threads';
    const input = { nonce: randomUUID(), title: 'Ship date', text: 'When can we review?', mention: b.member.id };
    const thread = await call(a.token, channel, 'POST', input);
    expect(await call(a.token, channel, 'POST', input)).toEqual({ id: thread.id, repeated: true });
    await call(a.token, channel, 'POST', { ...input, text: 'Different' }, 409);
    await call(a.token, channel, 'POST', { ...input, nonce: randomUUID(), mention: outside.member.id }, 400);
    const path = channel + '/' + thread.id;
    const firstReply = { nonce: randomUUID(), text: 'I can review.' };
    await call(b.token, path, 'POST', firstReply);
    await call(b.token, path, 'POST', firstReply);
    for (let i = 0; i < 25; i++) await call(a.token, path, 'POST', { nonce: randomUUID(), text: 'Progress ' + i });
    const page = await call(b.token, path, 'GET');
    expect(page.messages).toHaveLength(25);
    expect(
      (await call(b.token, path + '?before=' + page.before, 'GET')).messages.map((m: { text: string }) => m.text),
    ).toEqual(['I can review.']);
    expect((await call(b.token, channel, 'GET')).threads[0]).toMatchObject({ replies: 26, mentioned: 1 });
    await call(admin, path, 'GET', undefined, 404);
    await call(b.token, general + '/' + thread.id, 'GET', undefined, 404);
    await call(outside.token, general, 'GET', undefined, 404);
    await call(outside.token, foreign + '/channels/general/threads/' + thread.id, 'GET', undefined, 404);
    await call(admin, general, 'POST', { nonce: randomUUID(), title: 'Updates', text: 'Open to the organization' });
    await app.close();
    app = await createApi({ root, token: admin });
    expect((await call(b.token, path, 'GET')).root.title).toBe('Ship date');
    await assign(b.member.id, false);
    await call(b.token, path, 'GET', undefined, 404);
    await call(b.token, path, 'POST', { nonce: randomUUID(), text: 'Revoked' }, 404);
    expect((await call(b.token, general, 'GET')).threads[0].title).toBe('Updates');
    await call(admin, base + '/members/' + b.member.id, 'DELETE');
    await call(b.token, general, 'GET', undefined, 404);
    const db = new DatabaseSync(join(root, 'access.sqlite'));
    try {
      db.prepare('UPDATE channel_posts SET updated=0 WHERE id=?').run(thread.id);
      expect((await call(a.token, channel, 'GET')).threads).toEqual([]);
      expect(db.prepare('SELECT count(*) n FROM channel_posts WHERE parent=?').get(thread.id)?.n).toBe(0);
    } finally {
      db.close();
    }
    const next = await call(a.token, channel, 'POST', {
      nonce: randomUUID(),
      title: 'Next review',
      text: 'Separate decision.',
    });
    expect(next.id).toBeGreaterThan(thread.id);
    await call(a.token, path, 'GET', undefined, 404);
  } finally {
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});
