export const pages = {
  Home: 'home',
  Activity: 'activity',
  'Join project': 'join',
  'Live Workspace': 'workspace',
  'Project Overview': 'project',
  'Code Studio': 'code',
  'Impact Intelligence': 'impact',
  'Independent States': 'states',
  'Alignment Room': 'alignment',
  'Integration Sandbox': 'integration',
  'Sources & Imports': 'sources',
  Settings: 'settings',
} as const;

export type Page = keyof typeof pages;
export interface Location { page: Page; project?: string; state?: string; file?: string; shared?: boolean; preview?: boolean; testing?: boolean }

export function readLocation(): Location {
  const [section, search] = window.location.hash.slice(1).split('?');
  const page = (Object.keys(pages) as Page[]).find(page => pages[page] === section) ?? 'Home';
  const params = new URLSearchParams(search);
  return { page, project: params.get('project') ?? undefined, state: params.get('state') ?? undefined, file: params.get('file') ?? undefined, shared: params.get('view') === 'shared', preview: params.get('view') === 'preview', testing: params.get('view') === 'tests' };
}

export function href(location: Location) {
  const params = new URLSearchParams();
  if (location.project) params.set('project', location.project);
  if (location.state) params.set('state', location.state);
  if (location.file) params.set('file', location.file);
  if (location.shared) params.set('view', 'shared');
  if (location.preview) params.set('view', 'preview');
  if (location.testing) params.set('view', 'tests');
  return '#' + pages[location.page] + (params.size ? '?' + params : '');
}
