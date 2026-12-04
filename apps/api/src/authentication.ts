import { accountIdentity } from './account-store.ts';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { WorkspaceAccess } from '../../../packages/shared/src/index.ts';
import { adminActor, type WorkspaceMembers } from './access.ts';
import { InputError } from './git.ts';
import type { ExternalIdentity, SupabaseAuth } from './supabase-auth.ts';

export const matchesCredential = (provided: string | undefined, expected: string) => {
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(provided ?? ''), digest('Bearer ' + expected));
};

export type Principal = { kind: 'local-admin' } | { kind: 'local-member'; authorization: string } |
  { kind: 'supabase'; identity: ExternalIdentity };

export function workspaceAuthentication(members: WorkspaceMembers, localToken?: string, supabase?: SupabaseAuth) {
  if (supabase && localToken !== undefined) throw new Error('Local administrator tokens cannot be used with Supabase authentication');
  const membershipEnabled = Boolean(localToken || supabase);
  function access(principal: Principal): WorkspaceAccess | undefined {
    if (principal.kind === 'local-admin') return { actor: adminActor, admin: true, membershipEnabled, roles: {} };
    if (principal.kind === 'local-member') {
      const member = members.authenticate(principal.authorization);
      return member && members.session(member);
    }
    const identity = principal.identity;
    if (identity.expiresAt <= Date.now() || members.accounts.isClosed(accountIdentity(identity.subject,identity))) return undefined;
    if (supabase?.isAdministrator(identity)) {
      return { actor: { ...adminActor, id: 'supabase:' + identity.subject }, admin: true, membershipEnabled, roles: {} };
    }
    const member = members.findExternal(identity);
    return member ? members.session(member) :
      { actor: { id: 'supabase:' + identity.subject, name: 'Workspace member' }, admin: false, membershipEnabled, roles: {} };
  }

  async function authenticate(authorization?: string): Promise<Principal> {
    if (supabase) return { kind: 'supabase', identity: await supabase.verify(authorization) };
    if (!localToken || matchesCredential(authorization, localToken)) return { kind: 'local-admin' };
    if (authorization && members.authenticate(authorization)) return { kind: 'local-member', authorization };
    throw new InputError('Workspace access token required', 401);
  }

  return { authenticate, access, membershipEnabled };
}
