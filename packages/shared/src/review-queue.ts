export type ReviewQueueView = 'open' | 'integrated';

export interface ReviewQueueItem {
  id: string;
  stable: string;
  candidate: string | null;
  states: {id: string; head: string}[];
  conflicts: number;
  changesRequested: boolean;
  diagnostics: number | null;
}

export interface ReviewQueuePage {
  items: ReviewQueueItem[];
  next: string | null;
}
