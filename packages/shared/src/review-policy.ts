export interface OrganizationReviewPolicy {
  version: number;
  requirePeerReview: boolean;
  workspaceRequiresPeerReview: boolean;
}

export type RequiredPeerPolicy = { scope: 'workspace' } | { scope: 'organization'; organization: string; version: number };
