import { createHmac, generateKeyPairSync, randomUUID, verify } from 'node:crypto';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { GitHubApp } from './github.ts';
import { git } from './git.ts';
import { createApi } from './server.ts';
import { Workspace } from './workspace.ts';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const pem = String(privateKey.export({ type: 'pkcs8', format: 'pem' }));
const providerCredential = 'installation-token-test-fixture';
const repo = { id: 700, full_name: 'example/private-tool', private: true, default_branch: 'trunk' };
const admin = 'github-fixture-admin-token-012345';
const headers = { authorization: 'Bearer ' + admin };

it('signs the App assertion and requests server-only read tokens scoped to the selected repository', async () => {
  const request = vi.fn<typeof fetch>(async (input, config) => {
    const url = new URL(String(input));
    expect(url.origin).toBe('https://api.github.com');
    expect(config?.redirect).toBe('error');
    const auth = new Headers(config?.headers).get('authorization')!.slice(7);
    if (url.pathname === '/app/installations/200/access_tokens') {
      const [header, payload, signature] = auth.split('.');
      expect(verify('RSA-SHA256', Buffer.from(header + '.' + payload), publicKey, Buffer.from(signature, 'base64url'))).toBe(true);
      expect(JSON.parse(Buffer.from(payload, 'base64url').toString())).toMatchObject({ iss: '100' });
      return Response.json({ token: providerCredential });
    }
    expect(auth).toBe(providerCredential);
    if (url.pathname === '/installation/repositories') return Response.json({ repositories: [repo] });
    if (url.pathname === '/repositories/700') return Response.json(repo);
    if (url.pathname === '/repos/example/private-tool/branches') return Response.json([{ name: 'trunk', commit: { sha: 'a'.repeat(40) } }]);
    throw new Error('Unexpected provider request');
  });
  const app = new GitHubApp('100', 200, pem, request);
  expect(await app.repositories(2)).toEqual({ items: [{ id: 700, name: repo.full_name, private: true, defaultBranch: 'trunk' }], more: false });
  expect(request.mock.calls[0][1]?.body).toBe(JSON.stringify({ permissions: { contents: 'read' } }));
  expect(String(request.mock.calls[1][0])).toContain('page=2');
  expect(await app.branches(700, 1)).toMatchObject({ items: [{ name: 'trunk', revision: 'a'.repeat(40) }] });
  expect(request.mock.calls[2][1]?.body).toBe(JSON.stringify({ permissions: { contents: 'read' }, repository_ids: [700] }));
});

it('restricts repository discovery to administrators and reports revoked private access without forwarding secrets', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dualstate-github-api-'));
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ token: providerCredential }))
    .mockResolvedValueOnce(Response.json({ message: providerCredential }, { status: 404 }));
  const app = new GitHubApp('100', 200, pem, request);
  const api = await createApi({ root, token: admin, github: app });
  try {
    expect((await api.inject('/api/github/repositories')).statusCode).toBe(401);
    expect((await api.inject({ url: '/api/github/status', headers })).json()).toEqual({ configured: true, publish: false });
    const project = (await api.inject({ method: 'POST', url: '/api/projects', headers, payload: { name: 'Access boundary' } })).json();
    const invite = (await api.inject({ method: 'POST', url: '/api/projects/' + project.id + '/invitations', headers,
      payload: { role: 'maintainer', name: 'Another developer' } })).json();
    const member = (await api.inject({ method: 'POST', url: '/api/access/invitations/accept', payload: { code: invite.code } })).json();
    expect(member.token).toBeTruthy();
    const memberHeaders = { authorization: 'Bearer ' + member.token };
    expect((await api.inject({ url: '/api/github/repositories', headers: memberHeaders })).statusCode).toBe(403);
    expect((await api.inject({ method: 'POST', url: '/api/projects/' + project.id + '/github/fetch', headers: memberHeaders })).statusCode).toBe(403);
    expect(request).not.toHaveBeenCalled();
    const response = await api.inject({ method: 'POST', url: '/api/import/github', headers, payload: { name: 'Private', repository: 700, branch: 'trunk' } });
    expect(response.statusCode).toBe(403);
    expect(response.json().message).toContain('GitHub access was denied');
    expect(response.body).not.toContain(providerCredential);
    expect((await api.inject({ url: '/api/projects', headers })).json()).toHaveLength(1);
  } finally { await api.close(); await rm(root, { force: true, recursive: true }); }
});

it('fetches real commits into a protected tracking ref, rejects stale selection, and quarantines invalid updates', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dualstate-github-git-'));
  const upstream = join(root, 'upstream');
  await mkdir(upstream);
  const link = { installation: 200, repository: 700, credential: providerCredential };
  const url = 'https://github.com/example/private-tool.git';
  const workspace = new Workspace(root, undefined, async (cwd, source, branch, credential, depth = 1) => {
    expect(source).toBe(url);
    expect(credential).toBe(providerCredential);
    await git(cwd, '-c', 'protocol.file.allow=always', 'fetch', '--depth=' + depth, upstream, 'refs/heads/' + branch + ':refs/heads/main');
  });
  try {
    await git(upstream, 'init', '--initial-branch=trunk');
    async function commit(content: string) {
      await writeFile(join(upstream, 'index.ts'), content);
      await git(upstream, 'add', '.');
      await git(upstream, 'commit', '-m', 'Upstream change');
      return (await git(upstream, 'rev-parse', 'HEAD')).trim();
    }
    const original = await commit('export const version = 1;');
    const project = await workspace.importGit('Private project', url, 'trunk', link);
    expect(project.github).toBe(true);
    expect(JSON.stringify(project)).not.toContain(providerCredential);
    const local = await workspace.createState(project.id, 'Local work', 'Editor');
    const latest = await commit('export const version = 2;');
    const tracking=(await git(join(root,project.id,'git'),'for-each-ref','--format=%(objectname)','refs/dualstate/github')).trim();
    let boundaries=0;
    await expect(workspace.fetchGitHub(project.id,url,link,()=>{
      if(++boundaries===2)throw Error('Installation access changed');
    })).rejects.toThrow('Installation access changed');
    expect((await git(join(root,project.id,'git'),'for-each-ref','--format=%(objectname)','refs/dualstate/github')).trim()).toBe(tracking);
    expect(await workspace.fetchGitHub(project.id, url, link)).toMatchObject({
      stable: original, previous: original, revision: latest, commonBase: original, commits: [expect.objectContaining({ revision: latest }), expect.objectContaining({ revision: original })], changes: [{ path: 'index.ts', status: 'M' }],
    });
    expect(await workspace.compareGitHubFile(project.id, link, original, latest, 'index.ts')).toEqual({
      left: 'export const version = 1;', right: 'export const version = 2;',
    });
    await expect(workspace.compareGitHubFile(project.id, link, original, original, 'index.ts')).rejects.toThrow('comparison moved');
    await expect(workspace.branchGitHub(project.id, link, original, 'Stale selection', 'Editor')).rejects.toThrow('Fetched revision changed');
    await symlink('index.ts', join(upstream, 'invalid-link'));
    await git(upstream, 'add', '.');
    await git(upstream, 'commit', '-m', 'Invalid tree');
    await expect(workspace.fetchGitHub(project.id, url, link)).rejects.toThrow('regular files');
    const opened = await workspace.branchGitHub(project.id, link, latest, 'Upstream review', 'Editor');
    expect(opened).toMatchObject({ base: latest, head: latest });
    expect((await workspace.file(project.id, opened.id, 'index.ts')).content).toBe('export const version = 2;');
    expect(await workspace.compare(project.id, local.id, opened.id)).toMatchObject({ base: original });
    await workspace.disconnectGitHub(project.id);
    expect(await workspace.project(project.id)).toMatchObject({ stable: original, github: undefined });
    expect((await workspace.file(project.id, opened.id, 'index.ts')).revision).toBe(latest);
    await expect(workspace.fetchGitHub(project.id, url, link)).rejects.toThrow('no longer connected');
  } finally { workspace.close(); await rm(root, { force: true, recursive: true }); }
});

it('publishes an approved immutable candidate by creating a new review ref and PR, with safe retries', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dualstate-github-publish-'));
  const upstream = join(root, 'upstream');
  await mkdir(upstream);
  const link = { installation: 200, repository: 700, credential: providerCredential };
  let target: string;
  let pushed: string | undefined;
  let reportBranch: string | undefined;
  let rejectPush = true;
  let rejectPr = true;
  let trackedHead: string | undefined;
  let trackedRepo = 700;
  let revoked = false;
  let revokeBeforePush: (() => void) | undefined;
  const { reviewPushArguments } = await import('./git.ts');
  const workspace = new Workspace(root, undefined, async (cwd, _url, branch) => {
    await git(cwd, '-c', 'protocol.file.allow=always', 'fetch', '--depth=1', upstream, 'refs/heads/' + branch + ':refs/heads/main');
  }, async (cwd, _url, revision, branch, credential) => {
    expect(credential).toBe(providerCredential);
    if (rejectPush) throw new Error('Rejected fixture push');
    const before = (await git(upstream, 'rev-parse', 'trunk')).trim();
    await git(cwd, '-c', 'protocol.file.allow=always', ...reviewPushArguments(upstream, revision, branch));
    expect((await git(upstream, 'rev-parse', 'trunk')).trim()).toBe(before);
    pushed = (await git(upstream, 'rev-parse', branch)).trim();
  });
  let responseBase = 'trunk';
  let publishedBody = '';
  const request = vi.fn<typeof fetch>(async (input, config) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/access_tokens')) return Response.json({ token: providerCredential });
    if (url.pathname === '/repositories/700') return Response.json(repo);
    if (url.pathname.endsWith('/git/ref/heads/trunk')) return Response.json({ object: { sha: target } });
    if (url.pathname.endsWith('/git/ref/heads/' + reportBranch)) {
      revokeBeforePush?.();
      return pushed ? Response.json({ object: { sha: pushed } }) : new Response(null, { status: 404 });
    }
    if (url.pathname === '/repos/example/private-tool/pulls/17') {
      if (revoked) return new Response(null, { status: 404 });
      return Response.json({ number: 17, state: 'closed', merged_at: '2026-01-01T00:00:00Z',
        head: { sha: trackedHead ?? pushed, ref: reportBranch, repo: { id: trackedRepo } },
        base: { ref: 'trunk', repo: { id: 700 } } });
    }
    if (url.pathname === '/repos/example/private-tool/pulls') {
      if (config?.method === 'GET') return Response.json([]);
      if (rejectPr) return new Response(null, { status: 502 });
      expect(JSON.parse(String(config?.body))).toMatchObject({ head: reportBranch, base: 'trunk' });
      publishedBody = JSON.parse(String(config?.body)).body;
      return Response.json({ number: 17, state: 'open', head: { sha: pushed, ref: reportBranch, repo: { id: 700 } },
        base: { ref: responseBase, repo: { id: 700 } } });
    }
    throw new Error('Unexpected request');
  });
  const app = new GitHubApp('100', 200, pem, request);
  try {
    await git(upstream, 'init', '--initial-branch=trunk');
    await writeFile(join(upstream, 'index.ts'), 'export const value = 1;');
    await git(upstream, 'add', '.');
    await git(upstream, 'commit', '-m', 'Initial source');
    const original = target = (await git(upstream, 'rev-parse', 'HEAD')).trim();
    const project = await workspace.importGit('Publish fixture', 'https://github.com/example/private-tool.git', 'trunk', link);
    const state = await workspace.createState(project.id, 'Feature', 'Editor');
    await workspace.save(project.id, state.id, 'index.ts', 'export const value = 2;', state.head);
    const report = await workspace.preview(project.id, [state.id]);
    const candidate = report.candidate!;
    reportBranch = 'dualstate/review-' + report.id;
    expect(candidate).toMatch(/^[a-f0-9]{40}$/);
    await expect(workspace.publishGitHub(project.id, report.id, candidate, app)).rejects.toThrow('approve');
    expect(request).not.toHaveBeenCalled();
    await workspace.approve(project.id, report.id, candidate, { id: 'editor', name: 'Editor' });
    let active = true;
    revokeBeforePush = () => { active = false; };
    await expect(workspace.publishGitHub(project.id, report.id, candidate, app, () => {
      if (!active) throw new Error('Membership revoked during remote lookup');
    })).rejects.toThrow('Membership revoked during remote lookup');
    expect(pushed).toBeUndefined();
    revokeBeforePush = undefined;
    target = 'f'.repeat(40);
    await expect(workspace.publishGitHub(project.id, report.id, candidate, app)).rejects.toThrow('remote branch has advanced or diverged');
    target = original;
    await expect(workspace.publishGitHub(project.id, report.id, candidate, app)).rejects.toThrow('Rejected fixture push');
    expect(request.mock.calls.some(([, config]) => typeof config?.body === 'string' && config.body.includes('pull_requests'))).toBe(false);
    rejectPush = false;
    await expect(workspace.publishGitHub(project.id, report.id, candidate, app)).rejects.toThrow('review branch is on GitHub');
    expect(pushed).toBe(candidate);
    await expect(git(join(root, project.id, 'git'), '-c', 'protocol.file.allow=always',
      ...reviewPushArguments(upstream, original, reportBranch))).rejects.toThrow('stale info');
    expect((await git(upstream, 'rev-parse', reportBranch)).trim()).toBe(candidate);
    rejectPr = false;
    responseBase = 'other-base';
    await expect(workspace.publishGitHub(project.id, report.id, candidate, app)).rejects.toThrow('different pull request revision or repository');
    expect((await workspace.passport(project.id, report.id)).publication).toBeNull();
    responseBase = 'trunk';
    const result = await workspace.publishGitHub(project.id, report.id, candidate, app);
    expect(result).toMatchObject({ number: 17, state: 'open', revision: candidate, url: 'https://github.com/example/private-tool/pull/17' });
    expect(publishedBody).toContain(candidate);
    expect(publishedBody).toContain(original);
    expect(publishedBody).toContain(report.states[0].head);
    expect(publishedBody).toContain('No isolated check result for this revision was recorded at approval.');
    expect(publishedBody).not.toContain(providerCredential);
    const calls = request.mock.calls.length;
    expect(await workspace.publishGitHub(project.id, report.id, candidate, app)).toEqual(result);
    expect(request).toHaveBeenCalledTimes(calls);
    expect(await workspace.githubPublicationStatus(project.id, report.id, app)).toMatchObject({
      state: 'merged', revision: candidate, observedAt: expect.any(String),
    });
    expect((await workspace.passport(project.id, report.id)).publication).toEqual(result);
    trackedHead = 'f'.repeat(40);
    await expect(workspace.githubPublicationStatus(project.id, report.id, app)).rejects.toThrow('no longer matches');
    trackedHead = candidate;
    trackedRepo = 701;
    await expect(workspace.githubPublicationStatus(project.id, report.id, app)).rejects.toThrow('no longer matches');
    revoked = true;
    await expect(workspace.githubPublicationStatus(project.id, report.id, app)).rejects.toThrow('access was denied');

    const permissions = request.mock.calls.flatMap(([, config]) =>
      typeof config?.body === 'string' && config.body.includes('permissions') ? [JSON.parse(config.body).permissions] : []);
    expect(permissions).toContainEqual({ contents: 'write' });
    expect(permissions).toContainEqual({ contents: 'read', pull_requests: 'write' });
    expect(permissions).toContainEqual({ contents: 'read', pull_requests: 'read' });
  } finally { workspace.close(); await rm(root, { force: true, recursive: true }); }
}, 30_000);

it('verifies raw webhook signatures, scopes push notifications, and deduplicates replayed deliveries', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dualstate-github-webhook-'));
  const upstream = join(root, 'upstream');
  await mkdir(upstream);
  const local = new Workspace(root, undefined, async (cwd, _url, branch) => {
    await git(cwd, '-c', 'protocol.file.allow=always', 'fetch', '--depth=1', upstream, 'refs/heads/' + branch + ':refs/heads/main');
  });
  const url = 'https://github.com/example/private-tool.git';
  let linked: Awaited<ReturnType<Workspace['importGit']>>;
  let unlinked: Awaited<ReturnType<Workspace['create']>>;
  let sibling: Awaited<ReturnType<Workspace['importGit']>>;
  try {
    await git(upstream, 'init', '--initial-branch=trunk');
    await git(upstream, 'commit', '--allow-empty', '-m', 'Initial source');
    linked = await local.importGit('Linked fixture', url, 'trunk', { installation: 200, repository: 700, credential: providerCredential });
    sibling = await local.importGit('Sibling', url, 'trunk', { installation: 200, repository: 701, credential: providerCredential });
    unlinked = await local.create('Unlinked fixture', []);
  } finally { local.close(); }
  const webhookSecret = 'test-fixture-webhook-secret-dualstate';
  let allowed = false, remoteCalls = 0, onRepositoryRead: (() => Promise<unknown>) | undefined;
  const app = new GitHubApp('100', 200, pem, async input => {
    remoteCalls++;
    const path = new URL(String(input)).pathname;
    if (!allowed) return Response.json({}, { status: 403 });
    if (path.endsWith('/access_tokens')) return Response.json({ token: providerCredential });
    await onRepositoryRead?.();
    return Response.json(repo);
  });
  const api = await createApi({ root, token: admin, github: app, githubWebhookSecret: webhookSecret });
  try {
    const original = { ref: 'refs/heads/trunk', after: 'a'.repeat(40), deleted: false, repository: { id: 700 }, installation: { id: 200 } };
    const catalog=async(credential=admin)=>(await api.inject({url:'/api/projects/'+linked.id+'/integration-capabilities?role=maintainer&connections=github',headers:{authorization:'Bearer '+credential}})).json();
    const initialCatalog=await catalog();
    expect(initialCatalog.adapters[0].operations.find((o:{id:string})=>o.id==='fetch').available).toBe(true);
    expect(initialCatalog.adapters[0].operations.find((o:{id:string})=>o.id==='publish_candidate').available).toBe(false);
    const member=(await api.inject({method:'POST',url:'/api/projects/'+linked.id+'/members',headers,payload:{name:'Reader',role:'reader'}})).json();
    expect((await catalog(member.token)).adapters[0].operations.every((o:{available:boolean})=>!o.available)).toBe(true);

    function deliver(payload: object, delivery = randomUUID(), signedBody?: string, kind = 'push') {
      const body = JSON.stringify(payload, null, 2);
      const signature = createHmac('sha256', webhookSecret).update(signedBody ?? body).digest('hex');
      return api.inject({ method: 'POST', url: '/api/github/webhooks', payload: body, headers: {
        'content-type': 'application/json', 'x-github-delivery': delivery, 'x-github-event': kind, 'x-hub-signature-256': 'sha256=' + signature,
      } });
    }
    const project = async (id: string) => (await api.inject({ url: '/api/projects/' + id, headers })).json();
    expect((await deliver(original, randomUUID(), JSON.stringify(original))).statusCode).toBe(401);
    expect((await deliver({ ...original, ref: 'refs/heads/another' })).statusCode).toBe(204);
    expect((await deliver({ ...original, installation: { id: 201 } })).statusCode).toBe(204);
    expect((await deliver({ ...original, repository: { id: 701 } })).statusCode).toBe(204);
    expect((await project(linked.id)).githubUpdate).toBeUndefined();
    const delivery = randomUUID();
    expect((await deliver(original, delivery)).statusCode).toBe(204);
    expect((await project(linked.id)).githubUpdate.revision).toBe(original.after);
    expect((await deliver({ ...original, after: 'b'.repeat(40) }, delivery)).statusCode).toBe(204);
    expect((await project(linked.id)).githubUpdate.revision).toBe(original.after);
    expect((await project(linked.id)).stable).toBe(linked.stable);
    expect((await project(unlinked.id)).githubUpdate).toBeUndefined();
    expect((await deliver({...original,deleted:true,after:'0'.repeat(40)})).statusCode).toBe(204);
    expect((await project(linked.id)).githubUpdate.deleted).toBe(true);
    expect((await project(linked.id)).stable).toBe(linked.stable);
    expect((await deliver(original)).statusCode).toBe(204);
    expect((await project(linked.id)).githubUpdate.deleted).toBeUndefined();

    const changed = { action: 'removed', installation: { id: 200 }, repositories_removed: [{ id: 700 }] };
    const revokedDelivery = randomUUID(), endpoint = '/api/projects/' + linked.id + '/github';
    const capabilities = async (id: string) => (await api.inject({ url: '/api/projects/' + id + '/github/capabilities', headers })).json();
    expect((await deliver(changed, randomUUID(), JSON.stringify(changed), 'installation_repositories')).statusCode).toBe(401);
    expect((await capabilities(linked.id)).accessBlocked).toBeUndefined();
    expect((await deliver(changed, revokedDelivery, undefined, 'installation_repositories')).statusCode).toBe(204);
    expect((await catalog()).adapters[0].operations.every((o:{available:boolean})=>!o.available)).toBe(true);
    expect((await capabilities(linked.id)).accessBlocked).toBe(true);
    expect((await capabilities(sibling.id)).accessBlocked).toBeUndefined();
    expect((await project(linked.id)).githubUpdate).toBeUndefined();
    expect((await deliver(original)).statusCode).toBe(204);
    expect((await project(linked.id)).githubUpdate).toBeUndefined();
    expect((await api.inject({ method: 'POST', url: endpoint + '/fetch', headers })).statusCode).toBe(409);
    expect(remoteCalls).toBe(0);
    expect((await api.inject({ method: 'POST', url: endpoint + '/revalidate-access', headers })).statusCode).toBe(403);
    expect((await capabilities(linked.id)).accessBlocked).toBe(true);
    allowed = true;
    expect((await api.inject({ method: 'POST', url: endpoint + '/revalidate-access', headers })).statusCode).toBe(200);
    expect((await deliver(changed, revokedDelivery, undefined, 'installation_repositories')).statusCode).toBe(204);
    expect((await capabilities(linked.id)).accessBlocked).toBeUndefined();
    onRepositoryRead = () => deliver(changed, randomUUID(), undefined, 'installation_repositories');
    expect((await api.inject({ method: 'POST', url: endpoint + '/revalidate-access', headers })).statusCode).toBe(409);
    expect((await capabilities(linked.id)).accessBlocked).toBe(true);
    onRepositoryRead = undefined;
    expect((await deliver({ action: 'suspend', installation: { id: 200, app_id: 100, account: { id: 4 } } },
      randomUUID(), undefined, 'installation')).statusCode).toBe(204);
    expect((await capabilities(sibling.id)).accessBlocked).toBe(true);
    expect((await project(linked.id)).stable).toBe(linked.stable);
    expect((await api.inject({ method: 'DELETE', url: '/api/projects/' + linked.id + '/github', headers })).statusCode).toBe(200);
    expect((await project(linked.id)).githubUpdate).toBeUndefined();
  } finally { await api.close(); await rm(root, { force: true, recursive: true }); }
});

it('routes two organizations to distinct installations and restricts repository discovery to each owner', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dualstate-installation-'));
  const bindings = new Map<string, GitHubApp>();
  const api = await createApi({root, token:admin, installations:bindings});
  const provider = (installation:number, repository:number) => new GitHubApp('100',installation,pem,async url => {
    const path = new URL(String(url)).pathname;
    if(path === '/app/installations/'+installation+'/access_tokens') return Response.json({token:providerCredential});
    if(path === '/installation/repositories') return Response.json({repositories:[{...repo,id:repository}]});
    throw new Error('Unexpected installation request');
  });
  async function call(token:string,method:'POST'|'GET',url:string,payload?:object,status=200) {
    const res=await api.inject({method,url:'/api'+url,payload,headers:{authorization:'Bearer '+token}});
    expect(res.statusCode,res.body).toBe(status);
    return res.json();
  }
  try {
    const start=await call(admin,'POST','/projects',{name:'Start'});
    const member=await call(admin,'POST','/projects/'+start.id+'/members',{name:'Other owner',role:'reader'});
    const a=await call(admin,'POST','/organizations',{name:'One'}), b=await call(member.token,'POST','/organizations',{name:'Two'});
    bindings.set(a.id,provider(201,701));bindings.set(b.id,provider(202,702));
    const repos=(id:string)=>'/organizations/'+id+'/github/repositories';
    expect((await call(admin,'GET',repos(a.id))).items[0].id).toBe(701);
    expect((await call(member.token,'GET',repos(b.id))).items[0].id).toBe(702);
    await call(member.token,'GET',repos(a.id),undefined,403);
    await call(admin,'GET',repos(b.id),undefined,403);
  } finally {await api.close();await rm(root,{recursive:true,force:true});}
});

it('requires the signing secret belonging to the claimed organization installation',async()=>{
  const root=await mkdtemp(join(tmpdir(),'dualstate-tenant-webhooks-'));
  const keys=['organization-a-fixture-secret','organization-b-fixture-secret'];
  const installations=new Map(keys.map((key,i)=>[randomUUID(),new GitHubApp('100',300+i,pem,fetch,key)]));
  const api=await createApi({root,token:admin,installations});
  try {
    const payload=JSON.stringify({ref:'refs/heads/main',after:'b'.repeat(40),deleted:false,repository:{id:110},installation:{id:301}});
    for(const [index,key] of keys.entries()){
      const response=await api.inject({method:'POST',url:'/api/github/webhooks',payload,headers:{'content-type':'application/json',
        'x-github-event':'push','x-github-delivery':randomUUID(),'x-hub-signature-256':'sha256='+createHmac('sha256',key).update(payload).digest('hex')}});
      expect(response.statusCode).toBe(index===1?204:401);
    }
  } finally {await api.close();await rm(root,{recursive:true,force:true});}
});
