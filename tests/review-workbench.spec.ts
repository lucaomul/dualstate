import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { createApi } from '../apps/api/src/server.ts';
import { SupabaseAuth } from '../apps/api/src/supabase-auth.ts';

// Opt-in captures use only this suite's temporary, synthetic projects.
async function capture(page: Page, name: string) {
  const directory = process.env.DUALSTATE_REVIEW_SCREENSHOTS;
  if (!directory) return;
  await mkdir(directory, { recursive: true });
  await page.screenshot({ path: join(directory, name + '.png'), animations: 'disabled' });
}

test('a contributor forecasts two Git states and a reader opens a historical preview after the branch advances', async ({
  page,
  browser,
}) => {
  const root = await mkdtemp(join(tmpdir(), 'ds-forecast-ui-')),
    admin = randomBytes(32).toString('hex');
  const app = await createApi({ root, token: admin, webRoot: resolve('apps/web/dist') });
  const guest = await browser.newContext();
  try {
    const origin = await app.listen({ host: '127.0.0.1', port: 0 }),
      headers = { authorization: 'Bearer ' + admin };
    const request = async (path: string, data: object, method = 'POST') => {
      const r = await page.request.fetch(origin + '/api' + path, { method, headers, data });
      expect(r.ok(), await r.text()).toBe(true);
      return r.json();
    };
    const project = await request('/projects', {
      name: 'Future releases',
      files: [{ path: 'index.html', content: '<h1>Stable</h1>' }],
    });
    const base = '/projects/' + project.id;
    const viewer = await request(base + '/members', { name: 'Reviewer', role: 'reader' });
    const first = await request(base + '/states', { name: 'Header', owner: 'Engineer' }),
      second = await request(base + '/states', { name: 'Copy', owner: 'Developer' });
    const write = async (id: string, revision: string, path: string, content: string) =>
      request(base + '/states/' + id + '/file', { path, content, revision }, 'PUT');
    const edit = await write(first.id, first.head, 'index.html', '<h1>First heading</h1>');
    await write(second.id, second.head, 'copy.ts', 'export const title="Release";');
    await page.addInitScript((key) => sessionStorage.setItem('dualstate-token', key), admin);
    await page.goto(origin + '/#integration?project=' + project.id);
    await page.getByText('Compatibility forecast', { exact: true }).click();
    const choice = page.getByRole('group', { name: 'Select two to four states in merge order' });
    await choice.getByRole('checkbox', { name: /Header/ }).check();
    await choice.getByRole('checkbox', { name: /Copy/ }).check();
    await page.getByRole('button', { name: 'Simulate combination' }).click();
    await expect(page.getByText('Combined the selected revisions.')).toBeVisible({ timeout: 15000 });
    await page.getByRole('link', { name: 'Review this combination' }).scrollIntoViewIfNeeded();
    await capture(page, 'forecast');
    await page.getByRole('link', { name: 'Review this combination' }).click();
    await expect(page).toHaveURL(/report=/);
    await page.getByRole('button', { name: 'Open Pip' }).click();
    await page.getByText('Explain this combined candidate', { exact: true }).click();
    await expect(page.getByText(/Combined revision.*current/)).toBeVisible();
    await capture(page, 'candidate-pip');
    await write(first.id, edit.revision, 'index.html', '<h1>Second heading</h1>');
    await guest.addInitScript((key) => sessionStorage.setItem('dualstate-token', key), viewer.token);
    const read = await guest.newPage();
    await read.goto(origin + '/#activity?project=' + project.id + '&state=' + first.id);
    await read.getByRole('button', { name: 'Inspect checkpoint ' + edit.revision.slice(0, 8) }).click();
    await expect(
      read.frameLocator('iframe[title="Historical checkpoint application output"]').getByRole('heading'),
    ).toHaveText('First heading');
    await read.getByLabel('Compare with').selectOption(base + '/states/' + first.id);
    await expect(read.frameLocator('iframe[title="Current state application output"]').getByRole('heading')).toHaveText(
      'Second heading',
    );
    await expect(read.getByRole('link', { name: /Inspect recorded candidate/ })).toBeVisible();
    await read.getByLabel('Compare with').scrollIntoViewIfNeeded();
    await capture(read, 'checkpoint');
    expect((await (await page.request.get(origin + '/api' + base, { headers })).json()).stable).toBe(project.stable);
  } finally {
    await guest.close();
    await page.context().close();
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('hosted account uses PKCE for email and maps a controlled password session to a real project grant', async ({
  page,
}) => {
  const root = await mkdtemp(join(tmpdir(), 'ds-account-ui-')),
    issuer = 'https://identity.example.test/auth/v1';
  const adminUser = randomUUID(),
    user = randomUUID(),
    key = await generateKeyPair('ES256'),
    jwk = { ...(await exportJWK(key.publicKey)), alg: 'ES256', kid: 'fixture' };
  const sign = (sub: string) =>
    new SignJWT({ role: 'authenticated' })
      .setIssuedAt()
      .setIssuer(issuer)
      .setAudience('authenticated')
      .setSubject(sub)
      .setExpirationTime('1h')
      .setProtectedHeader({ alg: 'ES256', kid: 'fixture' })
      .sign(key.privateKey);
  const api = await createApi({
    root,
    webRoot: resolve('apps/web/dist'),
    supabase: new SupabaseAuth({ issuer, audience: 'authenticated', administrators: [adminUser] }, async () =>
      Response.json({ keys: [jwk] }),
    ),
    publicAuthKey: 'sb_publishable_' + randomBytes(18).toString('hex'),
    authProviders: ['github'],
  });
  try {
    const origin = await api.listen({ host: '127.0.0.1', port: 0 }),
      headers = { authorization: 'Bearer ' + (await sign(adminUser)) };
    const project = await (
      await page.request.post(origin + '/api/projects', { headers, data: { name: 'Granted repository' } })
    ).json();
    await page.request.post(origin + '/api/projects/' + project.id + '/members', {
      headers,
      data: { name: 'Team member', role: 'reader', subject: user },
    });
    const token = await sign(user);
    let challenge = '',
      logout = 0,
      passwordCalls = 0,
      exchanges = 0;
    await page.context().route(issuer + '/**', async (route) => {
      const req = route.request(),
        u = new URL(req.url());
      const cors = {
        'access-control-allow-origin': origin,
        'access-control-allow-methods': 'GET,POST,OPTIONS',
        'access-control-allow-headers': '*',
      };
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 200, headers: cors });
      if (u.pathname.endsWith('/otp')) {
        challenge = req.postDataJSON().code_challenge;
        return route.fulfill({ json: {}, headers: cors });
      }
      if (u.pathname.endsWith('/token')) {
        if (u.searchParams.get('grant_type') === 'pkce') {
          const verifier = req.postDataJSON().code_verifier;
          if (!verifier || createHash('sha256').update(verifier).digest('base64url') !== challenge)
            return route.fulfill({ status: 400, headers: cors, json: { error: 'invalid_grant' } });
          exchanges++;
        } else passwordCalls++;
        return route.fulfill({
          headers: cors,
          json: {
            access_token: token,
            token_type: 'bearer',
            expires_in: 3600,
            refresh_token: randomUUID(),
            user: {
              id: user,
              email: 'dev@example.test',
              aud: 'authenticated',
              user_metadata: {},
              app_metadata: {},
              created_at: new Date().toISOString(),
            },
          },
        });
      }
      if (u.pathname.endsWith('/logout')) {
        logout++;
        return route.fulfill({ status: 204, headers: cors });
      }
      return route.fulfill({ status: 404, headers: cors });
    });
    await page.goto(origin + '/#settings');
    await expect(page.getByRole('button', { name: 'Continue with GitHub' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Continue with Google' })).toHaveCount(0);
    await page.getByLabel('Email address').fill('dev@example.test');
    await page.getByRole('button', { name: 'Email me a sign-in link' }).click();
    await expect(page.getByText('Check your email for a sign-in link.')).toBeVisible();
    expect(challenge.length).toBeGreaterThan(30);
    const callback = await page.context().newPage();
    try {
      await callback.goto(origin + '/?code=' + randomUUID() + '#settings');
      await expect(callback.getByRole('button', { name: 'Sign out' })).toBeVisible();
      expect(exchanges).toBe(1);
      expect(
        await callback.evaluate(() => Object.values(localStorage).some((value) => value.includes('access_token'))),
      ).toBe(false);
      await callback.getByRole('button', { name: 'Sign out' }).click();
      await expect(callback.getByRole('button', { name: 'Email me a sign-in link' })).toBeVisible();
    } finally {
      await callback.close();
    }
    await page.getByText('Password sign-in and recovery', { exact: true }).click();
    await page.getByLabel('Password', { exact: true }).fill(randomBytes(20).toString('hex'));
    await page.getByRole('button', { name: 'Sign in with password' }).click();
    await expect(page.getByText('Team member · Viewer', { exact: true })).toBeVisible();
    expect(passwordCalls).toBe(1);
    await page.reload();
    await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByRole('button', { name: 'Email me a sign-in link' })).toBeVisible();
    expect(logout).toBe(2);
    expect(await page.evaluate(() => sessionStorage.getItem('dualstate-token'))).toBe('');
  } finally {
    // The two tabs and context request client share the fixture server's connections.
    await page.context().close();
    await api.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('two named developers exchange private revision-linked messages and another project member cannot open the conversation', async ({
  browser,
  page,
}) => {
  const root = await mkdtemp(join(tmpdir(), 'ds-private-chat-ui-'));
  const admin = randomBytes(32).toString('hex');
  const app = await createApi({ root, token: admin, webRoot: resolve('apps/web/dist') });
  const guest = await browser.newContext();
  try {
    const origin = await app.listen({ host: '127.0.0.1', port: 0 });
    const create = async (path: string, data: object) => {
      const result = await page.request.post(origin + '/api' + path, {
        headers: { authorization: 'Bearer ' + admin },
        data,
      });
      expect(result.status()).toBe(200);
      return result.json();
    };
    const project = await create('/projects', {
      name: 'Release notes',
      files: [{ path: 'README.md', content: 'Release notes' }],
    });
    const base = '/projects/' + project.id;
    const createMember = (name: string) => create(base + '/members', { name, role: 'contributor' });
    const sender = await createMember('Release author');
    const recipient = await createMember('Release reviewer');
    const bystander = await createMember('Unrelated teammate');
    const state = await create(base + '/states', { name: 'Next release', owner: 'Release author' });
    await page.addInitScript((token) => sessionStorage.setItem('dualstate-token', token), sender.token);
    await guest.addInitScript((token) => sessionStorage.setItem('dualstate-token', token), recipient.token);
    const review = await guest.newPage();
    const url = origin + '/#builder?project=' + project.id;
    await page.goto(url);
    await page.getByLabel('Conversation title').fill('Review release copy');
    await page.getByLabel('Audience').selectOption('direct');
    await page.getByLabel('Send privately to').selectOption(recipient.member.id);
    await page.getByRole('button', { name: 'Start conversation' }).click();
    await page.getByLabel('Message', { exact: true }).fill('Please review this revision.');
    await page.getByLabel('Source path (optional)').fill('README.md');
    await page.getByRole('button', { name: 'Post message' }).click();
    await expect(page.getByText('Please review this revision.', { exact: true })).toBeVisible();
    await review.goto(url);
    await expect(review.getByText('Please review this revision.', { exact: true })).toBeVisible();
    const article = review.getByRole('article').filter({ hasText: 'Please review this revision.' });
    await expect(article).toContainText(state.head.slice(0, 8));
    await expect(article).toContainText('README.md');
    await review.getByLabel('Message', { exact: true }).fill('Reviewed the release copy.');
    await review.getByRole('button', { name: 'Post message' }).click();
    await expect(page.getByText('Reviewed the release copy.', { exact: true })).toBeVisible();
    await page.getByText('Reviewed the release copy.', { exact: true }).scrollIntoViewIfNeeded();
    await capture(page, 'private-conversation');
    const room = await page.getByLabel('Conversation', { exact: true }).inputValue();
    const response = await page.request.get(origin + '/api' + base + '/spaces/' + room, {
      headers: { authorization: 'Bearer ' + bystander.token },
    });
    expect(response.status()).toBe(404);
  } finally {
    await guest.close();
    await page.context().close();
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('a teammate replies in a team channel, then loses access to the open thread after removal', async ({
  browser,
  page,
}) => {
  const root = await mkdtemp(join(tmpdir(), 'ds-channel-ui-'));
  const admin = randomBytes(32).toString('hex'),
    app = await createApi({ root, token: admin, webRoot: resolve('apps/web/dist') });
  const guest = await browser.newContext();
  try {
    const origin = await app.listen({ host: '127.0.0.1', port: 0 });
    const post = async (path: string, data: object, token = admin, method = 'POST') => {
      const response = await page.request.fetch(origin + '/api' + path, {
        method,
        headers: { authorization: 'Bearer ' + token },
        data,
      });
      expect(response.status()).toBe(200);
      return response.json();
    };
    const project = await post('/projects', { name: 'Pilot' });
    const peer = await post('/projects/' + project.id + '/members', { name: 'Reviewer', role: 'reader' });
    const org = '/organizations/' + (await post('/organizations', { name: 'Development' })).id;
    await post('/organizations/join', { code: (await post(org + '/invitations', {})).code }, peer.token);
    const team = (await post(org + '/teams', { name: 'Release team' })).id;
    const assign = (actor: string, enabled: boolean) =>
      post(org + '/teams/' + team + '/members', { actor, enabled }, admin, 'PUT');
    await assign('workspace-admin', true);
    await assign(peer.member.id, true);
    const review = await guest.newPage();
    await guest.addInitScript((key) => sessionStorage.setItem('dualstate-token', key), peer.token);
    await page.addInitScript((key) => sessionStorage.setItem('dualstate-token', key), admin);
    for (const tab of [page, review]) {
      await tab.goto(origin + '/#team');
      await tab.getByText('Organization and team channels', { exact: true }).click();
      await tab.getByRole('combobox', { name: 'Channel', exact: true }).selectOption(team);
    }
    await page.getByLabel('Thread title').fill('Release window');
    await page.getByLabel('Opening message').fill('Review the candidate this afternoon?');
    await page.getByLabel('Mention in this channel').selectOption(peer.member.id);
    await page.getByRole('button', { name: 'Start thread' }).click();
    await review.getByRole('button', { name: 'Release window' }).click();
    await review.getByLabel('Reply to thread').fill('I can take that review.');
    await review.getByRole('button', { name: 'Send reply' }).click();
    await expect(page.getByText('I can take that review.', { exact: true })).toBeVisible({ timeout: 12000 });
    await capture(page, 'team-channel');
    await assign(peer.member.id, false);
    await expect(review.getByText('I can take that review.', { exact: true })).toHaveCount(0, { timeout: 12000 });
    await expect(review.getByLabel('Reply to thread')).toHaveCount(0);
    await review.getByRole('combobox', { name: 'Channel', exact: true }).selectOption('general');
    await expect(review.getByLabel('Opening message')).toBeVisible();
  } finally {
    await guest.close();
    await page.context().close();
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});
