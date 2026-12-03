import { createRemoteJWKSet, customFetch, errors, jwtVerify } from 'jose';
import { z } from 'zod';
import { InputError } from './git.ts';

const subjectSchema = z.uuid();
export interface ExternalIdentity { issuer: string; subject: string; expiresAt: number }
export interface SupabaseConfig { issuer: string; audience: string; administrators: string[] }

export function readSupabaseConfig(env: NodeJS.ProcessEnv): SupabaseConfig | undefined {
  const mode = env.DUALSTATE_AUTH_MODE ?? 'local';
  const issuer = env.DUALSTATE_SUPABASE_ISSUER;
  const audience = env.DUALSTATE_SUPABASE_AUDIENCE;
  const administrators = env.DUALSTATE_SUPABASE_ADMINS;
  if (mode === 'local') {
    if (issuer || audience || administrators) throw new Error('Supabase settings require DUALSTATE_AUTH_MODE=supabase');
    return undefined;
  }
  if (mode !== 'supabase' || !issuer) throw new Error('Configure DUALSTATE_AUTH_MODE and DUALSTATE_SUPABASE_ISSUER');
  if (env.DUALSTATE_TOKEN) throw new Error('Remove DUALSTATE_TOKEN when using Supabase authentication');
  return { issuer, audience: audience || 'authenticated', administrators: administrators?.split(',').map(value => value.trim()).filter(Boolean) ?? [] };
}

export class SupabaseAuth {
  readonly issuer: string;
  private audience: string;
  private administrators: ReadonlySet<string>;
  private keys: ReturnType<typeof createRemoteJWKSet>;

  constructor(config: SupabaseConfig, transport = globalThis.fetch, cooldownDuration = 5_000) {
    const issuer = URL.parse(config.issuer);
    if (!issuer || issuer.protocol !== 'https:' || issuer.username || issuer.password || issuer.pathname !== '/auth/v1' ||
        issuer.search || issuer.hash || issuer.href !== config.issuer || !/^[\w.:-]{1,120}$/.test(config.audience)) {
      throw new Error('Configure the canonical HTTPS Supabase /auth/v1 issuer and a valid audience');
    }
    this.issuer = issuer.href;
    this.audience = config.audience;
    this.administrators = new Set(config.administrators.map(subject => subjectSchema.parse(subject).toLowerCase()));
    this.keys = createRemoteJWKSet(new URL(this.issuer + '/.well-known/jwks.json'), {
      timeoutDuration: 4_000, cooldownDuration, cacheMaxAge: 5 * 60_000,
      [customFetch]: (url, options) => transport(url, { ...options, redirect: 'error' }),
    });
  }

  isAdministrator(identity: ExternalIdentity) {
    return identity.issuer === this.issuer && this.administrators.has(identity.subject);
  }

  async verify(authorization?: string): Promise<ExternalIdentity> {
    const encoded = authorization?.length && authorization.length <= 8192
      ? authorization.match(/^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/)?.[1] : undefined;
    if (!encoded) throw new InputError('A valid Supabase access token is required', 401);
    try {
      const { payload } = await jwtVerify(encoded, this.keys, {
        issuer: this.issuer, audience: this.audience, algorithms: ['ES256', 'RS256'], requiredClaims: ['sub', 'exp'],
      });
      const subject = subjectSchema.parse(payload.sub).toLowerCase();
      if (payload.role !== 'authenticated' || (payload.is_anonymous !== undefined && payload.is_anonymous !== false) ||
          !Number.isSafeInteger(payload.exp) || !Number.isSafeInteger(payload.exp! * 1000)) {
        throw new InputError('A valid Supabase access token is required', 401);
      }
      return { issuer: this.issuer, subject, expiresAt: payload.exp! * 1000 };
    } catch (issue) {
      // Invalid signatures and unknown keys are credentials failures. Infrastructure failures remain retryable.
      if (issue instanceof SyntaxError || issue instanceof errors.JWKSTimeout || issue instanceof errors.JWKSInvalid ||
          (issue instanceof errors.JOSEError && issue.code === 'ERR_JOSE_GENERIC') ||
          (issue instanceof TypeError && issue.message === 'fetch failed')) {
        throw new InputError('Supabase signing keys are unavailable', 503);
      }
      throw new InputError('A valid Supabase access token is required', 401);
    }
  }
}
