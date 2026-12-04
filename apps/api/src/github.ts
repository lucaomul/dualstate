import {readPublicationEvidence} from './publication-evidence.ts';
import type {PublicationEvidenceKind} from '../../../packages/shared/src/publication-evidence.ts';
import { createPrivateKey, sign } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import type { GitHubPublication, GitHubPublicationStatus } from '../../../packages/shared/src/index.ts';
import { InputError } from './git.ts';
import { remoteSource } from './remote.ts';

const positiveId = z.number().int().positive().safe();
const repoName = z.string().regex(/^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_.-]{1,100}$/i);
const repository = z.object({
  id: positiveId, full_name: repoName, private: z.boolean(), default_branch: z.string().max(120),
});
const branch = z.object({ name: z.string().max(120), commit: z.object({ sha: z.string().regex(/^[a-f0-9]{40}$/) }) });
const pageSize = 30;
const objectRevision = z.object({ object: z.object({ sha: z.string().regex(/^[a-f0-9]{40}$/) }) });
const pullRequest = z.object({
  number: positiveId, state: z.enum(['open', 'closed']), merged_at: z.string().nullable().optional(),
  head: z.object({ sha: z.string().regex(/^[a-f0-9]{40}$/) }),
});

const pullRequestRef = z.object({ ref: z.string().max(120), repo: z.object({ id: positiveId }).nullable() });
const pullRequestStatus = pullRequest.extend({
  head: pullRequest.shape.head.extend(pullRequestRef.shape), base: pullRequestRef,
});

export class GitHubApp {
  private key;
  private appId: string;
  readonly installationId: number;
  readonly webhookSecret?:string;
  private request: typeof fetch;

  constructor(appId: string, installationId: number, pem: string, request = globalThis.fetch, webhookSecret?:string) {
    if (!/^[1-9]\d{0,15}$/.test(appId)) throw new Error('Invalid GitHub App ID');
    this.installationId = positiveId.parse(installationId);
    this.appId = appId;
    this.webhookSecret=webhookSecret;
    this.request = request;
    try { this.key = createPrivateKey(pem); }
    catch { throw new Error('Invalid GitHub App private key'); }
    if (this.key.asymmetricKeyType !== 'rsa') throw new Error('GitHub App requires an RSA private key');
  }

  private assertion() {
    const now = Math.floor(Date.now() / 1000);
    const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const payload = encode({ alg: 'RS256', typ: 'JWT' }) + '.' + encode({ iat: now - 60, exp: now + 480, iss: this.appId });
    return payload + '.' + sign('RSA-SHA256', Buffer.from(payload), this.key).toString('base64url');
  }

  private async json<T>(path: string, token: string, schema: z.ZodType<T>, body?: object, optional = false): Promise<T> {
    let response: Response;
    try {
      response = await this.request('https://api.github.com' + path, {
        method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(10_000),
        headers: { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + token,
          'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'DualState', 'Content-Type': 'application/json' },
        body: body && JSON.stringify(body),
      });
    } catch { throw new InputError('GitHub could not be reached. Try again shortly.', 502); }
    if (response.status === 429 || (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0')) {
      throw new InputError('GitHub rate limit reached. Try again later.', 429);
    }
    if (response.status === 404 && optional) return schema.parse(null);
    if ([401, 403, 404, 422].includes(response.status)) {
      throw new InputError('GitHub access was denied. Check the App installation, repository selection, and permissions.', 403);
    }
    if (!response.ok) throw new InputError('GitHub returned an error. Try again shortly.', 502);
    try { return schema.parse(await response.json()); }
    catch { throw new InputError('GitHub returned an unexpected response.', 502); }
  }

  private async credential(repo?: number, permissions: { contents: 'read' | 'write'; pull_requests?: 'read' | 'write'; checks?:'read' } = { contents: 'read' }) {
    const result = await this.json('/app/installations/' + this.installationId + '/access_tokens', this.assertion(),
      z.object({ token: z.string().regex(/^[A-Za-z0-9_.-]{20,300}$/) }),
      { permissions, ...(repo === undefined ? {} : { repository_ids: [repo] }) });
    return result.token;
  }

  async repositories(page: number) {
    const result = await this.json('/installation/repositories?per_page=' + pageSize + '&page=' + page,
      await this.credential(), z.object({ repositories: z.array(repository).max(pageSize) }));
    return { items: result.repositories.map(item => ({
      id: item.id, name: item.full_name, private: item.private, defaultBranch: item.default_branch,
    })), more: result.repositories.length === pageSize };
  }

  private async repository(id: number, credential: string) {
    const repo = await this.json('/repositories/' + id, credential, repository);
    if (repo.id !== id) throw new InputError('GitHub returned an unexpected repository.', 502);
    return repo;
  }

  async source(id: number) {
    const credential = await this.credential(id);
    const repo = await this.repository(id, credential);
    const url = remoteSource('https://github.com/' + repo.full_name, 'main').url;
    return { id, url, credential, name: repo.full_name };
  }

  private async verifyPublication(id:number,base:string,publication:GitHubPublication,token:string) {
    const repo = await this.repository(id, token);
    const item = await this.json('/repos/' + repo.full_name + '/pulls/' + publication.number, token, pullRequestStatus);
    if (item.number !== publication.number || item.head.sha !== publication.revision ||
        item.head.ref !== publication.branch || item.head.repo?.id !== id ||
        item.base.ref !== base || item.base.repo?.id !== id) {
      throw new InputError('The GitHub pull request no longer matches the published candidate.', 409);
    }
    return {repo,item};
  }
  async publicationStatus(id:number,base:string,publication:GitHubPublication):Promise<GitHubPublicationStatus> {
    const token=await this.credential(id,{contents:'read',pull_requests:'read'});
    const {repo,item}=await this.verifyPublication(id,base,publication,token);
    return {
      ...publication, url: 'https://github.com/' + repo.full_name + '/pull/' + item.number,
      state: item.merged_at ? 'merged' : item.state, observedAt: new Date().toISOString(),
    };
  }

  async publicationEvidence(id:number,base:string,publication:GitHubPublication,kind:PublicationEvidenceKind,page:number) {
    const token=await this.credential(id,{contents:'read',pull_requests:'read',...(kind==='checks'?{checks:'read' as const}:{})});
    const {repo}=await this.verifyPublication(id,base,publication,token);
    return readPublicationEvidence((path,schema)=>this.json(path,token,schema),repo.full_name,publication.number,publication.revision,kind,page);
  }

  async branches(id: number, page: number) {
    const repo = await this.source(id);
    const result = await this.json('/repos/' + repo.name + '/branches?per_page=' + pageSize + '&page=' + page,
      repo.credential, z.array(branch).max(pageSize));
    return { items: result.map(item => ({ name: item.name, revision: item.commit.sha })), more: result.length === pageSize };
  }
  async revision(name: string, branch: string, token: string, optional = false) {
    const ref = branch.split('/').map(encodeURIComponent).join('/');
    const result = await this.json('/repos/' + name + '/git/ref/heads/' + ref, token, objectRevision.nullable(), undefined, optional);
    return result?.object.sha;
  }

  writeAccess(id: number) {
    return this.credential(id, { contents: 'write' });
  }

  async openPullRequest(repo: { id: number; name: string }, base: string, branch: string, revision: string, body: string, authorize?:()=>void) {
    const token = await this.credential(repo.id, { contents: 'read', pull_requests: 'write' });
    const path = '/repos/' + repo.name + '/pulls';
    const query = new URLSearchParams({ state: 'all', head: repo.name.split('/')[0] + ':' + branch, base, per_page: '10' });
    const existing = await this.json(path + '?' + query, token, z.array(pullRequestStatus).max(10));
    const matches = (item: z.infer<typeof pullRequestStatus>) => item.head.sha === revision &&
      item.head.ref === branch && item.head.repo?.id === repo.id &&
      item.base.ref === base && item.base.repo?.id === repo.id;
    const prior = existing.find(matches);
    if (!prior && existing.length) throw new InputError('GitHub already has a pull request for a different revision of this review branch.', 409);
    authorize?.();
    const item = prior ?? await this.json(path, token, pullRequestStatus, {
      head: branch, base, title: 'DualState integration ' + revision.slice(0, 8),
      body,
    });
    if (!matches(item)) throw new InputError('GitHub reported a different pull request revision or repository.', 409);
    return { number: item.number, url: 'https://github.com/' + repo.name + '/pull/' + item.number,
      state: item.merged_at ? 'merged' as const : item.state };
  }

}

export async function configuredGitHub(env: NodeJS.ProcessEnv) {
  const { DUALSTATE_GITHUB_APP_ID: app, DUALSTATE_GITHUB_INSTALLATION_ID: installation,
    DUALSTATE_GITHUB_PRIVATE_KEY_FILE: keyFile } = env;
  if (!app && !installation && !keyFile) return undefined;
  if (!app || !installation || !keyFile || !/^[1-9]\d{0,15}$/.test(installation)) {
    throw new Error('Configure the GitHub App ID, installation ID and private key file together');
  }
  let pem: string;
  try { pem = await readFile(keyFile, 'utf8'); }
  catch { throw new Error('Could not read the GitHub App private key file'); }
  return new GitHubApp(app, Number(installation), pem);
}

/** Operator-managed installation bindings. No customer can choose another tenant's installation. */
export async function organizationInstallations(file?:string) {
  const result=new Map<string,GitHubApp>();
  if(!file) return result;
  const rows=z.array(z.object({organization:z.uuid(),appId:z.string(),installationId:positiveId,privateKeyFile:z.string().min(1),webhookSecretFile:z.string().min(1).optional()})).max(100)
    .parse(JSON.parse(await readFile(file,'utf8')));
  const seen=new Set<number>();
  for(const row of rows) {
    if(result.has(row.organization)||seen.has(row.installationId)) throw new Error('Duplicate GitHub installation or organization binding');
    seen.add(row.installationId);
    const secret=row.webhookSecretFile?(await readFile(row.webhookSecretFile,'utf8')).trim():undefined;
    result.set(row.organization,new GitHubApp(row.appId,row.installationId,await readFile(row.privateKeyFile,'utf8'),fetch,secret));
  }
  return result;
}
