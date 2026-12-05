import type { PipFinding } from './pip.ts';
import type { ProjectActivity } from './index.ts';

export interface CompanionMemory {
  id: string;
  scope: 'personal' | 'team' | 'project';
  note: string;
  source: string;
  owner: string;
  pinned: boolean;
  revision: string | null;
  version: number;
  created: number;
  updated: number;
  expires: number;
}
export interface WatchEvent {
  id: number;
  observed: number;
  finding: PipFinding;
}
export interface QuietHours {
  start: number;
  end: number;
  snooze: number;
}
export interface Briefing {
  events: WatchEvent[];
  activity: ProjectActivity[];
  policy: QuietHours;
  quiet: boolean;
  scheduled?: Pick<CompanionJob, 'id' | 'detail' | 'status' | 'revision' | 'report' | 'notifiedAt'>[];
  through: { event: number; activity: number };
  more: boolean;
}
export type CompanionTaskKind='analysis'|'candidate_check'|'candidate_review';
export interface CompanionNotificationPolicy {version:number;enabledKinds:CompanionTaskKind[]}
export interface CompanionTaskCatalog {version:number;tasks:{kind:CompanionTaskKind;canSchedule:boolean;recurrence:boolean}[];teams:{id:string;name:string}[]}
export interface CompanionJob {
  team?:string|null;
  authorizationExpires?:number;
  seriesStatus?:'active'|'paused'|'cancelled';
  id: string;
  state: string;
  revision: string;
  due: number;
  updated: number;
  attempts: number;
  status: 'queued' | 'paused' | 'running' | 'complete' | 'cancelled' | 'failed';
  detail: string;
  analysis: { path: string; line: number; code: number; message: string }[] | null;
  kind?: 'analysis' | 'candidate_check' | 'candidate_review';
  report?: string;
  series?: string;
  occurrence?: number;
  occurrences?: number;
  intervalSeconds?: number;
  checkId?: string;
  eventStatus?: 'pending' | 'held' | 'retrying' | 'published' | 'suppressed' | 'failed' | null;
  eventAttempts?: number;
  nextEventAt?: number | null;
  eventUpdatedAt?: number | null;
  notifiedAt?: number;
  acknowledgedAt?: number;
}
