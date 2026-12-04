import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { GitHubApp } from './github.ts';
import { InputError } from './git.ts';
import type { Organizations } from './organizations.ts';

export interface GitHubConnectConfig {
  appId: string;
  clientId: string;
  slug: string;
  pem: string;
  transport?: typeof fetch;
  webhookSecret?: string;
}
export async function readConnectConfig(env: NodeJS.ProcessEnv): Promise<GitHubConnectConfig | undefined> {
  const values = {
    appId: env.DUALSTATE_CONNECT_APP_ID,
    clientId: env.DUALSTATE_CONNECT_CLIENT_ID,
    slug: env.DUALSTATE_CONNECT_APP_SLUG,
    file: env.DUALSTATE_CONNECT_PRIVATE_KEY_FILE,
    webhookSecretFile:env.DUALSTATE_CONNECT_WEBHOOK_SECRET_FILE,
  };
  if (Object.values(values).every((v) => !v)) return;
  const cfg = z
    .object({
      appId: z.string().regex(/^[1-9]\d{0,15}$/),
      clientId: z.string().regex(/^[A-Za-z0-9._-]{5,100}$/),
      slug: z.string().regex(/^[a-z0-9-]{1,100}$/),
      file: z.string().min(1),
      webhookSecretFile:z.string().min(1).optional(),
    })
    .parse(values);
  return { ...cfg, pem: await readFile(cfg.file, 'utf8'),webhookSecret:cfg.webhookSecretFile?(await readFile(cfg.webhookSecretFile,'utf8')).trim():undefined };
}

const positive = z.number().int().positive().safe();
const account = z.object({
  id: positive,
  login: z.string().regex(/^[a-zA-Z0-9-]{1,100}$/),
  type: z.enum(['User', 'Organization']),
});
const install = z.object({ id: positive, app_id: positive, account, suspended_at: z.string().nullable() });
type Installation = z.infer<typeof install>;
type Device = {
  id: string;
  code: string;
  org: string;
  actor: string;
  expires: number;
  next: number;
  interval: number;
  token?: string;
  busy: boolean;
};

export class GitHubConnections {
  private db: DatabaseSync;
  private fixed: ReadonlyMap<string, GitHubApp>;
  private active = new Map<string, GitHubApp>();
  private sessions = new Map<string, Device>();
  private config?: GitHubConnectConfig;
  private transport: typeof fetch;
  private reserved?: number;
  private sweep: ReturnType<typeof setInterval>;
  constructor(
    path: string,
    fixed: ReadonlyMap<string, GitHubApp>,
    reserved: number | undefined,
    config?: GitHubConnectConfig,
  ) {
    this.db = new DatabaseSync(path);
    this.fixed = fixed;
    this.reserved = reserved;
    this.config = config;
    this.transport = config?.transport ?? fetch;
    this.db.exec(
      'CREATE TABLE IF NOT EXISTS github_bindings(org TEXT PRIMARY KEY, installation INTEGER UNIQUE NOT NULL, app TEXT NOT NULL, account TEXT NOT NULL, boundBy TEXT NOT NULL, boundAt TEXT NOT NULL) STRICT;',
    );
    this.db.exec('CREATE TABLE IF NOT EXISTS github_binding_blocks(org TEXT PRIMARY KEY,installation INTEGER NOT NULL,delivery TEXT NOT NULL,at INTEGER NOT NULL);CREATE TABLE IF NOT EXISTS github_binding_deliveries(delivery TEXT PRIMARY KEY,installation INTEGER NOT NULL)');
    for (const row of this.db.prepare('SELECT * FROM github_bindings').all()) {
      if (
        fixed.has(String(row.org)) ||
        [...fixed.values()].some((app) => app.installationId === row.installation) ||
        reserved === row.installation
      ) {
        this.db.close();
        throw new Error('Review conflicting operator and self-service installation bindings');
      }
      if (config && row.app === config.appId) this.active.set(String(row.org), this.app(Number(row.installation)));
    }
    this.sweep = setInterval(() => this.expire(), 30000).unref();
  }
  private app(id: number) {
    return new GitHubApp(this.config!.appId, id, this.config!.pem, this.transport,this.config!.webhookSecret);
  }
  get(org: string,allowBlocked=false) {
    const app=this.fixed.get(org)??this.active.get(org);
    return app&&(allowBlocked||!this.blocked(org))?app:undefined;
  }
  has(org: string) { return this.fixed.has(org)||this.active.has(org); }
  private blocked(org:string) {return this.db.prepare('SELECT delivery FROM github_binding_blocks WHERE org=?').get(org)?.delivery;}
  webhookKeys() {
    const keys=new Map<number,string>();
    for(const app of [...this.fixed.values(),...this.active.values()])if(app.webhookSecret)keys.set(app.installationId,app.webhookSecret);
    return keys;
  }
  block(installation:number,delivery:string) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const claimed=this.db.prepare('INSERT OR IGNORE INTO github_binding_deliveries VALUES(?,?)').run(delivery,installation);
      if(claimed.changes)for(const [org,app]of [...this.fixed.entries(),...this.active.entries()])if(app.installationId===installation)
        this.db.prepare(`INSERT INTO github_binding_blocks VALUES(?,?,?,?) ON CONFLICT(org) DO UPDATE SET
          installation=excluded.installation,delivery=excluded.delivery,at=excluded.at`).run(org,installation,delivery,Date.now());
      this.db.exec('DELETE FROM github_binding_deliveries WHERE rowid<=(SELECT rowid FROM github_binding_deliveries ORDER BY rowid DESC LIMIT 1 OFFSET 10000)');
      this.db.exec('COMMIT');
    }catch(issue){this.db.exec('ROLLBACK');throw issue;}
  }
  async revalidate(org:string,verify:()=>void,repository?:number) {
    const app=this.get(org,true),before=this.blocked(org);
    if(!app)throw new InputError('Organization installation unavailable',409);
    if(repository===undefined)await app.repositories(1);else await app.source(repository);
    verify();
    if(this.get(org,true)!==app||this.blocked(org)!==before)throw new InputError('The GitHub binding or revocation changed during revalidation',409);
    this.db.prepare('DELETE FROM github_binding_blocks WHERE org=?').run(org);
    return this.status(org);
  }
  status(org: string) {
    const row = this.db.prepare('SELECT account,boundAt FROM github_bindings WHERE org=?').get(org);
    return {
      connected: !!this.get(org),
      accessBlocked:!!this.blocked(org),
      selfService: !!this.config,
      binding: row ? 'self_service' : this.fixed.has(org) ? 'operator' : null,
      account: row?.account ?? null,
      installUrl: this.config ? 'https://github.com/apps/' + this.config.slug + '/installations/new' : null,
    };
  }
  close() {
    clearInterval(this.sweep);
    this.sessions.clear();
    this.db.close();
  }
  private async json(url: string, init: RequestInit) {
    let response: Response;
    try {
      response = await this.transport(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(10000) });
    } catch {
      throw new InputError('GitHub connection interrupted', 502);
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new InputError('GitHub access was denied or is unavailable', response.status === 429 ? 429 : 403);
    }
    try {
      return await response.json();
    } catch {
      throw new InputError('GitHub returned an unreadable response', 502);
    }
  }
  private oauth(path: string, body: Record<string, string>) {
    return this.json('https://github.com/login/' + path, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(body),
    });
  }
  private user(token: string, path: string) {
    return this.json('https://api.github.com' + path, {
      headers: {
        Authorization: 'Bearer ' + token,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'DualState',
      },
    });
  }
  private expire() {
    for (const [id, d] of this.sessions) if (d.expires <= Date.now()) this.sessions.delete(id);
  }
  private device(id: string, org: string, actor: string) {
    this.expire();
    const d = this.sessions.get(id);
    if (!d || d.org !== org || d.actor !== actor)
      throw new InputError('The GitHub authorization expired or was cancelled', 404);
    return d;
  }
  async start(org: string, actor: string, verify: () => void) {
    if (!this.config) throw new InputError('GitHub App device authorization is unavailable', 503);
    if (this.status(org).binding) throw new InputError('This organization already has an installation binding', 409);
    this.expire();
    if (this.sessions.size >= 12 || [...this.sessions.values()].some((d) => d.actor === actor))
      throw new InputError('An authorization is already active. Cancel it or wait for expiry.', 409);
    const d: Device = {
      id: randomUUID(),
      code: '',
      org,
      actor,
      expires: Date.now() + 60000,
      next: 0,
      interval: 5,
      busy: true,
    };
    this.sessions.set(d.id, d);
    try {
      const data = z
        .object({
          device_code: z.string().min(1).max(512),
          user_code: z.string().min(1).max(32),
          verification_uri: z.literal('https://github.com/login/device'),
          expires_in: positive,
          interval: positive,
        })
        .parse(await this.oauth('device/code', { client_id: this.config.clientId }));
      verify();
      this.device(d.id, org, actor);
      d.code = data.device_code;
      d.expires = Date.now() + Math.min(data.expires_in, 900) * 1000;
      d.interval = Math.max(5, data.interval);
      d.next = Date.now() + d.interval * 1000;
      d.busy = false;
      return {
        id: d.id,
        userCode: data.user_code,
        url: data.verification_uri,
        expires: d.expires,
        retryAfter: d.interval,
      };
    } catch (error) {
      this.sessions.delete(d.id);
      throw error;
    }
  }
  async poll(id: string, org: string, actor: string, verify: () => void) {
    const d = this.device(id, org, actor);
    if (d.token) return { status: 'authorized' };
    if (d.busy || Date.now() < d.next)
      return { status: 'pending', retryAfter: Math.max(1, Math.ceil((d.next - Date.now()) / 1000)) };
    d.busy = true;
    d.next = Date.now() + d.interval * 1000;
    try {
      const data = await this.oauth('oauth/access_token', {
        client_id: this.config!.clientId,
        device_code: d.code,
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      });
      verify();
      this.device(id, org, actor);
      if (data.error === 'authorization_pending' || data.error === 'slow_down') {
        if (data.error === 'slow_down') d.interval += 5;
        d.next = Date.now() + d.interval * 1000;
        return { status: 'pending', retryAfter: d.interval };
      }
      if (typeof data.access_token !== 'string' || !data.access_token || data.access_token.length > 1024) {
        this.sessions.delete(id);
        throw new InputError('GitHub authorization was declined or expired', 403);
      }
      d.token = data.access_token;
      d.code = '';
      return { status: 'authorized' };
    } finally {
      d.busy = false;
    }
  }
  private authorized(id: string, org: string, actor: string) {
    const d = this.device(id, org, actor);
    if (!d.token) throw new InputError('Complete GitHub device authorization first', 409);
    return d.token;
  }
  async choices(id: string, org: string, actor: string, page: number, verify: () => void) {
    const token = this.authorized(id, org, actor);
    const res = z
      .object({ installations: z.array(install).max(30) })
      .parse(await this.user(token, '/user/installations?per_page=30&page=' + page));
    verify();
    this.device(id, org, actor);
    return {
      items: res.installations
        .filter((i) => String(i.app_id) === this.config!.appId && !i.suspended_at)
        .map((i) => ({ id: i.id, account: i.account.login })),
      more: res.installations.length === 30,
    };
  }
  async bind(id: string, org: string, actor: string, installation: number, page: number, verify: () => void) {
    const token = this.authorized(id, org, actor);
    const res = z
      .object({ installations: z.array(install).max(30) })
      .parse(await this.user(token, '/user/installations?per_page=30&page=' + page));
    const selected: Installation | undefined = res.installations.find(
      (i) => i.id === installation && String(i.app_id) === this.config!.appId && !i.suspended_at,
    );
    if (!selected) throw new InputError('GitHub did not grant access to this installation', 403);
    const me = z.object({ id: positive }).parse(await this.user(token, '/user'));
    if (selected.account.type === 'User') {
      if (me.id !== selected.account.id)
        throw new InputError('Only the GitHub account owner can bind this installation', 403);
    } else {
      const member = z
        .object({
          state: z.string(),
          role: z.string(),
          organization: z.object({ id: positive }),
          user: z.object({ id: positive }),
        })
        .parse(await this.user(token, '/user/memberships/orgs/' + encodeURIComponent(selected.account.login)));
      if (
        member.role !== 'admin' ||
        member.state !== 'active' ||
        member.organization.id !== selected.account.id ||
        member.user.id !== me.id
      )
        throw new InputError('An active GitHub organization owner must confirm this installation', 403);
    }
    const app = this.app(installation);
    await app.repositories(1);
    verify();
    this.device(id, org, actor);
    if (
      this.status(org).binding ||
      this.reserved === installation ||
      [...this.fixed.values()].some((a) => a.installationId === installation) ||
      this.db.prepare('SELECT 1 FROM github_bindings WHERE installation=?').get(installation)
    )
      throw new InputError('This installation or organization already has a binding', 409);
    this.db
      .prepare('INSERT INTO github_bindings VALUES(?,?,?,?,?,?)')
      .run(org, installation, this.config!.appId, selected.account.login, actor, new Date().toISOString());
    this.db.prepare('DELETE FROM github_binding_blocks WHERE org=?').run(org);
    this.active.set(org, app);
    this.sessions.delete(id);
    return this.status(org);
  }
  cancel(id: string, org: string, actor: string) {
    this.device(id, org, actor);
    this.sessions.delete(id);
    return { cancelled: true };
  }
  disconnect(org: string) {
    if (!this.db.prepare('DELETE FROM github_bindings WHERE org=?').run(org).changes)
      throw new InputError('Only operator configuration can remove a fixed binding', 409);
    this.active.delete(org);
    this.db.prepare('DELETE FROM github_binding_blocks WHERE org=?').run(org);
    for (const [id, d] of this.sessions) if (d.org === org) this.sessions.delete(id);
    return this.status(org);
  }
}

export function githubDeviceRoutes(
  api: FastifyInstance,
  connections: GitHubConnections,
  orgs: Organizations,
  active: (req: FastifyRequest) => void,
) {
  const root = '/api/organizations/:org/github',
    opts = { config: { organization: true } },
    params = z.object({ org: z.uuid(), device: z.uuid().optional() });
  function scope(req: FastifyRequest) {
    const { org, device } = params.parse(req.params);
    if (!req.access?.membershipEnabled) throw new InputError('Sign in to connect GitHub', 403);
    const actor = req.access.actor.id;
    const verify = () => {
      active(req);
      orgs.owner(org, actor);
    };
    verify();
    return { org, actor, device: device!, verify };
  }
  api.post(root + '/device', opts, (req) => {
    const s = scope(req);
    return connections.start(s.org, s.actor, s.verify);
  });
  api.post(root + '/device/:device/poll', opts, (req) => {
    const s = scope(req);
    return connections.poll(s.device, s.org, s.actor, s.verify);
  });
  const page = z.coerce.number().int().min(1).max(100).default(1);
  api.get(root + '/device/:device/installations', opts, (req) => {
    const s = scope(req);
    return connections.choices(s.device, s.org, s.actor, z.object({ page }).parse(req.query).page, s.verify);
  });
  api.post(root + '/device/:device/bind', opts, (req) => {
    const s = scope(req),
      data = z.object({ installation: positive, page }).parse(req.body);
    return connections.bind(s.device, s.org, s.actor, data.installation, data.page, s.verify);
  });
  api.delete(root + '/device/:device', opts, (req) => {
    const s = scope(req);
    return connections.cancel(s.device, s.org, s.actor);
  });
  api.post(root+'/revalidate',opts,req=>{const s=scope(req);return connections.revalidate(s.org,s.verify);});
  api.delete(root + '/binding', opts, (req) => connections.disconnect(scope(req).org));
}
