import type { CandidateCheck } from './index.ts';

export type ReviewQueueValidation = CandidateCheck['status'] | 'unavailable' | 'not_requested' | 'no_candidate';

export type ReviewQueueView = 'open' | 'integrated';

export interface ReviewQueueItem {
  id: string;
  stable: string;
  candidate: string | null;
  states: {id: string; head: string}[];
  conflicts: number;
  changesRequested: boolean;
  diagnostics: number | null;
  blockingTestIntents?: number;
  validation?: ReviewQueueValidation;
}

export interface ReviewQueuePage {
  items: ReviewQueueItem[];
  next: string | null;
}
