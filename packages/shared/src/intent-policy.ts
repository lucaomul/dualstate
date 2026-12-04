export interface OrganizationIntentPolicy {
  version: number;
  paths: string[];
  tests?: TestIntent[];
}

export interface OrganizationIntentEvidence {
  organization: string;
  version: number;
  base: string;
  candidate: string;
  files: { path: string; status: 'preserved' | 'changed' | 'absent_from_base' }[];
}

export interface TestIntent {
  kind?: 'case' | 'suite' | 'dependency' | 'no_dependency' | 'export';
  suites?: string[];
  whenAffected?: string;
  file: string;
  name: string;
  /** When set, the requirement applies only if this exact path changes. */
  whenChanged?: string;
}

export interface TestIntentResult {
  scope: 'candidate' | 'organization' | 'project' | 'workspace';
  policyVersion?: number;
  requirement: TestIntent;
  status: 'passed' | 'failed' | 'skipped' | 'missing' | 'ambiguous' | 'unavailable';
  source?: 'module_graph';
  artifact?: { id: string; sha256: string };
}

export interface TestIntentEvidence {
  fingerprint: string;
  revision: string;
  results: TestIntentResult[];
}

export interface ProjectIntentPolicy { version: number; requirements: TestIntent[] }
export interface ProjectIntentPolicyView extends ProjectIntentPolicy {
  inherited: {scope: 'workspace' | 'organization'; version: number; requirements: TestIntent[]}[];
}
