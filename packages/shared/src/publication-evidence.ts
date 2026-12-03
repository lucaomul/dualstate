export type PublicationEvidenceKind = 'checks' | 'reviews';
interface Page {
  revision: string;
  observedAt: string;
  page: number;
  more: boolean;
}
export type PublicationEvidence =
  | (Page & {
      kind: 'checks';
      items: { id: number; name: string; status: string; conclusion: string | null; completedAt: string | null }[];
    })
  | (Page & {
      kind: 'reviews';
      otherRevisions: number;
      items: { id: number; reviewer: string | null; state: string; submittedAt: string | null }[];
    });

export interface SharedPublicationEvidence {
  id: string;
  kind: PublicationEvidenceKind;
  revision: string;
  page: number;
  more: boolean;
  observedAt: string;
  sharedBy: { id: string; name: string };
  expiresAt: string;
  counts: { outcome: string; count: number }[];
  otherRevisions: number;
}
export type InspectedPublicationEvidence = PublicationEvidence & { fingerprint: string };
