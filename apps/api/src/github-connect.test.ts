import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { createApi } from './server.ts';

it('requires both organization ownerships, persists only the binding, and releases it on explicit disconnect', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ds-device-'));
  const apiKey = randomBytes(32).toString('hex'),
    oauth = 'ephemeral-user-grant',
    secretDevice = 'server-device-code';
  let administrator = false,
    now = Date.now();
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
  const transport: typeof fetch = async (url, init) => {
    const path = new URL(String(url)).pathname;
    expect(init?.redirect).toBe('error');
    if (path === '/login/device/code')
      return Response.json({
        device_code: secretDevice,
        user_code: 'DUAL-CODE',
        verification_uri: 'https://github.com/login/device',
        expires_in: 900,
        interval: 5,
      });
    if (path === '/login/oauth/access_token') {
      expect(String(init?.body)).toContain(secretDevice);
      return Response.json({ access_token: oauth });
    }
    if (path === '/app/installations/12/access_tokens')
      return Response.json({ token: 'installation-server-fixture-credential' });
    if (path === '/installation/repositories') return Response.json({ repositories: [] });
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer ' + oauth);
    if (path === '/user/installations')
      return Response.json({
        installations: [
          { id: 12, app_id: 34, suspended_at: null, account: { id: 99, login: 'example-org', type: 'Organization' } },
        ],
      });
    if (path === '/user') return Response.json({ id: 42 });
    if (path === '/user/memberships/orgs/example-org')
      return Response.json({
        state: 'active',
        role: administrator ? 'admin' : 'member',
        organization: { id: 99 },
        user: { id: 42 },
      });
    throw new Error('Unexpected request');
  };
  const config = {
    root,
    token: apiKey,
    githubConnect: {
      appId: '34',
      clientId: 'client-fixture',
      slug: 'dualstate-fixture',
      pem: String(
        generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ format: 'pem', type: 'pkcs8' }),
      ),
      transport,
    },
  };
  let api = await createApi(config);
  async function call(token: string, method: 'POST' | 'GET' | 'DELETE', path: string, payload?: object, status = 200) {
    const res = await api.inject({
      method,
      url: '/api' + path,
      headers: { authorization: 'Bearer ' + token },
      payload,
    });
    expect(res.statusCode, res.body).toBe(status);
    expect(res.body).not.toContain(secretDevice);
    expect(res.body).not.toContain(oauth);
    return res.json();
  }
  try {
    const org = '/organizations/' + (await call(apiKey, 'POST', '/organizations', { name: 'Team' })).id;
    const project = await call(apiKey, 'POST', '/projects', { name: 'Personal' });
    const other = (
      await call(apiKey, 'POST', '/projects/' + project.id + '/members', { name: 'Member', role: 'reader' })
    ).token;
    const invite = await call(apiKey, 'POST', org + '/invitations');
    await call(other, 'POST', '/organizations/join', { code: invite.code });
    const base = org + '/github';
    await call(other, 'POST', base + '/device', undefined, 403);
    const start = await call(apiKey, 'POST', base + '/device'),
      path = base + '/device/' + start.id;
    expect(start.userCode).toBe('DUAL-CODE');
    expect((await call(apiKey, 'POST', path + '/poll')).status).toBe('pending');
    now += 6000;
    expect((await call(apiKey, 'POST', path + '/poll')).status).toBe('authorized');
    expect((await call(apiKey, 'GET', path + '/installations')).items).toEqual([{ id: 12, account: 'example-org' }]);
    await call(other, 'POST', path + '/bind', { installation: 12 }, 403);
    await call(apiKey, 'POST', path + '/bind', { installation: 12 }, 403);
    administrator = true;
    await call(apiKey, 'POST', path + '/bind', { installation: 13 }, 403);
    expect((await call(apiKey, 'POST', path + '/bind', { installation: 12 })).binding).toBe('self_service');
    await call(apiKey, 'POST', path + '/bind', { installation: 12 }, 404);
    await api.close();
    api = await createApi(config);
    expect((await call(apiKey, 'GET', base)).connected).toBe(true);
    await call(other, 'DELETE', base + '/binding', undefined, 403);
    expect((await call(apiKey, 'DELETE', base + '/binding')).connected).toBe(false);
  } finally {
    clock.mockRestore();
    await api.close();
    await rm(root, { recursive: true, force: true });
  }
});
