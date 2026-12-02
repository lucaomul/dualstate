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
    await expect(page.getByText('Nina · reader', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Project members' })).toHaveCount(0);
    await page.getByText('Project tools', { exact: true }).click();
    await page.getByRole('button', { name: 'Independent States', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Create state' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Open Code Studio' }).click();
    await expect(page.getByText('Read-only', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Accept & save' })).toHaveCount(0);
  } finally {
    await page.goto('about:blank');
    await api.close();
    await rm(root, { force: true, recursive: true });
  }
});

test('required isolated checks gate approval and show the reported outcome', async ({ page }) => {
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
    await page.goto(origin + '/#integration?project=' + project.id);
    const approval = page.getByRole('button', { name: 'Approve and update stable' });
    await expect(approval).toBeDisabled();
    await expect(page.getByText('Required for approval')).toBeVisible();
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
    await approval.click();
    await page.getByRole('dialog', { name: 'Advance stable to this candidate?' }).getByRole('button', { name: 'Approve candidate' }).click();
    await expect(page.getByText('Workspace administrator', { exact: true })).toBeVisible();
  } finally {
    await page.goto('about:blank');
    await api.close();
    await rm(root, { force: true, recursive: true });
  }
});
