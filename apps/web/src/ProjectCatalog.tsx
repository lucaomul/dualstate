import { ArrowRight, CodeXml, FolderGit2, GitMerge, Layers3, Plus, Search, X } from 'lucide-react';
import { useRef, useState } from 'react';
import type { Project } from '../../../packages/shared/src/index';

const workflow = [
  { icon: CodeXml, title: 'Build in a state', detail: 'Keep changes isolated while you edit and collaborate.' },
  { icon: Layers3, title: 'See what changes affect', detail: 'Trace dependencies and check your work in Code Studio.' },
  { icon: GitMerge, title: 'Review before merging', detail: 'Compare results and approve updates to the stable branch.' },
];

export function CatalogWelcome({ project, canCreate, create, importGit, join, open }: {
  project?: Project; canCreate: boolean; create: () => void; importGit: () => void; join: () => void; open: (id: string) => void;
}) {
  return <section className="home-lead" aria-labelledby="home-title">
    <div className="home-intro">
      <h1 id="home-title">{project ? 'Your work, ready to pick up.' : 'Know what changes before you merge.'}</h1>
      <p>{project ? 'Return to your workspace to edit, inspect impact, or review an integration.' :
        'DualState gives your team a place to build in parallel, preview changes, and decide what belongs on the stable branch.'}</p>
      <div className="actions home-actions">
        {project && <button className="primary" onClick={() => open(project.id)}>Open workspace <ArrowRight size={16} /></button>}
        {canCreate && <>
          <button className={project ? undefined : 'primary'} onClick={create}><Plus size={16} /> New project</button>
          <button onClick={importGit}><FolderGit2 size={16} /> Import repository</button>
        </>}
        <button className={!project && !canCreate ? 'primary' : undefined} onClick={join}>Join project</button>
      </div>
    </div>
    {project ? <div className="home-context">
      <FolderGit2 size={20} aria-hidden="true" />
      <div><small>Current project</small><strong>{project.name}</strong></div>
      <ActiveStates project={project} />
    </div> : <ol className="home-workflow" aria-label="How DualState works">
      {workflow.map(({ icon: Icon, title, detail }) => <li key={title}>
        <span className="workflow-icon"><Icon size={18} aria-hidden="true" /></span>
        <div><strong>{title}</strong><p>{detail}</p></div>
      </li>)}
    </ol>}
  </section>;
}

function ActiveStates({ project }: { project: Project }) {
  const count = project.states.filter(state => !state.archived).length;
  return <small>{count} active {count === 1 ? 'state' : 'states'}</small>;
}

export function ProjectLibrary({ projects, title, current, open }: {
  projects: Project[]; title: string; current?: string; open: (id: string) => void;
}) {
  const [query, setQuery] = useState('');
  const search = useRef<HTMLInputElement>(null);
  const term = query.trim().toLocaleLowerCase();
  const matches = term ? projects.filter(project => [project.name, project.origin?.url, project.origin?.branch]
    .some(field => field?.toLocaleLowerCase().includes(term))) : projects;

  return <section className="panel home-projects" aria-labelledby="library-title">
    <header>
      <div><h2 id="library-title">{title}</h2><small>{projects.length} {projects.length === 1 ? 'project' : 'projects'}</small></div>
      {projects.length > 1 && <div className="project-search">
        <label><Search size={16} aria-hidden="true" /><input ref={search} type="search" aria-label="Search projects" placeholder="Find a project" value={query} onChange={event => setQuery(event.target.value)} /></label>
        {query && <button className="icon" aria-label="Clear project search" onClick={() => { setQuery(''); search.current?.focus(); }}><X size={15} /></button>}
      </div>}
    </header>
    {!matches.length ? <p className="library-empty" role="status">{term ? 'No projects match your search.' : 'Projects you create or join will appear here.'}</p> :
      <ul className="project-index">{matches.map(project => <li key={project.id}>
        <span className="project-row-icon"><FolderGit2 size={18} aria-hidden="true" /></span>
        <div className="project-row-name"><strong>{project.name}</strong><small>{project.origin ? 'Git snapshot · ' + project.origin.branch : 'Local Git project'}</small></div>
        <span className="project-row-states"><ActiveStates project={project} /></span>
        <button onClick={() => open(project.id)} aria-label={'Open workspace for ' + project.name}>
          {project.id === current ? 'Continue working' : 'Open workspace'} <ArrowRight size={15} aria-hidden="true" />
        </button>
      </li>)}</ul>}
  </section>;
}
