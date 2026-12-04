import { createHmac, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { git, reviewPushArguments } from '../apps/api/src/git.ts';
import { GitHubApp } from '../apps/api/src/github.ts';
import { createApi } from '../apps/api/src/server.ts';

test('imports a repository, publishes an approved candidate, and refreshes the exact PR status', async ({ page }) => {
  const root = await mkdtemp(join(tmpdir(), 'dualstate-github-browser-'));
  const upstream = join(root, 'upstream');
  await mkdir(upstream);
  const admin = 'github-browser-administrator-fixture';
  const webhook = randomBytes(32).toString('hex');
  const credential = 'github-browser-installation-fixture';
  const source = { id: 700, full_name: 'example/private-tool', private: true, default_branch: 'trunk' };
  const key = String(generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }));
  let providerCheck='failure';
  let publication: { number: number; state: 'open' | 'closed'; merged_at?: string; head: unknown; base: unknown } | undefined;
  const readRef = async (ref: string) => (await git(upstream, 'rev-parse', '--verify', 'refs/heads/' + ref)).trim();
  const app = new GitHubApp('100', 200, key, async (input, config) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/access_tokens')) return Response.json({ token: credential });
    if (url.pathname === '/installation/repositories') return Response.json({ repositories: [source] });
    if (url.pathname === '/repositories/700') return Response.json(source);
    if (url.pathname === '/repos/example/private-tool/branches') {
      return Response.json([{ name: 'trunk', commit: { sha: (await git(upstream, 'rev-parse', 'HEAD')).trim() } }]);
    }
    if (url.pathname.includes('/git/ref/heads/')) {
      try { return Response.json({ object: { sha: await readRef(url.pathname.split('/heads/')[1]) } }); }
      catch { return new Response(null, { status: 404 }); }
    }
    if (url.pathname === '/repos/example/private-tool/pulls') {
      if (config?.method === 'GET') return Response.json([]);
      const { head, base } = JSON.parse(String(config?.body));
      publication = { number: 17, state: 'open', head: { sha: await readRef(head), ref: head, repo: { id: 700 } },
        base: { ref: base, repo: { id: 700 } } };
      return Response.json(publication, { status: 201 });
    }
    if(url.pathname.endsWith('/check-runs') && publication){
      const head=publication.head as {sha:string};
      return Response.json({total_count:1,check_runs:[{id:13,name:'Browser suite',head_sha:head.sha,status:'completed',conclusion:providerCheck,completed_at:'2026-01-01T01:00:00Z'}]});
    }
    if(url.pathname.endsWith('/pulls/17/reviews') && publication){
      const head=publication.head as {sha:string};
      return Response.json([{id:14,user:{login:'fixture-reviewer'},state:'COMMENTED',commit_id:head.sha},
        {id:15,user:{login:'fixture-reviewer'},state:'APPROVED',commit_id:'b'.repeat(40)}]);
    }
    if (url.pathname === '/repos/example/private-tool/pulls/17') return Response.json(publication);
    throw new Error('Unexpected mocked provider operation');
  });
  const api = await createApi({ root, token: admin, github: app, githubWebhookSecret: webhook, githubPublish: true, webRoot: resolve('apps/web/dist'),
    fetchSource: async (cwd, url, branch, access, depth = 1) => {
      expect(url).toBe('https://github.com/example/private-tool.git');
      expect(access).toBe(credential);
      await git(cwd, '-c', 'protocol.file.allow=always', 'fetch', '--depth=' + depth, upstream, 'refs/heads/' + branch + ':refs/heads/main');
    },
    pushSource: async (cwd, _url, revision, branch, access) => {
      expect(access).toBe(credential);
      await git(cwd, '-c', 'protocol.file.allow=always', ...reviewPushArguments(upstream, revision, branch));
    },
  });
  try {
    await git(upstream, 'init', '--initial-branch=trunk');
    await writeFile(join(upstream, 'index.html'), '<h1>Imported source</h1>');
    await writeFile(join(upstream, 'package.json'), JSON.stringify({ dependencies: { react: '^19.0.0' }, devDependencies: { vite: '^8.0.0' } }));
    await git(upstream, 'add', '.');
    await git(upstream, 'commit', '-m', 'Initial source');
    const before = (await git(upstream, 'rev-parse', 'HEAD')).trim();
    const browserOrigin = await api.listen({ host: '127.0.0.1', port: 0 });
    await page.addInitScript(value => sessionStorage.setItem('dualstate-token', value), admin);
    await page.goto(browserOrigin + '/#sources?source=git');
    await page.getByRole('button', { name: 'Choose GitHub repository' }).click();
    await page.getByRole('combobox', { name: 'Repository', exact: true }).selectOption({ label: 'example/private-tool (private)' });
    await expect(page.getByRole('combobox', { name: 'GitHub branch' })).toHaveValue('trunk');
    await page.getByLabel('Local project name').fill('Private browser fixture');
    await page.getByRole('button', { name: 'Import selected branch' }).click();
    await expect(page.getByRole('heading', { name: 'GitHub synchronization' })).toBeVisible();
    const projectUrl = page.url();
    const projectId = new URLSearchParams(new URL(projectUrl).hash.split('?')[1]).get('project');
    const endpoint = browserOrigin + '/api/projects/' + projectId;
    const headers = { authorization: 'Bearer ' + admin };
    const imported = await page.request.get(endpoint, { headers });
    expect(await imported.json()).toMatchObject({ github: true, stable: before, origin: { branch: 'trunk' } });
    expect(await imported.text()).not.toContain(credential);
    await writeFile(join(upstream, 'index.html'), '<h1>Updated upstream</h1>');
    await git(upstream, 'commit', '-am', 'Advance upstream');
    const after = (await git(upstream, 'rev-parse', 'HEAD')).trim();
    await page.getByRole('button', { name: 'Fetch and compare' }).click();
    await expect(page.getByText('One file differs from local stable.', { exact: false })).toBeVisible();
    await page.getByText('Changed files', { exact: true }).click();
    await page.getByLabel('Compare GitHub file').selectOption('index.html');
    await expect(page.locator('.comparison-editor .monaco-diff-editor')).toContainText('Updated upstream');
    await page.getByText('Recent GitHub commits', { exact: true }).click();
    await expect(page.getByText('Advance upstream', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Open fetched revision' }).click();
    await expect(page).toHaveURL(/#code\?project=/);
    const stateId = new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('state');
    const project = await (await page.request.get(endpoint, { headers })).json();
    expect(project.stable).toBe(before);
    expect(project.states).toContainEqual(expect.objectContaining({ id: stateId, head: after, base: after }));
    await page.getByRole('button', { name: 'Preview app', exact: true }).click();
    await expect(page.getByText(/React \+ Vite detected/)).toBeVisible();
    await expect(page.frameLocator('iframe').getByRole('heading', { name: 'Updated upstream' })).toBeVisible();
    const write = await page.request.put(endpoint + '/states/' + stateId + '/file', { headers, data: {
      path: 'index.html', revision: after, content: '<h1>Approved change</h1>',
    } });
    expect(write.ok(), await write.text()).toBe(true);
    const proposed = await page.request.post(endpoint + '/integrations', { headers, data: { states: [stateId] } });
    expect(proposed.ok(), await proposed.text()).toBe(true);
    const report = await proposed.json();
    const approved = await page.request.post(endpoint + '/integrations/' + report.id + '/approve', { headers,
      data: { candidate: report.candidate } });
    expect(approved.ok(), await approved.text()).toBe(true);
    await page.goto(browserOrigin + '/#integration?project=' + projectId + '&report=' + report.id);
    await page.getByRole('button', { name: 'Publish GitHub pull request' }).click();
    await page.getByRole('button', { name: 'Create pull request', exact: true }).click();
    await expect(page.getByText('Recorded status · open', { exact: false })).toBeVisible();
    expect(await readRef('trunk')).toBe(after);
    const reader=await (await page.request.post(endpoint+'/members',{headers,data:{name:'Check reader',role:'reader'}})).json();
    expect((await page.request.get(endpoint+'/github/integrations/'+report.id+'/publication-evidence?kind=checks',{headers:{authorization:'Bearer '+reader.token}})).status()).toBe(403);
    await page.getByRole('button',{name:'GitHub check runs',exact:true}).click();
    await expect(page.getByText('Browser suite · completed · failure')).toBeVisible();
    if(process.env.DUALSTATE_REVIEW_SCREENSHOTS){
      await mkdir(process.env.DUALSTATE_REVIEW_SCREENSHOTS,{recursive:true});
      await page.setViewportSize({width:1440,height:1000});
      await page.getByRole('region',{name:'Remote pull request evidence'}).scrollIntoViewIfNeeded();
      await page.screenshot({path:join(process.env.DUALSTATE_REVIEW_SCREENSHOTS,'publication-checks.png'),animations:'disabled'});
    }
    const observation=endpoint+'/github/integrations/'+report.id+'/publication-evidence';
    const previouslySeen=await (await page.request.get(observation+'?kind=checks',{headers})).json();
    providerCheck='neutral';
    expect((await page.request.post(observation,{headers,data:{kind:'checks',page:1,revision:report.candidate,
      confirm:true,fingerprint:previouslySeen.fingerprint}})).status()).toBe(409);
    providerCheck='failure';
    const shareButton=page.getByRole('button',{name:'Share counts in Passport'});
    const passport=endpoint+'/integrations/'+report.id+'/passport';
    const readerHeaders={authorization:'Bearer '+reader.token};
    page.once('dialog',dialog=>dialog.dismiss());await shareButton.click();
    expect((await (await page.request.get(passport,{headers:readerHeaders})).json()).publicationEvidence).toEqual([]);
    page.once('dialog',dialog=>dialog.accept());await shareButton.click();
    const sharedPanel=page.getByRole('region',{name:'Shared provider evidence'});
    await expect(sharedPanel.getByText('1 failure',{exact:true})).toBeVisible();
    const summary=(await (await page.request.get(passport,{headers:readerHeaders})).json()).publicationEvidence;
    expect(summary).toHaveLength(1);expect(summary[0].revision).toBe(report.candidate);
    expect(JSON.stringify(summary)).not.toContain('Browser suite');
    const deletePath=endpoint+'/integrations/'+report.id+'/shared-publication-evidence/'+summary[0].id;
    expect((await page.request.delete(deletePath,{headers:readerHeaders,data:{confirm:true}})).status()).toBe(403);
    page.once('dialog',dialog=>dialog.accept());await sharedPanel.getByRole('button',{name:'Remove shared summary'}).click();
    await expect(sharedPanel).toHaveCount(0);
    await page.getByRole('button',{name:'GitHub reviews',exact:true}).click();
    await expect(page.getByText('fixture-reviewer · commented')).toBeVisible();
    await expect(page.getByText(/1 review record.*unspecified commit/)).toBeVisible();
    publication!.state = 'closed';
    publication!.merged_at = '2026-01-01T00:00:00Z';
    await page.getByRole('button', { name: 'Refresh GitHub status' }).click();
    await expect(page.getByText('GitHub status · merged', { exact: false })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Open pull request #17 on GitHub' })).toHaveAttribute('href',
      'https://github.com/example/private-tool/pull/17');
    await page.goto(projectUrl);
    await expect(page.getByRole('button', { name: 'Fetch and compare' })).toBeEnabled();
    const event = JSON.stringify({ action: 'removed', installation: { id: 200 }, repositories_removed: [{ id: 700 }] });
    const signature = createHmac('sha256', webhook).update(event).digest('hex');
    const delivery = await page.request.post(browserOrigin + '/api/github/webhooks', { data: event, headers: {
      'content-type': 'application/json', 'x-github-event': 'installation_repositories',
      'x-github-delivery': randomUUID(), 'x-hub-signature-256': 'sha256=' + signature,
    } });
    expect(delivery.status()).toBe(204);
    await expect(page.getByRole('button', { name: 'Fetch and compare' })).toBeDisabled();
    await page.getByRole('button', { name: 'Revalidate repository access' }).click();
    await expect(page.getByRole('button', { name: 'Fetch and compare' })).toBeEnabled();
    await page.getByRole('button', { name: 'Disconnect', exact: true }).click();
    await page.getByRole('button', { name: 'Confirm disconnect' }).click();
    await expect(page.getByRole('heading', { name: 'GitHub synchronization' })).toHaveCount(0);
    const disconnected = await (await page.request.get(endpoint, { headers })).json();
    expect(disconnected.github).toBeUndefined();
    expect(disconnected.states).toHaveLength(1);
  } finally { await page.close(); await api.close(); await rm(root, { force: true, recursive: true }); }
});
