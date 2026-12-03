import { readFile } from 'node:fs/promises';
import AxeBuilder from '@axe-core/playwright';
import { test, expect } from '@playwright/test';

test('create two states, review an edit, and approve a candidate', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Project name', { exact: true }).fill('Release workspace');
  await page.getByLabel('Starter files').selectOption({ label: 'TypeScript example' });
  await page.getByRole('button', { name: 'Create project' }).click();
  for (const [name, owner] of [['State A', 'Avery'], ['State B', 'Blair']]) {
    const form = page.getByRole('heading', { name: 'Create isolated state' }).locator('../..');
    await form.getByLabel('State name').fill(name);
    await form.getByLabel('Owner').fill(owner);
    await form.getByRole('button', { name: 'Create state' }).click();
    await expect(page.getByRole('heading', { name })).toBeVisible();
  }
  await page.getByRole('heading', { name: 'State A' }).locator('../..').getByRole('button', { name: 'Open Code Studio' }).click();
  await expect(page.getByRole('code').filter({ hasText: 'src/contract.ts' })).toBeVisible();
  await expect(page.locator('.monaco-editor')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Source editor' })).toBeAttached();
  await page.getByRole('button', { name: 'Paste / replace' }).click();
  await page.getByLabel('Replacement source').fill('export interface Session { userId: string; createdAt?: string }\n');
  await page.getByRole('button', { name: 'Stage replacement draft' }).click();
  await expect(page.getByRole('button', { name: 'Accept & save' })).toBeDisabled();
  await page.getByRole('button', { name: 'Draft diff' }).click();
  await expect(page.locator('.monaco-diff-editor')).toBeVisible();
  await page.getByRole('button', { name: 'Analyze draft' }).click();
  await expect(page.getByText('1 changed symbols · 1 affected modules · 0 compiler diagnostics')).toBeVisible();
  await page.getByRole('button', { name: 'Accept & save' }).click();
  await expect(page.getByRole('button', { name: 'Analyze draft' })).toBeDisabled();
  await page.getByRole('button', { name: 'Workspace', exact: true }).click();
  await expect(page.getByText('Edit src/contract.ts', { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 1168, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1168);
  await page.getByRole('button', { name: 'Run Analysis' }).click();
  await expect(page.getByText('Analysis available').first()).toBeVisible();
  const node = page.locator('.react-flow__node').filter({ hasText: 'user.ts' });
  await expect(node).toBeVisible();
  await node.click();
  await expect(page.getByRole('button', { name: 'Open source' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Live Workspace' })).toBeVisible();
  await page.getByRole('button', { name: 'Create Integration' }).click();
  await page.getByRole('checkbox', { name: /State A/ }).check();
  await page.getByRole('checkbox', { name: /State B/ }).check();
  await page.getByRole('button', { name: 'Move State B earlier' }).click();
  await expect(page.getByRole('button', { name: 'Move State B earlier' })).toBeDisabled();
  await page.getByRole('button', { name: 'Preview integration' }).click();
  await expect(page.getByText('Pending approval')).toBeVisible();
  await page.getByLabel('Review file').selectOption({ label: 'src/contract.ts' });
  await expect(page.getByLabel('Candidate Git diff')).toContainText('createdAt?: string');
  await page.getByRole('button', { name: 'Approve and update stable' }).click();
  const approval = page.getByRole('dialog', { name: 'Advance stable to this candidate?' });
  await expect(approval.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(approval).toHaveCount(0);
  await expect(page.getByText('Pending approval')).toBeVisible();
  await page.getByRole('button', { name: 'Approve and update stable' }).click();
  await approval.getByRole('button', { name: 'Approve candidate' }).click();
  await expect(page.getByText('Integrated', { exact: true })).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download integration passport' }).click();
  const evidence = await download;
  expect(evidence.suggestedFilename()).toMatch(/^dualstate-passport-.+\.json$/);
  expect(JSON.parse(await readFile(await evidence.path(), 'utf8'))).toMatchObject({
    freshness: 'integrated', changedFiles: ['src/contract.ts'],
    approval: { approved: true, checkEvidence: { required: false, run: null } },
    checks: { availability: 'unavailable' },
  });

  await page.getByText('Project tools', { exact: true }).click();
  await page.getByRole('button', { name: 'Independent States', exact: true }).click();
  const statePanel = page.getByRole('heading', { name: 'State B' }).locator('../..');
  await statePanel.getByRole('button', { name: 'Archive state' }).click();
  await expect(statePanel.getByRole('button', { name: 'Restore state' })).toBeVisible();
  await statePanel.getByRole('button', { name: 'Restore state' }).click();
  await expect(statePanel.getByRole('button', { name: 'Archive state' })).toBeVisible();
  await statePanel.getByRole('button', { name: 'Preview rebase' }).click();
  await statePanel.getByRole('textbox', { name: 'Rebased state name' }).fill('State B on stable');
  await statePanel.getByRole('button', { name: 'Create rebased copy' }).click();
  await expect(page.getByRole('heading', { name: 'Code Studio' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Development state' }).locator('option:checked')).toHaveText('State B on stable');
});

test('theme persists and workspace navigation fits a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  await page.getByRole('button', { name: 'Executive Monochrome Light' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.getByRole('button', { name: 'Open navigation' }).click();
  await page.getByRole('button', { name: 'Workspace', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Live Workspace' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open navigation' })).toHaveAttribute('aria-expanded', 'false');
});

test('rename and delete a file after impact review', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Project name', { exact: true }).fill('File lifecycle');
  await page.getByLabel('Starter files').selectOption({ label: 'TypeScript example' });
  await page.getByRole('button', { name: 'Create project' }).click();
  await page.getByLabel('State name').fill('Refactor');
  await page.getByLabel('Owner').fill('Avery');
  await page.getByRole('button', { name: 'Create state' }).click();
  await page.getByRole('button', { name: 'Open Code Studio' }).click();
  await page.getByRole('button', { name: 'Rename or delete' }).click();
  await page.getByLabel('Destination path').fill('src/session.ts');
  await expect(page.getByRole('button', { name: 'Commit rename' })).toBeDisabled();
  await page.getByRole('button', { name: 'Analyze file operation' }).click();
  await expect(page.getByText('1 affected modules · 1 compiler diagnostics')).toBeVisible();
  await page.getByRole('button', { name: 'Commit rename' }).click();
  await expect(page.getByRole('code').filter({ hasText: 'src/session.ts' })).toBeVisible();
  await page.getByRole('button', { name: 'Rename or delete' }).click();
  await page.getByLabel('File operation').selectOption('delete');
  await page.getByRole('button', { name: 'Analyze file operation' }).click();
  await page.getByRole('button', { name: 'Commit deletion' }).click();
  await expect(page.getByRole('button', { name: 'src/session.ts' })).toHaveCount(0);
  await expect(page.getByRole('code').filter({ hasText: 'src/user.ts' })).toBeVisible();
});

test('keeps unsaved new-file drafts across a reload', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Project name', { exact: true }).fill('Durable drafts');
  await page.getByRole('button', { name: 'Create project' }).click();
  await page.getByLabel('State name').fill('Draft state');
  await page.getByLabel('Owner').fill('Avery');
  await page.getByRole('button', { name: 'Create state' }).click();
  await page.getByRole('button', { name: 'Open Code Studio' }).click();
  await page.getByLabel('New file path').fill('draft.ts');
  await page.getByRole('button', { name: 'New file', exact: true }).click();
  await page.getByRole('button', { name: 'Paste / replace' }).click();
  await page.getByLabel('Replacement source').fill('export const draft = true;');
  await page.getByRole('button', { name: 'Stage replacement draft' }).click();
  await expect(page.locator('.view-lines')).toContainText('export');
  await page.reload();
  await page.getByLabel('Project', { exact: true }).selectOption({ label: 'Durable drafts' });
  await page.getByRole('button', { name: 'Code Studio', exact: true }).click();
  await page.getByRole('button', { name: 'draft.ts', exact: true }).first().click();
  await expect(page.locator('.view-lines')).toContainText('export');
  await expect(page.getByRole('button', { name: 'Accept & save' })).toBeDisabled();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Discard draft' }).click();
  await expect(page.getByRole('button', { name: 'draft.ts', exact: true })).toHaveCount(0);
});

test('replays a text conflict in isolation before asking for approval', async ({ page }) => {
  const request = page.request;
  const project = await (await request.post('/api/projects', { data: {
    name: 'Resolver sandbox', files: [{ path: 'example.ts', content: 'export const value = 1;\n' }],
  } })).json();
  const url = '/api/projects/' + project.id;
  const states: string[] = [];
  for (const [name, number] of [['Left', 2], ['Right', 3]] as const) {
    const state = await (await request.post(url + '/states', { data: { name, owner: name } })).json();
    states.push(state.id);
    expect((await request.put(url + '/states/' + state.id + '/file', { data: {
      path: 'example.ts', revision: state.head, content: 'export const value = ' + number + ';\n',
    } })).ok()).toBe(true);
  }
  expect((await request.post(url + '/integrations', { data: { states } })).ok()).toBe(true);
  await page.goto('/');
  await page.getByLabel('Project', { exact: true }).selectOption({ label: 'Resolver sandbox' });
  await page.getByRole('button', { name: 'Integration', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Build resolved candidate' })).toBeDisabled();
  await page.getByRole('button', { name: 'Edit merged text' }).click();
  await page.getByRole('textbox', { name: 'Resolution for example.ts' }).fill('export const value = 4;\n');
  await page.getByRole('button', { name: 'Build resolved candidate' }).click();
  await expect(page.getByText('Pending approval', { exact: true })).toBeVisible();
  expect((await (await request.get(url)).json()).stable).toBe(project.stable);
  await expect(page.getByRole('button', { name: 'Approve and update stable' })).toBeEnabled();
});

test('quick switch opens files using the keyboard and keeps the link reloadable', async ({ page }) => {
  const project = await (await page.request.post('/api/projects', { data: {
    name: 'Keyboard workspace', files: [{ path: 'src/keyboard.ts', content: 'export const keyboard = true;\n' }],
  } })).json();
  const state = await (await page.request.post('/api/projects/' + project.id + '/states', { data: { name: 'Feature', owner: 'Tester' } })).json();
  await page.goto('/#workspace?project=' + project.id);
  await expect(page.getByText('Live updates')).toBeVisible();
  await page.keyboard.press('Control+k');
  const search = page.getByRole('combobox', { name: 'Search pages and files' });
  await expect(search).toBeFocused();
  await search.fill('keyboard.ts');
  await expect(page.getByRole('option', { name: /src\/keyboard.ts/ })).toBeVisible();
  await search.press('Enter');
  await expect(page.getByRole('heading', { name: 'Code Studio' })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(state.id));
  await page.reload();
  await expect(page.getByRole('code').filter({ hasText: 'src/keyboard.ts' })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Browse files' }).click();
  await expect(page.getByRole('textbox', { name: 'Filter files' })).toBeVisible();
  await page.getByRole('button', { name: 'Hide files' }).click();
  await expect(page.getByRole('textbox', { name: 'Filter files' })).toBeHidden();
  await page.getByRole('button', { name: 'Paste / replace' }).click();
  await page.getByLabel('Replacement source').fill('export const keyboard = false;\n');
  await page.getByRole('button', { name: 'Stage replacement draft' }).click();
  await page.getByRole('textbox', { name: 'Source editor' }).focus();
  await page.keyboard.press('Control+s');
  await expect(page.getByText('Draft reviewed')).toBeVisible();
  expect((await (await page.request.get('/api/projects/' + project.id)).json()).states[0].head).toBe(state.head);
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Live Workspace' })).toBeVisible();
});

test('workspace and keyboard search pass the accessibility smoke scan', async ({ page }) => {
  const project = await (await page.request.post('/api/projects', { data: { name: 'Accessible workspace' } })).json();
  await page.request.post('/api/projects/' + project.id + '/states', { data: { name: 'Accessible state', owner: 'Tester' } });
  await page.goto('/#workspace?project=' + project.id);
  await expect(page.getByText('Accessible state', { exact: true })).toBeVisible();
  const scan = () => new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  let result = await scan();
  expect(result.violations).toEqual([]);
  await page.getByRole('button', { name: 'Quick switch' }).click();
  await expect(page.getByRole('dialog', { name: 'Quick switch' })).toBeVisible();
  result = await scan();
  expect(result.violations).toEqual([]);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  await page.getByRole('button', { name: 'Executive Monochrome Light', exact: true }).click();
  await page.getByRole('button', { name: 'Workspace', exact: true }).click();
  await expect(page.getByText('Accessible state', { exact: true })).toBeVisible();
  expect((await scan()).violations).toEqual([]);
});

test('resolves a rebase conflict and opens a separate state', async ({ page }) => {
  const request = page.request;
  const project = await (await request.post('/api/projects', { data: {
    name: 'Interactive rebase', files: [{ path: 'example.ts', content: 'export const value = 1;\n' }],
  } })).json();
  const url = '/api/projects/' + project.id;
  const feature = await (await request.post(url + '/states', { data: { name: 'Feature', owner: 'Tester' } })).json();
  const update = await (await request.post(url + '/states', { data: { name: 'Stable update', owner: 'Tester' } })).json();
  for (const [state, number] of [[feature, 3], [update, 2]] as const) {
    expect((await request.put(url + '/states/' + state.id + '/file', { data: {
      path: 'example.ts', revision: state.head, content: 'export const value = ' + number + ';\n',
    } })).ok()).toBe(true);
  }
  const candidate = await (await request.post(url + '/integrations', { data: { states: [update.id] } })).json();
  expect((await request.post(url + '/integrations/' + candidate.id + '/approve', { data: { candidate: candidate.candidate } })).ok()).toBe(true);
  await page.goto('/#states?project=' + project.id);
  const statePanel = page.getByRole('heading', { name: 'Feature', exact: true }).locator('../..');
  await statePanel.getByRole('button', { name: 'Preview rebase' }).click();
  await expect(statePanel.getByRole('button', { name: 'Continue rebase' })).toBeDisabled();
  await statePanel.getByRole('button', { name: 'Edit merged text' }).click();
  await statePanel.getByRole('textbox', { name: 'Resolution for example.ts' }).fill('export const value = 4;\n');
  await statePanel.getByRole('button', { name: 'Continue rebase' }).click();
  await statePanel.getByRole('button', { name: 'Create rebased copy' }).click();
  await expect(page.getByRole('heading', { name: 'Code Studio' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Development state' }).locator('option:checked')).toHaveText('Feature · rebased');
  const current = await (await request.get(url)).json();
  expect(current.stable).toBe(candidate.candidate);
  const copied = current.states.find((state: { name: string }) => state.name === 'Feature · rebased');
  expect((await (await request.get(url + '/states/' + copied.id + '/file?path=example.ts')).json()).content).toContain('= 4;');
});

test('compares isolated revisions and opens a real file diff', async ({ page }) => {
  const project = await (await page.request.post('/api/projects', { data: {
    name: 'Compare feature revisions', files: [{ path: 'example.ts', content: 'export const original = 1;\n' }],
  } })).json();
  const url = '/api/projects/' + project.id;
  for (const [name, content] of [['Starting point', 'Left'], ['Other approach', 'Right']]) {
    const state = await (await page.request.post(url + '/states', { data: { name, owner: 'Jo' } })).json();
    expect((await page.request.put(url + '/states/' + state.id + '/file', { data: {
      path: 'example.ts', content: 'export const original = "' + content + '";\n', revision: state.head,
    } })).ok()).toBe(true);
  }
  await page.goto('/#states?project=' + project.id);
  const comparison = page.getByRole('heading', { name: 'Compare states' }).locator('../..');
  await expect(comparison.getByText(/^Common base /)).toBeVisible();
  await expect(comparison.getByText(/1 file changed in both states/)).toBeVisible();
  await comparison.getByLabel('Compare file').selectOption({ label: 'example.ts' });
  await expect(comparison.locator('.monaco-diff-editor')).toBeVisible();
  await expect(comparison.locator('.monaco-diff-editor')).toContainText('Right');
  await expect(comparison.locator('.monaco-diff-editor')).toContainText('Left');
});

test('restores a historical file through draft review without rewinding the state', async ({ page }) => {
  const project = await (await page.request.post('/api/projects', { data: {
    name: 'File history', files: [{ path: 'example.ts', content: 'export const original = 1;\n' }],
  } })).json();
  const base = '/api/projects/' + project.id;
  const state = await (await page.request.post(base + '/states', { data: { name: 'Changes', owner: 'Jo' } })).json();
  const file = base + '/states/' + state.id + '/file';
  const saved = await (await page.request.put(file, { data: {
    path: 'example.ts', revision: state.head, content: 'export const original = 2;\n',
  } })).json();
  await page.goto('/#code?project=' + project.id + '&state=' + state.id + '&file=example.ts');
  const historyButton = page.getByRole('button', { name: 'Restore previous version' });
  await historyButton.click();
  await expect(historyButton).toHaveAttribute('aria-expanded', 'true');
  await page.getByRole('combobox', { name: 'File revision', exact: true }).selectOption({ value: state.head });
  await page.getByRole('button', { name: 'Stage selected version' }).click();
  await expect(page.locator('.monaco-diff-editor')).toBeVisible();
  const beforeReview = await page.request.get(file + '?path=example.ts');
  expect(beforeReview.ok(), await beforeReview.text()).toBe(true);
  expect((await beforeReview.json()).revision).toBe(saved.revision);
  await page.getByRole('button', { name: 'Analyze draft' }).click();
  await page.getByRole('button', { name: 'Accept & save' }).click();
  await expect.poll(async () => (await (await page.request.get(file + '?path=example.ts')).json()).content).toBe('export const original = 1;\n');
  expect((await (await page.request.get(file + '?path=example.ts')).json()).revision).not.toBe(state.head);
});
