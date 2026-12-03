import { randomUUID } from 'node:crypto';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { expect, it } from 'vitest';
import { readSupabaseConfig, SupabaseAuth } from './supabase-auth.ts';

const issuer = 'https://auth.example.test/auth/v1';
const audience = 'authenticated';

it('requires explicit exclusive mode and a canonical HTTPS issuer', () => {
  expect(readSupabaseConfig({})).toBeUndefined();
  expect(() => readSupabaseConfig({ DUALSTATE_SUPABASE_ISSUER: issuer })).toThrow('AUTH_MODE');
  expect(() => readSupabaseConfig({ DUALSTATE_AUTH_MODE: 'supabase', DUALSTATE_SUPABASE_ISSUER: issuer,
    DUALSTATE_TOKEN: 'legacy-fixture-token' })).toThrow('Remove DUALSTATE_TOKEN');
  expect(readSupabaseConfig({ DUALSTATE_AUTH_MODE: 'supabase', DUALSTATE_SUPABASE_ISSUER: issuer,
    DUALSTATE_SUPABASE_AUDIENCE: '', DUALSTATE_SUPABASE_ADMINS: '' })).toEqual({ issuer, audience, administrators: [] });
  for (const invalid of ['http://example.test/auth/v1', issuer + '/extra', issuer + '?override=keys',
    'https://user@example.test/auth/v1', issuer + '#fragment']) {
    expect(() => new SupabaseAuth({ issuer: invalid, audience, administrators: [] })).toThrow('canonical HTTPS');
  }
});

it('verifies asymmetric signatures and signed claims and refreshes the pinned JWKS after rotation', async () => {
  const subject = randomUUID();
  const first = await generateKeyPair('ES256');
  const second = await generateKeyPair('RS256');
  const good = { ...(await exportJWK(first.publicKey)), alg: 'ES256', kid: 'old' };
  const rotation = { ...(await exportJWK(second.publicKey)), alg: 'RS256', kid: 'new' };
  let keys = [good];
  let fetchCount = 0;
  let unavailable = false;
  const auth = new SupabaseAuth({ issuer, audience, administrators: [subject] }, async (url, options) => {
    expect(String(url)).toBe(issuer + '/.well-known/jwks.json');
    expect(options?.redirect).toBe('error');
    fetchCount++;
    return unavailable ? new Response(null, { status: 503 }) : Response.json({ keys });
  }, 0);
  const exp = Math.floor(Date.now() / 1000) + 60;
  const payload = { iss: issuer, aud: audience, sub: subject, exp, role: 'authenticated' };
  const sign = (override: object = {}, key = first.privateKey, kid = 'old') =>
    new SignJWT({ ...payload, ...override }).setProtectedHeader({ alg: 'ES256', kid }).sign(key);
  const verified = await auth.verify('Bearer ' + await sign());
  expect(verified).toEqual({ issuer, subject, expiresAt: exp * 1000 });
  expect(auth.isAdministrator(verified)).toBe(true);
  expect(auth.isAdministrator(await auth.verify('Bearer ' + await sign({ sub: randomUUID(), app_metadata: { admin: true } })))).toBe(false);
  expect(fetchCount).toBe(1);

  for (const claims of [
    { iss: 'https://other.example.test/auth/v1' }, { aud: 'wrong-audience' }, { exp: undefined },
    { exp: exp - 120 }, { sub: 'not-a-uuid' }, { role: 'service_role' }, { is_anonymous: true }, { nbf: exp + 120 },
  ]) await expect(auth.verify('Bearer ' + await sign(claims))).rejects.toMatchObject({ statusCode: 401 });
  const unrelated = await generateKeyPair('ES256');
  await expect(auth.verify('Bearer ' + await sign({}, unrelated.privateKey))).rejects.toMatchObject({ statusCode: 401 });
  const mac = await new SignJWT(payload).setProtectedHeader({ alg: 'HS256', kid: 'old' }).sign(new Uint8Array(32).fill(3));
  for (const header of [undefined, 'Bearer malformed', 'Bearer ' + mac, 'Bearer ' + 'x'.repeat(8200)]) {
    await expect(auth.verify(header)).rejects.toMatchObject({ statusCode: 401 });
  }
  expect(fetchCount).toBe(1);
  keys = [rotation];
  const rotated = await new SignJWT(payload).setProtectedHeader({ alg: 'RS256', kid: 'new' }).sign(second.privateKey);
  expect(await auth.verify('Bearer ' + rotated)).toEqual(verified);
  expect(fetchCount).toBe(2);
  unavailable = true;
  await expect(auth.verify('Bearer ' + await sign({}, first.privateKey, 'unknown'))).rejects.toMatchObject({ statusCode: 503 });
});
