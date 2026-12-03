import type { RepositoryProfile } from './index.ts';

export interface ConfirmedFeature {
  id: string;
  name: string;
  state: string;
  revision: string;
  evidence: RepositoryProfile['signals'];
  confirmedBy: string;
  confirmedAt: string;
  version: number;
}

export interface FeatureWork {
  id: string;
  state?: string;
  assignee?: string;
  status: 'open' | 'in_progress' | 'done';
  target: string;
}
export interface FeatureDirectory {
  features: (ConfirmedFeature & { work: FeatureWork[] })[];
}
