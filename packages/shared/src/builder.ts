export interface BuilderControls {
  maxOutputTokens?: number;
  temperature?: number;
  reasoningEffort?: 'low' | 'medium' | 'high';
}

export interface BuilderAttempt {
  controls?: BuilderControls;
  skills?: string[];
  model: string;
  draft: boolean;
  includeImpact: boolean;
  retryText?: string;
  changePaths?: string[];
  failure?: BuilderFailure;
}

export type BuilderFailure = 'rate_limited' | 'provider' | 'invalid_proposal' | 'timeout' | 'interrupted' | 'tool_permission' | 'tool_arguments' | 'stale_revision' | 'tool_limit' | 'context_limit';

export type BuilderChange =
  | { kind: 'add' | 'update'; path: string; content: string }
  | { kind: 'delete'; path: string }
  | { kind: 'rename'; path: string; to: string; content?: string };

export interface BuilderFileReview {
  kind: BuilderChange['kind'];
  path: string;
  to?: string;
  before: string | null;
  after: string | null;
}

export interface BuilderReceipt {
  state: string;
  base: string;
  revision: string;
  actor: string;
  acceptedAt: string;
  files: { kind: BuilderChange['kind']; path: string; to?: string }[];
}

export interface BuilderProposalReview {
  revision: string;
  state: string;
  status: 'draft' | 'rejected' | 'applied';
  stale: boolean;
  files: BuilderFileReview[];
  receipt: BuilderReceipt | null;
}

export interface ProviderTokenUsage {
  source: 'chat.completions.usage' | 'messages.usage' | 'usageMetadata';
  inputTokens: number;
  outputTokens: number;
}
export interface BuilderUsageRecord {
  id: string;
  day: string;
  provider: string;
  status: string;
  usage: ProviderTokenUsage | null;
}

export interface BuilderToolReceipt {
  id: string;
  call: string;
  name: string;
  revision: string;
  arguments: unknown;
  result: unknown;
  sha256: string | null;
  status: 'running' | 'complete' | 'failed' | 'cancelled' | 'interrupted';
  started: number;
  finished: number | null;
  error: string | null;
}
