export const pages = {
  Home: 'home',
  Activity: 'activity',
  Team: 'team',
  Builder: 'builder',
  'Join project': 'join',
  'Live Workspace': 'workspace',
  'Project Overview': 'project',
  'Code Studio': 'code',
  'Impact Intelligence': 'impact',
  'Independent States': 'states',
  Coordinator: 'coordinator',
  'Alignment Room': 'alignment',
  'Integration Sandbox': 'integration',
  'Sources & Imports': 'sources',
  Settings: 'settings',
} as const;

export type Page = keyof typeof pages;
export const sourceModes = ['create', 'git', 'folder', 'archive'] as const;
export type SourceMode = typeof sourceModes[number];
export interface Location {
  page: Page; room?: string; project?: string; state?: string; file?: string; shared?: boolean; preview?: boolean; split?: boolean; testing?: boolean;
  source?: SourceMode; report?: string; compare?: string;
}

export function readLocation(): Location {
  const [section, search] = window.location.hash.slice(1).split('?');
  const page = (Object.keys(pages) as Page[]).find(page => pages[page] === section) ?? 'Home';
  const params = new URLSearchParams(search);
  const source = sourceModes.find(mode => mode === params.get('source'));
  const view = params.get('view');
  return { page, source, room:params.get('room')??undefined, compare: params.get('compare') ?? undefined, report: params.get('report') ?? undefined, project: params.get('project') ?? undefined, state: params.get('state') ?? undefined, file: params.get('file') ?? undefined, shared: view === 'shared' || view === 'shared-split', preview: view === 'preview', split: view === 'split' || view === 'shared-split', testing: view === 'tests' };
}

export function href(location: Location) {
  const params = new URLSearchParams();
  if (location.project) params.set('project', location.project);
  if (location.state) params.set('state', location.state);
  if (location.file) params.set('file', location.file);
  if (location.shared) params.set('view', 'shared');
  if (location.preview) params.set('view', 'preview');
  if (location.split) params.set('view', location.shared ? 'shared-split' : 'split');
  if (location.testing) params.set('view', 'tests');
  if (location.source && location.source !== 'create') params.set('source', location.source);
  if (location.compare) params.set('compare', location.compare);
  if (location.room) params.set('room',location.room);
  if (location.report) params.set('report', location.report);
  return '#' + pages[location.page] + (params.size ? '?' + params : '');
}
