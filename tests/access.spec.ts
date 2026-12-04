import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { createApi } from '../apps/api/src/server.ts';

test('admin enrolls a reader, and switching tokens changes the visible permissions', async ({ page }) => {
  const root = await mkdtemp(join(tmpdir(), 'dualstate-member-browser-'));
  const token = 'browser-fixture-administrator-token-42';
  const api = await createApi({ root, token, webRoot: resolve('apps/web/dist') });
  try {
    const origin = await api.listen({ host: '127.0.0.1', port: 0 });
    const authorization = { authorization: 'Bearer ' + token };
    const project = await (await page.request.post(origin + '/api/projects', {
      headers: authorization, data: { name: 'Members', files: [{ path: 'example.ts', content: 'export const x = 1;' }] },
    })).json();
    await page.request.post(origin + '/api/projects/' + project.id + '/states', {
      headers: authorization, data: { name: 'Feature', owner: 'Tester' },
    });
    await page.addInitScript(value => sessionStorage.setItem('dualstate-token', value), token);
    const document = await page.goto(origin + '/#settings?project=' + project.id);
    expect(document?.headers()['content-security-policy']).toContain("frame-ancestors 'none'");
    await page.getByLabel('Member name').fill('Nina');
    await page.getByRole('button', { name: 'Add member' }).click();
    const issued = await page.getByLabel('Issued access token', { exact: true }).inputValue();
    expect(issued).toMatch(/^ds_/);
    await page.getByLabel('Access token', { exact: true }).fill(issued);
    await page.getByRole('button', { name: 'Apply token' }).click();
    await expect(page.getByText('Nina · Viewer', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Project members' })).toHaveCount(0);
    await page.getByText('Project tools', { exact: true }).click();
    await page.getByRole('button', { name: 'Independent States', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Create state' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Open Code Studio' }).click();
    await expect(page.getByText('Read-only', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Accept & save' })).toHaveCount(0);
  } finally {
    await page.context().close();
    await api.close();
    await rm(root, { force: true, recursive: true });
  }
});

test('required isolated checks gate approval and show the reported outcome', async ({ page }) => {
  test.setTimeout(45_000);
  const root = await mkdtemp(join(tmpdir(), 'dualstate-check-browser-'));
  const token = 'browser-fixture-administrator-token-43';
  const runnerToken = 'browser-fixture-check-runner-token-43';
  const profile = 'sha256:' + 'b'.repeat(64);
  const api = await createApi({ root, token, webRoot: resolve('apps/web/dist'), runner: { token: runnerToken, profile, required: true } });
  try {
    const origin = await api.listen({ host: '127.0.0.1', port: 0 });
    const authorization = { authorization: 'Bearer ' + token };
    const runner = { authorization: 'Bearer ' + runnerToken };
    const project = await (await page.request.post(origin + '/api/projects', {
      headers: authorization, data: { name: 'Checked project' },
    })).json();
    const base = origin + '/api/projects/' + project.id;
    const state = await (await page.request.post(base + '/states', { headers: authorization, data: { name: 'Candidate', owner: 'Tester' } })).json();
    await page.request.put(base + '/states/' + state.id + '/file', {
      headers: authorization, data: { path: 'example.ts', revision: state.head, content: 'export const expected = true;' },
    });
    const report = await (await page.request.post(base + '/integrations', { headers: authorization, data: { states: [state.id] } })).json();
    await page.addInitScript(value => sessionStorage.setItem('dualstate-token', value), token);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(origin + '/#integration?project=' + project.id);
    const approval = page.getByRole('button', { name: 'Approve and update stable' });
    await expect(approval).toBeDisabled();
    await expect(page.getByText('Required for approval')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    await page.getByRole('button', { name: 'Run isolated checks' }).click();
    await expect(page.getByText('Queued', { exact: true })).toBeVisible();
    const { job } = await (await page.request.post(origin + '/api/runner/claim', { headers: runner, data: { profile } })).json();
    expect(job.revision).toBe(report.candidate);
    const headers = { ...runner, 'x-dualstate-lease': job.lease };
    const lease = origin + '/api/runner/jobs/' + job.id;
    const archive = await page.request.get(lease + '/archive', { headers });
    expect(archive.ok()).toBe(true);
    expect((await page.request.post(lease + '/result', { headers, data: {
      revision: job.revision, checksum: archive.headers()['x-content-sha256'], outcome: 'passed',
    } })).ok()).toBe(true);
    await expect(page.getByText('Passed', { exact: true })).toBeVisible();
    await expect(approval).toBeEnabled();
    await approval.click();
    await page.getByRole('dialog', { name: 'Advance stable to this candidate?' }).getByRole('button', { name: 'Approve candidate' }).click();
    await expect(page.getByText('Workspace administrator', { exact: true })).toBeVisible();
  } finally {
    await page.context().close();
    await api.close();
    await rm(root, { force: true, recursive: true });
  }
});

test('owner creates a redeem-once invite and a second browser joins the project', async ({ browser }) => {
  const root = await mkdtemp(join(tmpdir(), 'dualstate-invite-browser-'));
  const token = 'browser-fixture-invitation-administrator';
  const api = await createApi({ root, token, webRoot: resolve('apps/web/dist') });
  const owner = await browser.newContext();
  const invited = await browser.newContext();
  try {
    const origin = await api.listen({ host: '127.0.0.1', port: 0 });
    const project = await (await owner.request.post(origin + '/api/projects', {
      headers: { authorization: 'Bearer ' + token }, data: { name: 'Team project' },
    })).json();
    await owner.addInitScript(value => sessionStorage.setItem('dualstate-token', value), token);
    const settings = await owner.newPage();
    await settings.goto(origin + '/#settings?project=' + project.id);
    await settings.getByLabel('Collaborator name').fill('Casey');
    await settings.getByRole('button', { name: 'Create invitation' }).click();
    const code = await settings.getByLabel('Invitation code', { exact: true }).inputValue();
    const home = await invited.newPage();
    await home.goto(origin);
    await home.getByRole('button', { name: 'Join project' }).click();
    await home.getByLabel('Invitation code').fill(code);
    await home.getByRole('button', { name: 'Accept invitation' }).click();
    await expect(home.getByLabel('Your workspace access token')).toHaveValue(/^ds_/);
    await home.getByRole('button', { name: 'Open joined project' }).click();
    await expect(home.getByRole('combobox', { name: 'Project', exact: true }).locator('option:checked')).toHaveText('Team project');
    await expect(home.getByRole('heading', { name: 'Live Workspace' })).toBeVisible();
  } finally {
    await Promise.all([owner.close(), invited.close()]);
    await api.close();
    await rm(root, { force: true, recursive: true });
  }
});

test('peer review policy requires a different active maintainer and preserves the exact approval evidence', async ({ browser }) => {
  const root = await mkdtemp(join(tmpdir(), 'dualstate-peer-review-'));
  const admin = 'browser-fixture-peer-review-administrator';
  const api = await createApi({ root, token: admin, requirePeerReview: true, webRoot: resolve('apps/web/dist') });
  const context = await browser.newContext();
  try {
    const origin = await api.listen({ host: '127.0.0.1', port: 0 });
    async function call(token: string, method: 'GET' | 'POST' | 'PUT' | 'PATCH', path: string, data?: object, status = 200) {
      const result = await context.request.fetch(origin + '/api' + path, { method, headers: { authorization: 'Bearer ' + token }, data });
      expect(result.status(), await result.text()).toBe(status);
      return result.json();
    }
    const project = await call(admin, 'POST', '/projects', { name: 'Team review', files: [{ path: 'example.ts', content: 'export const value = 0;' }] });
    const base = '/projects/' + project.id;
    const owner = await call(admin, 'POST', base + '/members', { name: 'Avery', role: 'maintainer' });
    const peer = await call(admin, 'POST', base + '/members', { name: 'Blair', role: 'maintainer' });
    const state = await call(owner.token, 'POST', base + '/states', { name: 'Change', owner: 'Avery' });
    await call(owner.token, 'PUT', base + '/states/' + state.id + '/file', { path: 'example.ts', revision: state.head, content: 'export const value = 1;' });
    const report = await call(owner.token, 'POST', base + '/integrations', { states: [state.id] });
    const target = base + '/integrations/' + report.id;
    const candidate = report.candidate;
    const review = (token: string, decision: string) => call(token, 'POST', target + '/review', { candidate, decision });
    await review(owner.token, 'looks_good');
    await call(owner.token, 'POST', target + '/approve', { candidate }, 409);
    await review(peer.token, 'needs_changes');
    await call(owner.token, 'POST', target + '/approve', { candidate }, 409);
    const flagged = await call(owner.token, 'GET', base + '/pip');
    expect(flagged.findings).toContainEqual(expect.objectContaining({
      rule: 'peer_review', conclusion: 'An active maintainer has requested changes on this candidate.',
      action: { kind: 'report', report: report.id },
      evidence: [expect.objectContaining({ revision: candidate })],
    }));
    await review(peer.token, 'looks_good');
    await call(admin, 'PATCH', base + '/members/' + peer.member.id, { role: 'reader' });
    await call(owner.token, 'POST', target + '/approve', { candidate }, 409);
    expect((await call(owner.token, 'GET', base)).stable).toBe(project.stable);

    const page = await context.newPage();
    await page.addInitScript(value => sessionStorage.setItem('dualstate-token', value), owner.token);
    await page.goto(origin + '/#integration?project=' + project.id + '&report=' + report.id);
    const approval = page.getByRole('button', { name: 'Approve and update stable' });
    await expect(approval).toBeDisabled();
    await expect(page.locator('#main-content').getByText(
      'A different active project maintainer must review this candidate before approval.',
    )).toBeVisible();
    await call(admin, 'PATCH', base + '/members/' + peer.member.id, { role: 'maintainer' });
    await review(peer.token, 'looks_good');
    await page.reload();
    await expect(approval).toBeEnabled();
    await approval.click();
    await page.getByRole('dialog', { name: 'Advance stable to this candidate?' }).getByRole('button', { name: 'Approve candidate' }).click();
    await expect.poll(async () => (await call(owner.token, 'GET', base)).stable).toBe(candidate);
    await expect.poll(async () => (await call(owner.token, 'GET', target + '/passport')).approval.peerReview)
      .toMatchObject({ actor: { id: peer.member.id }, revision: candidate, decision: 'looks_good' });
  } finally {
    await context.close();
    await api.close();
    await rm(root, { force: true, recursive: true });
  }
});
