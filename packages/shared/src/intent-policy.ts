export interface OrganizationIntentPolicy {
  version: number;
  paths: string[];
}

export interface OrganizationIntentEvidence {
  organization: string;
  version: number;
  base: string;
  candidate: string;
  files: { path: string; status: 'preserved' | 'changed' | 'absent_from_base' }[];
}
