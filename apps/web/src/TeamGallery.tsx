import { lazy, Suspense, useState } from 'react';
import type { Project, WorkspacePresence } from '../../../packages/shared/src/index';
import { PresenceList } from './Presence';

const Preview = lazy(() => import('./ApplicationPreview'));

export function TeamGallery({ project, people }: { project: Project; people: WorkspacePresence[] }) {
  const [selected, select] = useState('');
  const states = project.states.filter((state) => !state.archived);
  const targets = states.map((state) => ({
    label: state.name,
    revision: state.head,
    branch: state.branch,
    owner: state.owner,
    url: '/projects/' + project.id + '/states/' + state.id,
  }));
  const current = targets.find((target) => target.url === selected);
  return (
    <section className="panel" aria-label="Team preview gallery">
      <h2>{project.name} · team previews</h2>
      <PresenceList people={people} states={states} />
      {states.length ? (
        <label>
          Inspect a development state
          <select value={current?.url ?? ''} onChange={(event) => select(event.target.value)}>
            <option value="">Select a state to preview</option>
            {targets.map((target) => (
              <option key={target.url} value={target.url}>
                {target.label} · {target.owner} · {target.revision.slice(0, 8)}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <p>Create a development state in Workspace to preview its changes here.</p>
      )}
      {current && (
        <Suspense fallback={<p role="status">Opening state preview…</p>}>
          <Preview
            key={current.url}
            current={current}
            alternatives={targets.filter((target) => target.url !== current.url)}
          />
        </Suspense>
      )}
    </section>
  );
}
