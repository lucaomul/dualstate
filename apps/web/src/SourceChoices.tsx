import { Archive, FolderOpen, GitBranch, Plus } from 'lucide-react';
import type { SourceMode } from './navigation';

const choices = [
  { mode: 'create', title: 'New project', detail: 'Start empty or use example files', icon: Plus },
  { mode: 'git', title: 'Git repository', detail: 'Import from GitHub or GitLab', icon: GitBranch },
  { mode: 'folder', title: 'Local folder', detail: 'Keep the folder structure', icon: FolderOpen },
  { mode: 'archive', title: 'ZIP archive', detail: 'Upload a source archive', icon: Archive },
] as const;

export function SourceChoices({ selected, select }: { selected: SourceMode; select: (mode: SourceMode) => void }) {
  return <nav className="source-choices" aria-label="Project source">
    {choices.map(({ mode, title, detail, icon: Icon }) => <button key={mode} type="button" aria-current={mode === selected ? 'step' : undefined}
      aria-label={title} onClick={() => select(mode)}>
      <Icon size={18} aria-hidden="true" />
      <span><strong>{title}</strong><small>{detail}</small></span>
    </button>)}
  </nav>;
}
