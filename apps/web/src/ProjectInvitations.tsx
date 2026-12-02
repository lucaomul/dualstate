import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { AcceptedInvitation, ProjectInvitation } from '../../../packages/shared/src/index';
import { api } from './api';

export const roleNames = { reader: 'Viewer', contributor: 'Editor', maintainer: 'Maintainer' } as const;

function SecretField({ label, value }: { label: string; value: string }) {
  const box = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState(false);
  return <div className="secret-field"><label>{label}<input ref={box} readOnly value={value}
    onFocus={event => event.currentTarget.select()} /></label><button onClick={async () => {
    try { await navigator.clipboard.writeText(value); setCopied(true); }
    catch { box.current?.focus(); box.current?.select(); }
  }}>{copied ? 'Copied' : 'Copy'}</button></div>;
}

export function ProjectInvitations({ project }: { project: string }) {
  const endpoint = '/projects/' + project + '/invitations';
  const invites = useQuery({ queryKey: ['invitations', project], queryFn: () => api<ProjectInvitation[]>(endpoint), refetchInterval: 15_000 });
  const [issued, setIssued] = useState<{ code: string; invitation: ProjectInvitation }>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return <section className="invitation-panel">
    <form className="actions" onSubmit={async event => {
      event.preventDefault();
      const form = event.currentTarget;
      const fields = Object.fromEntries(new FormData(form));
      setError(''); setBusy(true);
      try {
        setIssued(await api<{ code: string; invitation: ProjectInvitation }>(endpoint, 'POST', fields));
        form.reset();
        await invites.refetch();
      } catch (issue) { setError(issue instanceof Error ? issue.message : 'Invitation failed'); }
      finally { setBusy(false); }
    }}>
      <label>Collaborator name<input name="name" required maxLength={80} /></label>
      <label>Invitation role<select name="role" defaultValue="contributor">{Object.entries(roleNames).map(([role, label]) => <option value={role} key={role}>{label}</option>)}</select></label>
      <button className="primary" disabled={busy}>Create invitation</button>
    </form>
    {issued && <div className="issued-token">
      <SecretField key={issued.code} label="Invitation code" value={issued.code} />
      <p className="muted">Share this code privately with {issued.invitation.name}. It expires after 24 hours and works once.</p>
      <button onClick={() => setIssued(undefined)}>Hide code</button>
    </div>}
    {(error || invites.error) && <p className="notice error" role="alert">{error || invites.error?.message}</p>}
    {!!invites.data?.length && <ul className="members-list">{invites.data.map(invite => <li key={invite.id}>
      <strong>{invite.name}</strong><span>{roleNames[invite.role]} · Expires <time dateTime={invite.expiresAt}>{new Date(invite.expiresAt).toLocaleString()}</time></span>
      <button disabled={busy} onClick={async () => {
        setError(''); setBusy(true);
        try {
          await api(endpoint + '/' + invite.id, 'DELETE');
          if (issued?.invitation.id === invite.id) setIssued(undefined);
          await invites.refetch();
        } catch (issue) { setError(issue instanceof Error ? issue.message : 'Revocation failed'); }
        finally { setBusy(false); }
      }}>Revoke invitation</button></li>)}</ul>}
  </section>;
}

export function JoinProject({ signIn, open }: { signIn: (token: string) => void; open: (project: string) => void }) {
  const [joined, setJoined] = useState<AcceptedInvitation>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return joined ? <section className="invitation-panel">
    {joined.token && <div className="issued-token">
      <SecretField label="Your workspace access token" value={joined.token} />
      <p>Save this token somewhere private. Use it under Settings to sign in again on another device.</p>
    </div>}
    <div><button className="primary" onClick={() => open(joined.project)}>Open joined project</button></div>
  </section> : <form className="form" onSubmit={async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const code = String(new FormData(form).get('code')).trim();
    setBusy(true); setError('');
    try {
      const result = await api<AcceptedInvitation>('/access/invitations/accept', 'POST', { code });
      if (result.token) signIn(result.token);
      else signIn(sessionStorage.getItem('dualstate-token') ?? '');
      setJoined(result);
      form.reset();
    } catch (issue) { setError(issue instanceof Error ? issue.message : 'Could not join project'); }
    finally { setBusy(false); }
  }}>
    <p>Enter the one-time invitation code from the project owner.</p>
    <label>Invitation code<input required type="password" autoComplete="off" name="code" maxLength={55} /></label>
    <button className="primary" disabled={busy}>{busy ? 'Joining…' : 'Accept invitation'}</button>
    {error && <p className="notice error" role="alert">{error}</p>}
  </form>;
}
