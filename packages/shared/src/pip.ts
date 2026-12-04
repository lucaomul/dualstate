import type { ProjectActivity } from './index.ts';

export type PipSeverity = 'info' | 'suggestion' | 'warning' | 'blocker';
export type PipExpression = 'idle' | 'happy' | 'focused' | 'curious' | 'concerned' | 'excited' | 'warning' | 'sad' | 'thinking' | 'proud' | 'sleepy';
export type PipRule = 'overlap' | 'symbol' | 'dependency' | 'conflict' | 'check' | 'approval' | 'peer_review' | 'stale' | 'integrated' | 'task' | 'scope' | 'static' | 'checks_required' | 'intent';
export type PipEvidence = {
  source: 'git' | 'impact' | 'integration' | 'checks' | 'coordination';
  project: string; entity: string; label: string; revision?: string; observedAt: string; status: 'verified';
  state?: string; paths?: string[]; symbols?: string[];
};
export type PipAction =
  | { kind: 'comparison'; left: string; right: string; path?: string }
  | { kind: 'report'; report: string }
  | { kind: 'state'; state: string; path?: string }
  | { kind: 'coordination' };
export interface PipFinding {
  id: string; rule: PipRule; ruleId: string; version: number; severity: PipSeverity; conclusion: string; recommendation: string;
  evidence: PipEvidence[]; action: PipAction; disposition?: 'acknowledged' | 'dismissed';
}
export interface PipTask {
  id: string; title: string; target: string; state?: string; assignee?: string; feature?:string; claimedRevision?:string;
  status: 'open' | 'in_progress' | 'done'; updatedAt: string;
  milestone?: string; dependsOn?: string; criteria?: string; decision?: string; pullRequest?: string;
}
export interface PipMilestone { id: string; title: string; status: 'active' | 'completed'; updatedAt: string }
export interface PipHistory { id: number; actor: string; entity: string; action: string; at: string }
export interface PipSnapshot {
  findings: PipFinding[];
  tasks: PipTask[];
  milestones: PipMilestone[];
  history: PipHistory[];
  people: { id: string; name: string }[];
  activity: ProjectActivity[];
  coverage: { currentReports: number; changedStates: number; checksConfigured: boolean; required: boolean };
}
