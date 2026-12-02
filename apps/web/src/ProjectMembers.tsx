import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { FormEvent } from 'react';
import type { ProjectRole, WorkspaceMember } from '../../../packages/shared/src/index';
import { roleNames } from './ProjectInvitations';
import { api } from './api';

const roles: ProjectRole[] = ['reader', 'contributor', 'maintainer'];

export function ProjectMembers({ project }: { project: { id: string; name: string } }) {
  const client = useQueryClient();
  const endpoint = '/projects/' + project.id + '/members';
  const queryKey = ['project-members', project.id];
  const members = useQuery({ queryKey, queryFn: () => api<WorkspaceMember[]>(endpoint) });
  const [issued, setIssued] = useState<{ member: string; token: string }>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function perform(task: () => Promise<void>) {
    setBusy(true); setError('');
    try {
      await task();
      await client.invalidateQueries({ queryKey });
    } catch (issue) { setError(issue instanceof Error ? issue.message : 'Member update failed'); }
    finally { setBusy(false); }
  }

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    void perform(async () => {
      const result = await api<{ member: WorkspaceMember; token: string }>(endpoint, 'POST', values);
      setIssued({ member: result.member.name, token: result.token });
      form.reset();
    });
  }

  return <div className="members-panel">
    <p>Assignments for <strong>{project.name}</strong>. Maintainers can approve candidates. Editors can work on states and prepare candidates. Viewers can inspect project activity and source.</p>
    <form className="actions" onSubmit={add}>
      <label>Member name<input name="name" required maxLength={80} /></label>
      <label>Project role<select name="role" defaultValue="reader">{roles.map(role => <option key={role} value={role}>{roleNames[role]}</option>)}</select></label>
      <button className="primary" disabled={busy}>Add member</button>
    </form>
    {issued && <div className="issued-token">
      <label>New access token for {issued.member}<input aria-label="Issued access token" readOnly value={issued.token} onFocus={event => event.target.select()} /></label>
      <p className="muted">Share this token securely. You can replace it from this panel.</p>
      <button onClick={() => setIssued(undefined)}>Hide token</button>
    </div>}
    {(error || members.error) && <p className="notice error" role="alert">{error || members.error?.message}</p>}
    {members.isPending && <p role="status">Loading members…</p>}
    <ul className="members-list">{members.data?.map(member => <li key={member.id}>
      <strong>{member.name}</strong>
      <label>Role for {member.name}<select disabled={busy} value={member.role ?? ''} onChange={event => {
        const role = event.target.value as ProjectRole | '';
        void perform(async () => { await api(endpoint + '/' + member.id, 'PATCH', { role: role || null }); });
      }}><option value="">No project access</option>{roles.map(role => <option key={role} value={role}>{roleNames[role]}</option>)}</select></label>
      <button disabled={busy} onClick={() => {
        if (!window.confirm('Replace the token for ' + member.name + '? Their current token will stop working.')) return;
        void perform(async () => {
          const result = await api<{ token: string }>('/access/members/' + member.id + '/rotate', 'POST');
          setIssued({ member: member.name, token: result.token });
        });
      }}>Replace token</button>
    </li>)}</ul>
  </div>;
}
