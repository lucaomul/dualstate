import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { createApi } from '../apps/api/src/server';

test('contributors confirm source evidence and claim two states before inspecting the actual Pip overlap', async ({
  browser,
}) => {
  const root = await mkdtemp(join(tmpdir(), 'dualstate-feature-ui-')),
    token = randomBytes(32).toString('hex');
  const api = await createApi({ root, token, webRoot: resolve('apps/web/dist') });
  const first = await browser.newContext({ viewport: { width: 1440, height: 1000 } }),
    second = await browser.newContext();
  try {
    const origin = await api.listen({ host: '127.0.0.1', port: 0 });
    async function post(path: string, data: object, key = token) {
      const response = await first.request.post(origin + '/api' + path, {
        data,
        headers: { authorization: 'Bearer ' + key },
      });
      expect(response.status(), await response.text()).toBe(200);
      return response.json();
    }
    const project = await post('/projects', {
      name: 'Launch workspace',
      files: [{ path: 'src/main.ts', content: 'export const start = 1;' }],
    });
    const base = '/projects/' + project.id;
    const a = await post(base + '/members', { name: 'Alex', role: 'contributor' }),
      b = await post(base + '/members', { name: 'Morgan', role: 'contributor' });
    const desktop = await post(base + '/states', { name: 'Desktop launch', owner: 'Alex' }, a.token);
    const mobile = await post(base + '/states', { name: 'Mobile launch', owner: 'Morgan' }, b.token);
    const page = await first.newPage(),
      peer = await second.newPage();
    for (const [tab, key] of [
      [page, a.token],
      [peer, b.token],
    ] as const) {
      await tab.addInitScript((t) => sessionStorage.setItem('dualstate-token', t), key);
      await tab.goto(origin + '/#team?project=' + project.id);
      await tab.getByText('Feature map and work ownership', { exact: true }).click();
    }
    await page.getByText('Confirm a feature from source', { exact: true }).click();
    await page.getByLabel('src/main.ts · entry').check();
    await page.getByLabel('Confirmed feature name').fill('Launch screen');
    await page.getByRole('button', { name: 'Confirm feature', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Launch screen' })).toBeVisible();
    await peer.reload();
    await peer.getByText('Feature map and work ownership', { exact: true }).click();
    for (const [tab, state] of [
      [page, desktop],
      [peer, mobile],
    ] as const) {
      await tab.getByLabel('My development state').selectOption(state.id);
      await tab.getByRole('button', { name: 'Claim work in this state' }).click();
      await expect(tab.getByText('Work linked to your state and Coordinator.')).toBeVisible();
    }
    await page.reload();
    await page.getByText('Feature map and work ownership', { exact: true }).click();
    await expect(page.getByText(/Alex · Desktop launch · in progress/)).toBeVisible();
    await expect(page.getByText(/Morgan · Mobile launch · in progress/)).toBeVisible();
    await page.getByText(/Confirmed source ·/).click();
    await page.getByRole('button',{name:'src/main.ts',exact:true}).click();
    await expect(page.locator('pre').filter({hasText:'export const start = 1;'})).toBeVisible();
    for (const [member, state, value] of [[a, desktop, 2], [b, mobile, 3]] as const) {
      const save = await first.request.put(origin + '/api' + base + '/states/' + state.id + '/file', {
        headers: { authorization: 'Bearer ' + member.token },
        data: { path: 'src/main.ts', revision: state.head, content: 'export const start = ' + value + ';' },
      });
      expect(save.status(), await save.text()).toBe(200);
    }
    await page.reload();
    await page.getByText('Feature map and work ownership', { exact: true }).click();
    await page.getByText('State Radar', { exact: true }).click();
    await expect(page.getByText(/Both states changed 1 file|Both states modified the same exported declarations/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Compare current states' })).toBeEnabled();
    if (process.env.DUALSTATE_REVIEW_SCREENSHOTS) {
      const dir = process.env.DUALSTATE_REVIEW_SCREENSHOTS;
      await mkdir(dir, { recursive: true });
      await page.getByRole('heading', { name: 'Launch screen' }).scrollIntoViewIfNeeded();
      await page.screenshot({ path: join(dir, 'feature-ownership.png'), animations: 'disabled' });
    }
    await page.getByRole('button', { name: 'Compare current states' }).click();
    await expect(page).toHaveURL(/[?&]compare=/);
    await page.getByRole('button', { name: 'Build combined candidate' }).click();
    await expect(page).toHaveURL(/#integration\?.*&report=/);
    await expect(page.getByText('Conflicts found', { exact: true })).toBeVisible();
    const reportId = new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('report');
    const report = await first.request.get(origin + '/api' + base + '/integrations/' + reportId, {
      headers: { authorization: 'Bearer ' + a.token },
    });
    expect(report.ok()).toBe(true);
    expect(await report.json()).toMatchObject({
      stable: project.stable, candidate: null, approved: false, conflicts: ['src/main.ts'],
      states: expect.arrayContaining([expect.objectContaining({ id: desktop.id }), expect.objectContaining({ id: mobile.id })]),
    });
    await page.goBack();
    await page.goBack();
    await page.getByText('Feature map and work ownership', { exact: true }).click();
    await page
      .getByRole('article')
      .filter({ has: page.getByRole('heading', { name: 'Launch screen' }) })
      .getByRole('button', { name: 'Open Coordinator' })
      .click();
    await expect(page).toHaveURL(/coordinator/);
    const overlap = page.getByText(/open work items reference the same implementation path/);
    await page.locator('details').filter({ has: overlap }).getByText('Show evidence', { exact: true }).click();
    await expect(overlap).toBeVisible();
    await page.goto(origin + '/#team?project=' + project.id);
    await page.getByText('Feature map and work ownership', { exact: true }).click();
    const alex = page.getByRole('listitem').filter({ hasText: 'Alex · Desktop launch · in progress' });
    await alex.getByRole('button', { name: 'Open in Code Studio' }).click();
    await expect(page).toHaveURL(new RegExp('state=' + desktop.id + '.*file=src'));
    await page.goBack();
    await page.getByText('Feature map and work ownership', { exact: true }).click();
    await alex.getByRole('button', { name: 'Start private Builder conversation' }).click();
    await expect(page.getByLabel('Source path (optional)')).toHaveValue('src/main.ts');
    await expect(page.getByRole('textbox', { name: 'Request', exact: true })).toHaveValue(/Launch screen feature/);
    await expect(page.getByLabel('Propose replacement for the selected file')).not.toBeChecked();
    const room = new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('room');
    expect(room).toBeTruthy();
    const hidden = await second.request.get(origin + '/api' + base + '/spaces/' + room, {
      headers: { authorization: 'Bearer ' + b.token },
    });
    expect(hidden.status()).toBe(404);
  } finally {
    await first.close();
    await second.close();
    await api.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('a project maintainer assigns confirmed work and the named developer starts it in their state', async ({ browser }) => {
  const root = await mkdtemp(join(tmpdir(), 'dualstate-feature-assignment-'));
  const admin = randomBytes(32).toString('hex');
  const api = await createApi({ root, token: admin, webRoot: resolve('apps/web/dist') });
  const manager = await browser.newContext();
  const developer = await browser.newContext();
  try {
    const origin = await api.listen({ host: '127.0.0.1', port: 0 });
    async function post(url: string, data: object) {
      const result = await manager.request.post(origin + '/api' + url, { data, headers: { authorization: 'Bearer ' + admin } });
      expect(result.ok(), await result.text()).toBe(true);
      return result.json();
    }
    const project = await post('/projects', { name:'Assignment', files:[{path:'src/main.ts',content:'export const start = 1;'}] });
    const base = '/projects/' + project.id;
    const person = await post(base + '/members', { name: 'Dev', role: 'contributor' });
    const reviewer = await post(base + '/members', { name: 'Viewer', role: 'reader' });
    const state = await post(base + '/states', { name: 'Development', owner:'Dev' });
    await post(base + '/features', { name:'Start screen', state:'stable', revision: project.stable, paths:['src/main.ts'] });
    async function open(context: typeof manager, token: string) {
      const page = await context.newPage();
      await page.addInitScript(key => sessionStorage.setItem('dualstate-token', key), token);
      await page.goto(origin + '/#team?project=' + project.id);
      await page.getByText('Feature map and work ownership', { exact: true }).click();
      return page;
    }
    const assignment = await open(manager, admin);
    const assignee = assignment.getByLabel('Assign work to');
    await assignee.selectOption(person.member.id);
    await expect(assignee.locator('option[value="' + reviewer.member.id + '"]')).toHaveCount(0);
    await assignment.getByLabel('Target development state').selectOption(state.id);
    await assignment.getByRole('button', { name: 'Save work assignment' }).click();
    await expect(assignment.getByText('Work assigned in Coordinator.')).toBeVisible();
    const work = await open(developer, person.token);
    await expect(work.getByText(/Dev · Development · open/)).toBeVisible();
    await work.getByLabel('My development state').selectOption(state.id);
    await work.getByRole('button', { name: 'Claim work in this state' }).click();
    await expect(work.getByText(/Dev · Development · in progress/)).toBeVisible();
    await work.goto(origin + '/#coordinator?project=' + project.id);
    await work.getByRole('button', { name: 'Manage work items' }).click();
    await work.getByRole('button', { name: 'Edit work item' }).click();
    await expect(work.getByLabel('Assignee')).toBeDisabled();
    await expect(work.getByLabel('Development state')).toBeDisabled();
    await expect(work.getByLabel('Implementation path')).toHaveValue('src/main.ts');
    await work.getByLabel('Work status').selectOption('done');
    await work.getByRole('button', { name: 'Save work item' }).click();
    await expect(work.getByText(/Done · Dev · Development/i)).toBeVisible();
  } finally {
    await manager.close();
    await developer.close();
    await api.close();
    await rm(root,{recursive:true,force:true});
  }
});
