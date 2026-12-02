export const pages = {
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
export interface Location { page: Page; project?: string; state?: string; file?: string }

export function readLocation(): Location {
  const [section, search] = window.location.hash.slice(1).split('?');
  const page = (Object.keys(pages) as Page[]).find(page => pages[page] === section) ?? 'Live Workspace';
  const params = new URLSearchParams(search);
  return { page, project: params.get('project') ?? undefined, state: params.get('state') ?? undefined, file: params.get('file') ?? undefined };
}

export function href(location: Location) {
  const params = new URLSearchParams();
  if (location.project) params.set('project', location.project);
  if (location.state) params.set('state', location.state);
  if (location.file) params.set('file', location.file);
  return '#' + pages[location.page] + (params.size ? '?' + params : '');
}
