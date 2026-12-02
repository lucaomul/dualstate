import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { State, WorkspacePresence } from '../../../packages/shared/src/index';
import { api } from './api';

let tab: string | undefined;
export const tabId = () => tab ??= crypto.randomUUID();

export function useProjectPresence(project: string | undefined, state: string | undefined, path: string | undefined,
  identity: string | undefined, shared: boolean) {
  useEffect(() => {
    if (!project || !identity || shared) return;
    const touch = () => void api('/projects/' + project + '/collaboration/presence', 'PUT', { client: tabId(), state, path }).catch(() => undefined);
    touch();
    const timer = setInterval(touch, 10_000);
    return () => clearInterval(timer);
  }, [project, state, path, identity, shared]);
  return useQuery({
    queryKey: ['workspace-presence', project, identity],
    enabled: Boolean(project && identity),
    queryFn: () => api<WorkspacePresence[]>('/projects/' + project + '/collaboration/people'),
    refetchInterval: 4_000,
  });
}

export function PresenceList({ people, states }: { people: WorkspacePresence[]; states: State[] }) {
  const others = people.filter(person => person.client !== tabId());
  if (!others.length) return <p className="muted">No other sessions have checked in recently.</p>;
  return <ul className="presence-list">{others.map(person => <li key={person.actor.id + person.client}>
    <span className="presence-initials" aria-hidden="true">{person.actor.name.slice(0, 2).toUpperCase()}</span>
    <div><strong>{person.actor.name}</strong><small>{states.find(state => state.id === person.state)?.name ?? 'Viewing project'}{person.path && <> · <code>{person.path}</code></>}</small></div>
  </li>)}</ul>;
}
