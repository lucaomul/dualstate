import type { CheckArtifactReference } from './check-artifact.ts';
import type {SharedPublicationEvidence} from './publication-evidence.ts';
import type { RequiredPeerPolicy } from './review-policy.ts';
import type { OrganizationIntentEvidence, TestIntent, TestIntentEvidence } from './intent-policy.ts';
export interface Change { path: string; status: string }
export interface State {
  id: string;
  name: string;
  owner: string;
  branch: string;
  base: string;
  head: string;
  changes: Change[];
  archived?: boolean;
}
export interface ProjectOrigin { url: string; branch: string; revision: string }
export interface GitHubRepository { id: number; name: string; private: boolean; defaultBranch: string }
export interface GitHubBranch { name: string; revision: string }
export interface GitHubPage<T> { items: T[]; more: boolean }
export interface GitHubComparison {
  revision: string;
  stable: string;
  previous: string;
  commonBase?: string;
  commits: StateCommit[];
  changes: Change[];
}
export interface Project { id: string; name: string; stable: string; states: State[]; origin?: ProjectOrigin; github?: boolean; githubUpdate?: { revision: string; receivedAt: string; deleted?:boolean } }
export interface RepositoryProfile {
  revision: string;
  files: number;
  languages: { name: string; files: number }[];
  frameworks: { name: string; manifest: string; dependency: string }[];
  manifest: 'parsed' | 'missing' | 'unreadable';
  signals: { kind: 'entry' | 'route' | 'test' | 'configuration'; path: string }[];
  signalsOmitted: number;
  packages?: {path:string; status:'parsed'|'unreadable'}[];
  packagesOmitted?: number;
}
export interface SourceFile { path: string; content: string; revision: string }
export interface Impact {
  changed: string[];
  symbols: { path: string; name: string; kind: 'added' | 'removed' | 'modified' }[];
  removedExports: { path: string; name: string }[];
  modules: { path: string; imports: string[]; exports: string[] }[];
  edges: { from: string; to: string }[];
  affected: { path: string; distance: number }[];
  tests: string[];
  diagnostics: { path: string; line: number; code: number; message: string }[];
  unsupported: string[];
}
export interface ConflictDetail {
  path: string;
  versions: { side: 'base' | 'candidate' | 'incoming'; content: string | null }[];
}
export type ConflictResolution =
  | { path: string; content: string }
  | { path: string; use: 'candidate' | 'incoming' | 'delete' };
export interface GitHubPublication {
  number: number; url: string; branch: string; revision: string; state: 'open' | 'closed' | 'merged'; at: string;
}
export type GitHubPublicationStatus = GitHubPublication & { observedAt: string };

export interface PathIntent {
  path: string;
  description: string;
  base: string;
  revision: string;
  status: 'preserved' | 'changed';
  actor: IntegrationApproval['actor'];
  at: string;
}

export interface Integration {
  expiredCandidate?: { revision: string; at: string };
  testIntents?: TestIntent[];
  testIntentVersion?: number;
  testIntentAudit?: { version: number; actor: IntegrationApproval['actor']; at: string; count: number }[];
  pathIntents?: PathIntent[];
  id: string;
  stable: string;
  states: { id: string; head: string; paths?: string[] }[];
  candidate: string | null;
  conflicts: string[];
  conflictDetails?: ConflictDetail[];
  conflictedState?: string;
  previousReport?: string;
  impact: Impact | null;
  tests: 'unavailable';
  approved: boolean;
  approval?: IntegrationApproval;
  publication?: GitHubPublication;
  reviews?: IntegrationReview[];
  notes: { text: string; at: string; actor?: IntegrationApproval['actor']; report?: string; revision?: string }[];
}
export interface ApprovalCheckEvidence {
  testIntents?: TestIntentEvidence;
  required: boolean;
  run: CandidateCheck | null;
}

export interface IntegrationPassport {
  version: 1;
  project: string;
  report: string;
  pathIntents?: PathIntent[];
  organizationIntents?: OrganizationIntentEvidence;
  testIntents?: TestIntentEvidence;
  previousReport: string | null;
  createdAt: string | null;
  observedAt: string;
  stable: { base: string; current: string };
  inputs: { state: string; revision: string; currentRevision: string | null; archived: boolean; selectedPaths: string[] | null }[];
  freshness: 'current' | 'stale' | 'integrated';
  merge: { status: 'candidate' | 'conflict' | 'expired'; expiredAt?: string; revision: string | null; conflicts: string[]; stoppedAt: string | null };
  changedFiles: string[] | null;
  analysis: Pick<Impact, 'diagnostics' | 'symbols' | 'removedExports' | 'affected' | 'tests' | 'unsupported'> | null;
  checks: CandidateCheckStatus & { availability: 'no_candidate' | 'unavailable' | 'not_requested' | 'recorded' };
  preview: { entry: string; staticHtml: 'no_candidate' | 'entry_detected' | 'unavailable'; runtime: PreviewRuntimeAvailability | null };
  reviews: IntegrationReview[];
  approval: { approved: boolean; decision: IntegrationApproval | null; checkEvidence: ApprovalCheckEvidence | null; peerReview?: IntegrationReview };
  publication: GitHubPublication | null;
  publicationEvidence?: SharedPublicationEvidence[];
}

export type FileOperation =
  | { operation: 'delete'; path: string; revision: string }
  | { operation: 'rename'; path: string; to: string; revision: string };
export interface StateCommit { revision: string; at: string; subject: string }
export interface StateHistory { commits: StateCommit[]; next: number | null }
export interface AnalysisJob {
  id: string;
  state: string;
  revision: string;
  status: 'queued' | 'running' | 'complete' | 'failed' | 'cancelled';
  report: Impact | null;
  message: string | null;
}
export interface RebasePreview {
  id: string;
  source: string;
  base: string;
  head: string;
  stable: string;
  candidate: string | null;
  conflicts: string[];
  details: ConflictDetail[];
  stoppedAt?: string;
  changes: Change[];
}

export type CandidateCheckOutcome =
  'passed' | 'dependency_install' | 'typecheck' | 'build' | 'test' | 'unsupported_source' | 'timeout' | 'runner_error';
export interface CheckExecutionEvidence {
  artifact?: CheckArtifactReference;
  archiveSha256: string | null;
  sandboxMs: number | null;
  stages: { id: 'dependency_install' | 'typecheck' | 'build' | 'test'; status: 'passed' | 'failed' | 'skipped' | 'unknown' }[];
}
export interface CandidateCheck {
  id: string;
  revision: string;
  profile: string;
  status: 'queued' | 'running' | 'passed' | 'failed' | 'error' | 'cancelled';
  outcome: CandidateCheckOutcome | null;
  requestedAt: string;
  startedAt?: string | null;
  finishedAt: string | null;
  evidence?: CheckExecutionEvidence;
}
export interface CandidateCheckStatus {
  configured: boolean;
  required: boolean;
  runnerLastSeen: string | null;
  peerReview?: { status: 'needs_reviewer' | 'changes_requested' | 'ready'; policy?: RequiredPeerPolicy };
  organizationIntents?: OrganizationIntentEvidence;
  testIntents?: TestIntentEvidence;
  check: CandidateCheck | null;
}

export type ProjectRole = 'reader' | 'contributor' | 'maintainer';
export interface WorkspaceAccess {
  actor: { id: string; name: string };
  admin: boolean;
  membershipEnabled: boolean;
  roles: Record<string, ProjectRole>;
}
export interface WorkspaceMember {
  id: string;
  name: string;
  role: ProjectRole | null;
}
export interface IntegrationApproval {
  actor: { id: string; name: string };
  at: string;
  revision: string;
  peerPolicy?: RequiredPeerPolicy;
}

export type ReadinessReason = 'draining' | 'storage_unavailable' | 'low_disk' | 'database_unavailable' | 'runner_stale';
export interface OperationsStatus {
  since: string;
  responses: { success: number; clientError: number; serverError: number };
  projects: number;
  states: number;
  freeBytes: number | null;
  writerEpoch?: number;
  writer?: { mode: 'local' | 'fenced'; credentialBound: boolean };
  runnerQueue?: { expiredLeases: number; failedJobs: number; retainedRetries: number; oldestQueuedMs: number | null;
    activeArchiveRequests: number; archiveLimit: number };
  liveSandbox?: { configured: boolean; active: number; limit: number; capacityRejected: number; brokerUnavailable: number; cleanupFailures: number };
  workspaceEvents?: { retained: number; subscribers: number; replayLag?: number; resets?: number; duplicateEffects?: number; failures?: number };
  analysisJobs: Record<string, number>;
  candidateChecks: Record<string, number>;
  checkProfileConfigured: boolean;
  runnerLastSeen: string | null;
  readiness?: { status: 'ready' | 'not_ready'; reasons: ReadinessReason[] };
}

export interface SharedCursor { anchor: string; head: string }
export interface WorkspacePresence {
  client: string;
  actor: { id: string; name: string };
  state?: string;
  path?: string;
  cursor?: SharedCursor;
}
export interface SharedDocument {
  version: number;
  update: string | null;
  sharedChanges: boolean;
  people: WorkspacePresence[];
}

export type PreviewRuntimeAvailability = { revision: string; reactRendererConfigured?:boolean;canRenderReact?:boolean;liveBrowser?:boolean; liveStartsPerDay?:number; canRemoveSavedRender?:boolean; savedRenderExpires?:number|null } & (
  | { runtime: 'vite'; status: 'worker_unavailable'; framework: string; lockfile: boolean }
  | { runtime: null; status: 'unsupported'; manifestDiagnostic?: 'missing' | 'not_regular' | 'too_large' | 'invalid' | 'vite_not_declared' }
);
export interface ApplicationPreview {
  revision: string;
  entry: string;
  document: string;
  runtime: 'static-html';
  limitations: string[];
}

export interface ImpactNotice {
  state: string;
  stateName: string;
  revision: string;
  files: string[];
}

export type ActivityAction = 'state_created' | 'file_saved' | 'file_changed' | 'analysis_queued' |
  'candidate_built' | 'checks_queued' | 'checks_finished' | 'candidate_approved' | 'resolution_discussed';
export interface ProjectActivity {
  id: number;
  at: string;
  actor: string;
  action: ActivityAction;
  state?: string;
  path?: string;
  revision?: string;
  report?: string;
}

export interface ProjectInvitation {
  id: string;
  name: string;
  role: ProjectRole;
  expiresAt: string;
}
export interface AcceptedInvitation {
  project: string;
  token?: string;
}

export interface StateComparisonSide {
  head: string;
  changed: number;
  symbols: number | null;
  diagnostics: number | null;
  check: CandidateCheck['status'] | null;
}
export interface StateComparison {
  base: string;
  changes: Change[];
  overlap: string[];
  left: StateComparisonSide;
  right: StateComparisonSide;
  file?: { path: string; left: string | null; right: string | null };
}

export interface IntegrationReview {
  actor: IntegrationApproval['actor'];
  at: string;
  revision: string;
  decision: 'looks_good' | 'needs_changes';
}

export interface ForecastCombination {
  report: string; created: number; stable: string; states: {id:string;head:string}[];
  candidate: string | null; conflicts: string[]; diagnostics: number | null;
  checks: CandidateCheckStatus; approved: boolean;
}
export interface HistoricalCheckpoint {
  revision:string; at:string; subject:string; changed:string[];
  analysis:{diagnostics:number;affected:number}|null; checks:CandidateCheckStatus;
  reports:{id:string;candidate:string|null;approved:boolean}[];
}
