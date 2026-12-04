import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { createApi } from '../apps/api/src/server.ts';

test('a returning developer reads persisted impact, compares the states and reviews a bounded Pip repair in Monaco', async ({
  browser,
}) => {
  test.setTimeout(60_000);
  const root = await mkdtemp(join(tmpdir(), 'ds-pip-return-')),
    admin = randomBytes(30).toString('hex');
  const app = await createApi({
    root,
    token: admin,
    webRoot: resolve('apps/web/dist'),
    builderKey: randomBytes(32).toString('base64'),
    providerTransport: async (url) =>
      String(url).endsWith('/models')
        ? Response.json({ data: [{ id: 'controlled-model' }] })
        : new Response(
            'data: ' +
              JSON.stringify({ choices: [{ delta: { content: 'export interface Session { name: string; }' } }] }) +
              '\n\ndata: [DONE]\n\n',
          ),
  });
  const first = await browser.newContext(),
    second = await browser.newContext();
  try {
    const origin = await app.listen({ host: '127.0.0.1', port: 0 });
    const call = async (token: string, path: string, method: string, data?: object) => {
      const result = await first.request.fetch(origin + '/api' + path, {
        method,
        headers: { authorization: 'Bearer ' + token },
        data,
      });
      expect(result.ok(), await result.text()).toBe(true);
      return result.json();
    };
    const project = await call(admin, '/projects', 'POST', {
      name: 'Contract review',
      files: [
        { path: 'contract.ts', content: 'export interface Session { name:string }' },
        {
          path: 'viewer.ts',
          content: "import type {Session} from './contract';\nexport const view=(s:Session)=>s.name;",
        },
      ],
    });
    const base = '/projects/' + project.id;
    const a = await call(admin, base + '/members', 'POST', { name: 'Luca', role: 'contributor' }),
      b = await call(admin, base + '/members', 'POST', { name: 'Shay', role: 'contributor' });
    await first.addInitScript((key) => sessionStorage.setItem('dualstate-token', key), a.token);
    await second.addInitScript((key) => sessionStorage.setItem('dualstate-token', key), b.token);
    const left = await call(b.token, base + '/states', 'POST', { name: 'Session shape', owner: 'Shay' }),
      right = await call(a.token, base + '/states', 'POST', { name: 'Viewer', owner: 'Luca' });
    const page = await first.newPage();
    await page.goto(origin + '/#workspace?project=' + project.id);
    await page.getByRole('button', { name: 'Open Pip' }).click();
    await page.getByText('Briefing & memory', { exact: true }).click();
    await page.getByText('My private memory', { exact: true }).click();
    await page.getByLabel('Memory note').fill('Review the session interface');
    await page.getByLabel('Source or decision reference').fill('Developer preference');
    await page.getByRole('button', { name: 'Save memory' }).click();
    await expect(page.getByText('Review the session interface', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Mark briefing read' }).click();
    await page.close();
    const commit = await call(b.token, base + '/states/' + left.id + '/file', 'PUT', {
      path: 'contract.ts',
      revision: left.head,
      content: 'export interface Session { name: number }',
    });
    await call(a.token, base + '/states/' + right.id + '/file', 'PUT', {
      path: 'viewer.ts',
      revision: right.head,
      content: "import type {Session} from './contract';\nexport const view=(s:Session)=>s.name.toUpperCase();",
    });
    await expect
      .poll(
        async () =>
          (await call(b.token, base + '/pip/briefing', 'GET')).events.some(
            (e: { finding: { rule: string } }) => e.finding.rule === 'dependency',
          ),
        { timeout: 15000 },
      )
      .toBe(true);
    const peer = await second.newPage();
    await peer.goto(origin + '/#workspace?project=' + project.id);
    await peer.getByRole('button', { name: 'Open Pip' }).click();
    await peer.getByText('Briefing & memory', { exact: true }).click();
    await peer.getByText('My private memory', { exact: true }).click();
    await expect(peer.getByText('No saved notes.')).toBeVisible();
    await peer.close();
    const back = await first.newPage();
    await back.goto(origin + '/#workspace?project=' + project.id);
    await back.getByRole('button', { name: 'Open Pip' }).click();
    await back.getByText('Briefing & memory', { exact: true }).click();
    const evidence = back
      .locator('article')
      .filter({ hasText: commit.revision.slice(0, 12) })
      .filter({ hasText: 'contract.ts' })
      .first();
    await expect(evidence).toContainText('viewer.ts');
    await evidence.getByRole('button', { name: 'Read contract.ts at this revision' }).click();
    await expect(back.getByRole('region', { name: 'Recorded source file' })).toContainText('name: number');
    await evidence.getByRole('button', { name: 'Open related work' }).click();
    await expect(back).toHaveURL(/#states\?.*compare=/);
    await back.getByRole('button', { name: 'Open Pip' }).click();
    const fix = back.getByRole('button', { name: 'Fix with Pip' }).first();
    await expect(fix).toBeDisabled();
    await back.getByRole('button', { name: 'Draft a team question' }).first().click();
    await expect(back.getByRole('textbox',{name:'Message',exact:true})).toHaveValue(/Can we review/);
    const discussion = (await call(a.token, base + '/spaces', 'GET')).find(
      (r: { kind: string }) => r.kind === 'discussion',
    );
    expect((await call(b.token, base + '/spaces/' + discussion.id, 'GET')).messages).toHaveLength(0);
    await back.getByLabel('Mention a project member').selectOption(b.member.id);
    await back.getByRole('button', { name: 'Post message' }).click();
    await expect.poll(async () => (await call(b.token, base + '/spaces/mentions', 'GET')).length).toBe(1);
    await back.goto(origin + '/#workspace?project=' + project.id);
    await call(a.token, '/builder/providers/openai', 'PUT', { key: randomBytes(24).toString('hex') });
    await back.reload();
    await back.getByRole('button', { name: 'Open Pip' }).click();
    await fix.click();
    await expect(back.getByLabel('Source path (optional)')).toHaveValue('contract.ts');
    await expect(back.getByLabel('Propose replacement for the selected file')).toBeChecked();
    await back.getByRole('button', { name: 'Send to provider' }).click();
    await back.getByRole('button', { name: 'Review draft in Code Studio' }).click();
    expect((await call(a.token, base + '/states/' + left.id + '/file?path=contract.ts', 'GET')).revision).toBe(
      commit.revision,
    );
    await back.getByRole('button', { name: 'Analyze draft' }).click();
    await back.getByRole('button', { name: 'Accept & save' }).click();
    await expect
      .poll(async () => (await call(a.token, base + '/states/' + left.id + '/file?path=contract.ts', 'GET')).content)
      .toContain('name: string;');
    expect((await call(a.token, base, 'GET')).stable).toBe(project.stable);
    await back.close();
  } finally {
    await first.close();
    await second.close();
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('quiet hours, scoped memories and a scheduled check can be managed from a narrow-screen companion', async ({
  page,
}) => {
  const root = await mkdtemp(join(tmpdir(), 'ds-pip-mobile-')),
    admin = randomBytes(30).toString('hex');
  const app = await createApi({ root, token: admin, webRoot: resolve('apps/web/dist') });
  try {
    const origin = await app.listen({ host: '127.0.0.1', port: 0 }),
      headers = { authorization: 'Bearer ' + admin };
    const project = await (
      await page.request.post(origin + '/api/projects', { headers, data: { name: 'Mobile review' } })
    ).json();
    await page.request.post(origin + '/api/projects/' + project.id + '/states', {
      headers,
      data: { name: 'Review state', owner: 'Reviewer' },
    });
    await page.addInitScript((key) => sessionStorage.setItem('dualstate-token', key), admin);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(origin + '/#coordinator?project=' + project.id);
    await page.getByText('Briefing & memory', { exact: true }).click();
    await page.getByText('Briefing notifications', { exact: true }).click();
    await page.getByText('Scheduled result notifications', {exact:true}).click();
    await page.getByLabel('analysis results', {exact:true}).uncheck();
    await page.getByRole('button',{name:'Save result notifications'}).click();
    await expect.poll(async()=> (await (await page.request.get(origin+'/api/projects/'+project.id+'/pip/notifications',{headers})).json()).enabledKinds).toEqual(['candidate_check','candidate_review']);
    await page.getByLabel('Quiet from (UTC hour)').fill('21');
    await page.getByLabel('Until (UTC hour)').fill('8');
    await page.getByRole('button', { name: 'Save quiet hours' }).click();
    await page.getByRole('button', { name: 'Snooze for one hour' }).click();
    await expect(page.getByRole('button', { name: 'End snooze' })).toBeVisible();
    await page.getByText('Shared project memory', { exact: true }).click();
    await page.getByLabel('Memory note').fill('Preserve session compatibility');
    await page.getByLabel('Source or decision reference').fill('Release review');
    await page.getByLabel('Link current revision').check();
    await page.getByRole('button', { name: 'Save memory' }).click();
    await page.getByRole('button', { name: 'Edit note' }).click();
    await page.getByLabel('Pin to top').check();
    await page.getByRole('button', { name: 'Update memory' }).click();
    await expect(page.getByText('Pinned · Preserve session compatibility')).toBeVisible();
    await page.getByText('Scheduled analysis', { exact: true }).click();
    await page.getByRole('button', { name: 'Schedule analysis' }).click();
    await expect(page.getByText('complete · Review state')).toBeVisible({ timeout: 15000 });
    await page.getByText('Task execution history', {exact:true}).click();
    await expect(page.locator('summary').filter({hasText:'Task execution history'}).locator('..').getByText(/· complete$/)).toBeVisible();
    await page.getByText('Pip preferences', { exact: true }).click();
    await page.getByLabel('Text-only companion').check();
    await expect(page.locator('.pip-character')).toHaveCount(0);
    page.once('dialog', (d) => d.accept());
    await page.getByRole('button', { name: 'Delete note' }).click();
    await expect(page.getByText('No saved notes.')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  } finally {
    await page.close();
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('Pip schedules a revision-bound candidate check and opens the actual queue', async ({ page }) => {
  const root = await mkdtemp(join(tmpdir(), 'ds-pip-dispatch-')), token = randomBytes(32).toString('hex');
  const app = await createApi({ root, token, webRoot: resolve('apps/web/dist'),
    runner: { token: randomBytes(32).toString('hex'), profile: 'sha256:' + 'b'.repeat(64) } });
  try {
    const origin = await app.listen({ host: '127.0.0.1', port: 0 });
    const headers = { authorization: 'Bearer ' + token };
    async function request(method: string, url: string, data?: object) {
      const result = await page.request.fetch(origin + '/api' + url, { method, headers, data });
      expect(result.ok(), await result.text()).toBe(true);
      return result.json();
    }
    const p = await request('POST', '/projects', { name: 'Scheduled integration', files: [{ path: 'note.txt', content: 'Original' }] });
    const base = '/projects/' + p.id;
    const state = await request('POST', base + '/states', { name: 'Candidate source', owner: 'Maintainer' });
    await request('PUT', base + '/states/' + state.id + '/file', { path: 'note.txt', content: 'Candidate', revision: state.head });
    const report = await request('POST', base + '/integrations', { states: [state.id] });
    await page.addInitScript(key => sessionStorage.setItem('dualstate-token', key), token);
    await page.goto(origin + '/#integration?project=' + p.id + '&report=' + report.id);
    await page.getByRole('button', { name: 'Open Pip' }).click();
    await page.getByText('Briefing & memory', { exact: true }).click();
    await page.getByText('Scheduled analysis', { exact: true }).click();
    await expect(page.getByText('Candidate revision ' + report.candidate.slice(0, 12))).toBeVisible();
    await page.getByRole('button', { name: 'Schedule candidate checks' }).click();
    await expect(page.getByText('complete · Candidate check request')).toBeVisible({ timeout: 10000 });
    const status = await request('GET', base + '/integrations/' + report.id + '/checks');
    expect(status.check).toMatchObject({ status: 'queued', revision: report.candidate });
    await page.getByRole('button', { name: 'Schedule review summary' }).click();
    await expect(page.getByText('complete · Candidate review summary')).toBeVisible({ timeout: 10000 });
    const notice = page.locator('article').filter({ hasText: 'Scheduled result' }).filter({ hasText: 'checks queued' });
    await expect(notice).toBeVisible({ timeout: 12000 });
    await notice.getByRole('button', { name: 'Mark scheduled result read' }).click();
    await expect(notice).toHaveCount(0);
    await page.getByRole('button', {name:'Schedule three reviews five minutes apart'}).click();
    const pending = page.locator('article').filter({hasText:'Review 2 of 3'});
    await expect(pending).toBeVisible({timeout:12000});
    await pending.getByRole('button',{name:'Pause task'}).click();
    await expect(pending).toContainText('paused');
    await pending.getByRole('button',{name:'Pause remaining series'}).click();
    await expect(pending.getByRole('button',{name:'Resume remaining series'})).toBeVisible();
    await pending.getByRole('button',{name:'Resume remaining series'}).click();
    await expect(pending).toContainText('queued');
    await pending.getByRole('button',{name:'Cancel remaining series'}).click();
    await expect(pending).toContainText('cancelled');
    await expect(pending.getByRole('button',{name:'Retry this revision'})).toHaveCount(0);
    await page.getByRole('button', { name: 'Open candidate and checks' }).first().click();
    await expect(page.getByRole('region', { name: 'Isolated candidate checks' }).getByText('Queued', { exact: true })).toBeVisible();
  } finally {
    await page.close();
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});
