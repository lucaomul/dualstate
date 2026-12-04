export interface ExternalDeployment {
  id: string;
  revision: string;
  state: 'initializing' | 'queued' | 'building' | 'ready' | 'canceled' | 'error' | 'blocked' | 'deleted' | 'unknown';
  environment: string | null;
  createdAt: string;
  url: string | null;
}

export interface DeploymentStatus {
  configured: boolean;
  revision: string;
  observedAt: string | null;
  truncated: boolean;
  deployments: ExternalDeployment[];
}
