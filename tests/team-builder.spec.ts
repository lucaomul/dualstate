import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { createApi } from '../apps/api/src/server.ts';

test('organization owners share one project through a team and two browser sessions discuss its code', async ({
  browser,
  page,
}) => {
  const root = await mkdtemp(join(tmpdir(), 'team-ui-'));
  const admin = randomBytes(32).toString('hex');
  const api = await createApi({ root, token: admin, webRoot: resolve('apps/web/dist') });
  const guest = await browser.newContext();
  try {
    const origin = await api.listen({ host: '127.0.0.1', port: 0 });
    const headers = { authorization: 'Bearer ' + admin };
    const personal = await (
      await page.request.post(origin + '/api/projects', { headers, data: { name: 'Onboarding' } })
    ).json();
    const member = await (
      await page.request.post(origin + '/api/projects/' + personal.id + '/members', {
        headers,
        data: { name: 'Reviewer', role: 'reader' },
      })
    ).json();
    await page.addInitScript((key) => sessionStorage.setItem('dualstate-token', key), admin);
    await guest.addInitScript((key) => sessionStorage.setItem('dualstate-token', key), member.token);
    const second = await guest.newPage();
    await page.goto(origin + '/#team');
    await page.getByLabel('Organization name').fill('Studio');
    await page.getByRole('button', { name: 'Create organization', exact: true }).click();
    await page.getByText('Organization review policy', { exact: true }).click();
    page.once('dialog', dialog => dialog.accept());
    await page.getByRole('button', { name: 'Require organization peer review' }).click();
    await expect(page.getByText('A second active maintainer must review candidates for these projects.')).toBeVisible();
    await page.getByText('Organization Intent Contracts', { exact: true }).click();
    await page.getByLabel('Protected paths, one per line').fill('contract.ts');
    page.once('dialog', dialog => dialog.accept());
    await page.getByRole('button', { name: 'Save organization Intent Contracts' }).click();
    await page.getByRole('button', { name: 'Create invitation' }).click();
    const invite = page.getByLabel(/Share once/);
    await expect(invite).toBeVisible();
    await second.goto(origin + '/#team');
    await second.getByLabel('Invitation code').fill(await invite.inputValue());
    await second.getByRole('button', { name: 'Join organization' }).click();
    await expect(second.getByRole('heading', { name: 'Studio members' })).toBeVisible();
    await second.getByText('Organization review policy', { exact: true }).click();
    await expect(second.getByText('A second active maintainer must review candidates for these projects.')).toBeVisible();
    await expect(second.getByRole('button', { name: 'Turn off organization peer review' })).toHaveCount(0);
    await second.getByText('Organization Intent Contracts', { exact: true }).click();
    await expect(second.getByText('contract.ts', { exact: true })).toBeVisible();
    await expect(second.getByRole('button', { name: 'Save organization Intent Contracts' })).toHaveCount(0);
    await page.getByLabel('Team name').fill('Engineers');
    await page.getByRole('button', { name: 'Create team', exact: true }).click();
    await page.getByLabel('Reviewer', { exact: true }).click();
    await expect(page.getByLabel('Reviewer', { exact: true })).toBeChecked();
    await page.getByLabel('Project name', { exact: true }).fill('Release');
    await page.getByRole('button', { name: 'Create organization project' }).click();
    await page.getByLabel('Engineers access').selectOption('contributor');
    await expect(page.getByLabel('Engineers access')).toHaveValue('contributor');
    const project = (await (await page.request.get(origin + '/api/projects', { headers })).json()).find(
      (p: { name: string }) => p.name === 'Release',
    );
    const base = origin + '/api/projects/' + project.id;
    await page.request.post(base + '/states', { headers, data: { name: 'Feature', owner: 'Reviewer' } });
    await second.goto(origin + '/#builder?project=' + project.id);
    await second.getByLabel('Conversation title').fill('Change review');
    await second.getByRole('button', { name: 'Start conversation' }).click();
    await second.getByLabel('Message', { exact: true }).fill('The state is ready for review.');
    await second.getByRole('button', { name: 'Post message' }).click();
    await page.goto(origin + '/#builder?project=' + project.id);
    await expect(page.getByText('The state is ready for review.', { exact: true })).toBeVisible();
    await page.goto(origin + '/#team');
    await page.getByLabel('Engineers access').selectOption('');
    await expect(page.getByLabel('Engineers access')).toHaveValue('');
    await second.reload();
    await expect(second.getByText(/linked project is unavailable/)).toBeVisible();
    await expect(second.getByText('The state is ready for review.', { exact: true })).toHaveCount(0);
  } finally {
    await guest.close();
    await page.close();
    await api.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('a failed provider request can be retried after reload and its proposal explicitly committed', async ({ page }) => {
  const root = await mkdtemp(join(tmpdir(), 'builder-ui-')),
    token = randomBytes(24).toString('hex');
  let providerCalls = 0;
  const app = await createApi({
    root,
    token,
    webRoot: resolve('apps/web/dist'),
    builderKey: randomBytes(32).toString('base64'),
    providerTransport: async (url) => {
      if (String(url).endsWith('/models')) return Response.json({ data: [{ id: 'controlled-model' }] });
      if (++providerCalls === 1) return new Response(null, { status: 502 });
      return new Response('data: {"choices":[{"delta":{"content":"export const reviewed = 2;"}}]}\n\ndata: [DONE]\n\n');
    },
  });
  try {
    const origin = await app.listen({ host: '127.0.0.1', port: 0 }),
      headers = { authorization: 'Bearer ' + token };
    const request = async (path: string, data: object) => {
      const result = await page.request.post(origin + '/api' + path, { headers, data });
      expect(result.ok(), await result.text()).toBe(true);
      return result.json();
    };
    const project = await request('/projects', {
      name: 'Review flow',
      files: [{ path: 'contract.ts', content: 'export const reviewed = 1;' }],
    });
    const base = '/projects/' + project.id;
    const state = await request(base + '/states', { name: 'Proposal', owner: 'Engineer' });
    await page.addInitScript((key) => sessionStorage.setItem('dualstate-token', key), token);
    await page.goto(origin + '/#builder?project=' + project.id);
    await page.getByLabel('Conversation title').fill('Review the contract');
    await page.getByLabel('Audience').selectOption('assistant');
    await page.getByRole('button', { name: 'Start conversation' }).click();
    await page.getByLabel('Personal API key').fill(randomBytes(24).toString('hex'));
    await page.getByRole('button', { name: 'Connect provider' }).click();
    await page.getByLabel('Request', { exact: true }).fill('Update the contract.');
    await page.getByLabel('Source path (optional)').fill('contract.ts');
    await page.getByLabel('Propose replacement for the selected file').check();
    await page.getByRole('button', { name: 'Send to provider' }).click();
    await expect(page.getByRole('button', { name: 'Prepare retry' })).toBeVisible();
    await page.reload();
    await page.getByRole('button', { name: 'Prepare retry' }).click();
    expect(providerCalls).toBe(1);
    await expect(page.getByRole('textbox', { name: 'Request', exact: true })).toHaveValue('Update the contract.');
    await expect(page.getByLabel('Source path (optional)')).toHaveValue('contract.ts');
    await expect(page.getByLabel('Provider model')).toHaveValue('controlled-model');
    await expect(page.getByLabel('Propose replacement for the selected file')).toBeChecked();
    await expect(page.getByText('Retry using source revision', { exact: false })).toBeVisible();
    await page.getByRole('button', { name: 'Send to provider' }).click();
    await page.getByRole('button', { name: 'Reject proposal' }).click();
    await expect(page.getByRole('button', { name: 'Review draft in Code Studio' })).toHaveCount(0);
    await page.reload();
    await page.getByRole('button', { name: 'Restore proposal' }).click();
    await page.getByRole('button', { name: 'Review draft in Code Studio' }).click();
    await expect(page).toHaveURL(/[?&]view=split/);
    await expect(page.getByRole('button', { name: 'Draft diff' })).toHaveAttribute('aria-pressed', 'true');
    const file = async () =>
      (
        await page.request.get(origin + '/api' + base + '/states/' + state.id + '/file?path=contract.ts', { headers })
      ).json();
    expect((await file()).revision).toBe(state.head);
    await expect(page.getByRole('button', { name: 'Accept & save' })).toBeDisabled();
    await page.getByRole('button', { name: 'Analyze draft' }).click();
    await page.getByRole('button', { name: 'Accept & save' }).click();
    await expect.poll(async () => (await file()).content).toBe('export const reviewed = 2;');
    await page.goto(origin + '/#builder?project=' + project.id);
    await page.getByRole('button', { name: 'Review draft in Code Studio' }).click();
    await expect(page.getByText('The state advanced. Request a fresh proposal.')).toBeVisible();
    const stable = await page.request.get(origin + '/api' + base, { headers });
    expect((await stable.json()).stable).toBe(project.stable);
  } finally {
    await page.close();
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('reviews a multi-file proposal, applies it once, and opens an exact-revision preview', async ({ page }) => {
  const root = await mkdtemp(join(tmpdir(), 'builder-batch-')),
    token = randomBytes(24).toString('hex');
  const app = await createApi({
    root, token, webRoot: resolve('apps/web/dist'), builderKey: randomBytes(32).toString('base64'),
    providerTransport: async url => {
      expect(new URL(String(url)).origin).toBe('https://api.x.ai');
      if (String(url).endsWith('/models')) return Response.json({ data: [{ id: 'controlled-model' }] });
      const proposal = { changes: [
        { kind: 'update', path: 'index.html', content: '<!doctype html><h1>Updated together</h1>' },
        { kind: 'add', path: 'notes.txt', content: 'Reviewed application\n' },
      ] };
      return new Response('data: ' + JSON.stringify({ choices: [{ delta: { content: JSON.stringify(proposal) } }] }) + '\n\ndata: [DONE]\n\n');
    },
  });
  try {
    const origin = await app.listen({ host: '127.0.0.1', port: 0 });
    const headers = { authorization: 'Bearer ' + token };
    async function post(path: string, data: object) {
      const response = await page.request.post(origin + '/api' + path, { headers, data });
      expect(response.ok(), await response.text()).toBe(true);
      return response.json();
    }
    const project = await post('/projects', { name: 'Batch review', files: [{ path: 'index.html', content: '<h1>Before review</h1>' }] });
    const base = '/projects/' + project.id;
    const state = await post(base + '/states', { name: 'Batch', owner: 'Engineer' });
    const room = await post(base + '/spaces', { state: state.id, revision: state.head, title: 'Review two changes', kind: 'assistant' });
    await page.addInitScript(key => sessionStorage.setItem('dualstate-token', key), token);
    await page.goto(origin + '/#builder?project=' + project.id + '&room=' + room.id);
    await page.getByLabel('Provider', { exact: true }).selectOption('xai');
    await page.getByLabel('Personal API key').fill(randomBytes(24).toString('hex'));
    await page.getByRole('button', { name: 'Connect provider' }).click();
    await page.getByLabel('Request', { exact: true }).fill('Update and document the application.');
    await page.getByLabel('Multi-file proposal paths').fill('index.html\nnotes.txt');
    await page.getByRole('button', { name: 'Send to provider' }).click();
    await page.getByRole('button', { name: 'Review multi-file proposal' }).click();
    await page.getByRole('button', { name: 'update index.html' }).click();
    await expect(page.getByRole('button', { name: 'update index.html' })).toHaveAttribute('aria-pressed', 'true');
    const apply = page.getByRole('button', { name: 'Apply all changes' });
    await expect(apply).toBeDisabled();
    const file = base + '/states/' + state.id + '/file?path=index.html';
    const getFile = async () => (await page.request.get(origin + '/api' + file, { headers })).json();
    expect((await getFile()).revision).toBe(state.head);
    await page.getByLabel('I reviewed the changes').check();
    await apply.click();
    await expect(page.getByText('Applied in commit')).toBeVisible();
    const changed = await getFile();
    expect(changed.revision).not.toBe(state.head);
    expect(changed.content).toContain('Updated together');
    await page.reload();
    await page.getByRole('button', { name: 'Review multi-file proposal' }).click();
    await expect(page.getByText('Applied in commit')).toContainText(changed.revision);
    await page.getByRole('button', { name: 'Open updated Code Studio and preview' }).click();
    await expect(page).toHaveURL(/[?&]view=split/);
    await expect(page.frameLocator('iframe[title$=" application output"]').getByText('Updated together')).toBeVisible();
  } finally {
    await page.close();
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('a developer explicitly grants native read skills, selects model controls and reviews private execution history',async({page})=>{
  const root=await mkdtemp(join(tmpdir(),'native-builder-ui-')),token=randomBytes(24).toString('hex');
  let calls=0;
  const app=await createApi({root,token,webRoot:resolve('apps/web/dist'),builderKey:randomBytes(32).toString('base64'),providerTransport:async(url,init)=>{
    if(String(url).endsWith('/models'))return Response.json({data:[{id:'controlled-model'}]});
    const body=JSON.parse(String(init?.body));expect(body.max_completion_tokens).toBe(512);expect(body.temperature).toBe(0);calls++;
    if(body.messages.at(-1).role==='tool')return new Response('data: {"choices":[{"delta":{"content":"Approved source reviewed"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
    expect(body.tools.map((t:{function:{name:string}})=>t.function.name)).toEqual(['read_source','list_selected_paths']);
    return new Response('data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"read_one","function":{"name":"read_source","arguments":"{\\"path\\":\\"contract.ts\\"}"}}]},"finish_reason":"tool_calls"}]}\n\ndata: [DONE]\n\n');
  }});
  try {
    const origin=await app.listen({host:'127.0.0.1',port:0}),headers={authorization:'Bearer '+token};
    const project=await(await page.request.post(origin+'/api/projects',{headers,data:{name:'Native review',files:[{path:'contract.ts',content:'export const ready = true;'}]}})).json();
    const base='/api/projects/'+project.id;
    await page.request.post(origin+base+'/states',{headers,data:{name:'Review',owner:'Engineer'}});
    await page.addInitScript(key=>sessionStorage.setItem('dualstate-token',key),token);
    await page.goto(origin+'/#builder?project='+project.id);
    await page.getByLabel('Conversation title').fill('Read with permission');await page.getByLabel('Audience').selectOption('assistant');await page.getByRole('button',{name:'Start conversation'}).click();
    await page.getByLabel('Personal API key').fill(randomBytes(24).toString('hex'));await page.getByRole('button',{name:'Connect provider'}).click();
    await page.getByText('Model controls and read-only skills',{exact:true}).click();
    await page.getByLabel('Maximum output tokens (optional)').fill('512');await page.getByLabel('Temperature (optional)').fill('0');
    await page.getByLabel('Choose a source path').selectOption('contract.ts');
    await page.getByLabel('Allow the selected read actions on these paths for this request').check();
    await page.getByLabel('Request',{exact:true}).fill('Review the approved source.');await page.getByRole('button',{name:'Send to provider'}).click();
    await expect(page.getByText('Approved source reviewed',{exact:true})).toBeVisible();expect(calls).toBe(2);
    await page.getByText('Read-only tool execution history',{exact:true}).click();
    await expect(page.getByText('read_source',{exact:true})).toBeVisible();await page.getByText('Granted read and result',{exact:true}).click();
    await expect(page.getByText(/export const ready = true/)).toBeVisible();await expect(page.getByText('Result digest',{exact:false})).toBeVisible();
    await page.reload();await page.getByText('Read-only tool execution history',{exact:true}).click();await expect(page.getByText('read_source',{exact:true})).toBeVisible();
  }finally{await page.close();await app.close();await rm(root,{recursive:true,force:true});}
});
