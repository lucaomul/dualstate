import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import { expect, it } from 'vitest';
import { SupabaseAuth } from './supabase-auth.ts';
import { createApi } from './server.ts';

it('provisions signed organization members through a valid invite and restores private access after restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dualstate-organization-auth-'));
  const issuer = 'https://auth.example.test/auth/v1',
    audience = 'authenticated';
  const pair = await generateKeyPair('ES256'),
    jwk = { ...(await exportJWK(pair.publicKey)), kid: 'test', alg: 'ES256' };
  const supabase = new SupabaseAuth({ issuer, audience, administrators: [] }, async () =>
    Response.json({ keys: [jwk] }),
  );
  const sign = () =>
    new SignJWT({ role: 'authenticated' })
      .setSubject(randomUUID())
      .setIssuedAt()
      .setExpirationTime('5m')
      .setIssuer(issuer)
      .setAudience(audience)
      .setProtectedHeader({ alg: 'ES256', kid: 'test' })
      .sign(pair.privateKey);
  const a = await sign(),
    b = await sign(),
    outsider = await sign();
  let api = await createApi({ root, supabase });
  async function call(token: string, method: 'GET' | 'POST' | 'PUT', path: string, payload?: object, status = 200) {
    const response = await api.inject({
      method,
      url: '/api' + path,
      payload,
      headers: { authorization: 'Bearer ' + token },
    });
    expect(response.statusCode, response.body).toBe(status);
    return response.json();
  }
  try {
    const org =
      '/organizations/' + (await call(a, 'POST', '/organizations', { name: 'Pilot', displayName: 'Owner' })).id;
    const invitation = await call(a, 'POST', org + '/invitations');
    await call(outsider, 'POST', '/organizations/join', { code: randomBytes(32).toString('base64url') }, 404);
    await call(b, 'POST', '/organizations/join', { code: invitation.code, displayName: 'Reviewer' });
    const actor = (await call(b, 'GET', '/access/session')).actor;
    const team = (await call(a, 'POST', org + '/teams', { name: 'Review' })).id;
    const project = await call(a, 'POST', org + '/projects', { name: 'Features' });
    await call(a, 'PUT', org + '/teams/' + team + '/members', { actor: actor.id, enabled: true });
    await call(a, 'PUT', org + '/teams/' + team + '/projects/' + project.id, { role: 'reader' });
    await api.close();
    const db = new DatabaseSync(join(root, 'access.sqlite'), { readOnly: true });
    try {
      expect(db.prepare('SELECT count(*) n FROM members').get()?.n).toBe(2);
    } finally {
      db.close();
    }
    api = await createApi({ root, supabase });
    expect((await call(b, 'GET', '/access/session')).actor).toEqual(actor);
    expect((await call(b, 'GET', '/projects')).map((p: { id: string }) => p.id)).toEqual([project.id]);
    expect(await call(outsider, 'GET', '/projects')).toEqual([]);
    await call(a, 'GET', '/projects/' + project.id, undefined, 404);
  } finally {
    await api.close();
    await rm(root, { recursive: true, force: true });
  }
});
